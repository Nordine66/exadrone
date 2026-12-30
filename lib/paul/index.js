// Paul — partenariats B2B (installateurs solaires, couvreurs, façadiers,
// nettoyage, maintenance). Same mechanics as Sacha:
// prepare (cron Mon–Thu 05:45 UTC): tops up the pool from public data (SIRENE
//   by NAF code, ADEME RGE list for solar), finds the website and a generic
//   contact address published by the company.
// daily (cron Mon–Thu 06:20 UTC): settles sent emails, bounces and complaints
//   (automatic stop above 5 % or at the first complaint), writes the day's
//   drafts and the single follow-up (D+7). Validation mode: 20 drafts a day
//   approved by Nordine in the « Paul » tab. Automatic mode (switched on by
//   Nordine himself, only once PROSPECT_FROM is set): 25 new emails a day at
//   most, Monday → Thursday 8:30–11:30, never a draft with a problem.
// Every email: sender identified, reason, one-click unsubscribe; unsubscribes
// are permanent (table unsubscribes, shared by every agent). A reply stops
// everything for that company and creates a « Partenaire » deal in Margaux's
// pipeline (channel « paul »).
const { ACTIVITIES, MIX, ZONES, SCHEDULE, DELIVERABILITY, monthlyBudgetEur, prospectFrom, RGE, departmentOfPostcode, zoneOfDepartment } = require('./config')
const { sireneByActivity, sireneLookup, rgeSolarDepartment, rgeBySiren, exclusionReason } = require('./sources')
const { scoreTarget } = require('./score')
const { findContact } = require('./contact')
const { writeEmail } = require('./writer')
const { windowToday, pickSlots, isSendDay, parisDay, scheduleSend, cancelScheduled, lastEvent } = require('./mail')
const { Meter, BudgetReached, monthSpentEur } = require('./meter')
const { resetRun } = require('./fetcher')

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const iso = (d = new Date()) => new Date(d).toISOString()
const domainOf = (email) => String(email || '').split('@')[1]?.toLowerCase() || null
const WEBMAIL_DOMAIN = /^(gmail|yahoo|hotmail|outlook|orange|free|sfr|wanadoo|laposte|icloud|live|aol|gmx|bbox|numericable)\./

async function agentRow(supabase) {
  const { data } = await supabase.from('agents').select('status, config').eq('slug', 'paul').maybeSingle()
  return { status: data?.status || 'paused', config: { mode: 'validation', ...(data?.config || {}) } }
}
async function setConfig(supabase, patch) {
  const a = await agentRow(supabase)
  await supabase.from('agents').update({ config: { ...a.config, ...patch }, updated_at: iso() }).eq('slug', 'paul')
}

// ── 1. Découverte ─────────────────────────────────────────────────────────────
const quotas = (want) => {
  const q = Object.fromEntries(Object.entries(MIX).map(([k, v]) => [k, Math.floor(want * v)]))
  let rest = want - Object.values(q).reduce((a, b) => a + b, 0)
  for (const k of Object.keys(MIX)) { if (rest <= 0) break; q[k]++; rest-- }
  return q
}

// Departments of a zone, the most useful first (Paris area: inner ring first).
const ORDER = { idf: ['75', '92', '93', '94', '78', '91', '95', '77'], po: ['66'], occitanie: ['11', '34', '31', '30', '09', '81', '82', '12', '46', '32', '65', '48'], villes: ['69', '13', '33', '44', '59', '67', '06'] }

/**
 * Candidates of a zone, checked in SIRENE, scored. Pure when nothing is written
 * by the caller (dry run). Returns { targets, excluded }.
 */
async function discoverZone(zone, { want = 30, knownSirens = new Set(), deadline = Infinity, log = () => {}, departments = ORDER[zone] || ZONES[zone].departments } = {}) {
  const seenAt = iso()
  const q = quotas(want)
  const out = [], excluded = [], done = new Set(knownSirens)
  const push = (t) => { out.push(t); done.add(t.siren) }
  for (const activity of Object.keys(q)) {
    let got = 0
    for (const dep of departments) {
      if (got >= q[activity] || Date.now() > deadline) break
      let rows = []
      const t0 = Date.now()
      try {
        if (activity === 'solaire') {
          const rge = await rgeSolarDepartment(dep)
          rows = rge.map(r => ({ siren: r.siret.slice(0, 9), siret: r.siret, rge: r, list_url: r.list_url }))
        } else rows = await sireneByActivity(activity, dep, { pages: 2 })
      } catch (e) { log(`${activity} ${dep} : erreur ${e.message}`); continue }
      log(`${activity} ${dep} : ${rows.length} entreprise(s) dans la source (${Math.round((Date.now() - t0) / 1000)} s)`)
      for (const r of rows) {
        if (got >= q[activity] || Date.now() > deadline) break
        if (done.has(r.siren)) continue
        done.add(r.siren)
        let s = r.name ? r : null
        if (activity === 'solaire') { try { s = await sireneLookup(r.siren, dep) } catch (e) { excluded.push({ siren: r.siren, name: r.rge.name, activity, reason: `SIRENE indisponible : ${e.message}` }); continue } await sleep(160) }
        const why = exclusionReason(s)
        if (why) { excluded.push({ siren: r.siren, siret: r.siret, name: s?.name || r.rge?.name, activity, department: dep, reason: why }); continue }
        const rge = activity === 'solaire' ? { website: r.rge.website, email: r.rge.email, solar: true, url: r.list_url } : (s.rge ? await rgeBySiren(s.siren) : null)
        const office = s.office?.lat ? s.office : (r.rge ? { adresse: r.rge.adresse, code_postal: r.rge.code_postal, commune: r.rge.commune, lat: r.rge.lat, lng: r.rge.lng } : s.office)
        const sc = scoreTarget({ activity, effectif: s.effectif, rge_solar: !!rge?.solar, rge: s.rge || !!rge, office, zone })
        const facts = [{ fact: `Société active (SIREN ${s.siren}), code NAF ${s.naf || '—'}, ${sc.detail.size}${s.categorie ? `, catégorie ${s.categorie}` : ''}, établissement : ${office.adresse || office.commune || '—'}`, source: 'Annuaire des entreprises (SIRENE)', source_url: s.source_url, seen_at: seenAt }]
        if (rge) facts.push({ fact: rge.solar ? 'Qualifiée RGE « Panneaux solaires photovoltaïques »' : `Qualifiée RGE (${(rge.domains || []).slice(0, 2).join(', ') || 'autre domaine'})`, source: RGE.label, source_url: rge.url || RGE.dataset, seen_at: seenAt })
        push({
          activity, siren: s.siren, siret: s.siret || r.siret || null, name: s.name, naf: s.naf, effectif: s.effectif, categorie: s.categorie,
          office_commune: office.commune || null, office_address: office.adresse || null, office_postcode: office.code_postal || null,
          department: departmentOfPostcode(office.code_postal) || dep, zone: zoneOfDepartment(departmentOfPostcode(office.code_postal)) || zone, lat: office.lat || null, lng: office.lng || null, nearest_base: sc.detail.nearest_base?.name || null, distance_km: sc.detail.nearest_base?.km ?? null,
          rge: !!(s.rge || rge), rge_solar: !!rge?.solar, rge_website: rge?.website || null, rge_email: rge?.email || null, rge_source_url: rge?.url || null,
          facts, score: sc.score, score_detail: sc.detail, status: 'nouveau'
        })
        got++
      }
    }
  }
  return { targets: out.sort((a, b) => (b.score || 0) - (a.score || 0)), excluded }
}

async function knownSirens(supabase) {
  const set = new Set()
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from('paul_targets').select('siren').range(from, from + 999)
    ;(data || []).forEach(r => set.add(r.siren))
    if (!data || data.length < 1000) break
  }
  // Oscar : un concurrent connu n'est jamais un partenaire.
  try { const { data } = await supabase.from('competitors').select('siren').not('siren', 'is', null).limit(2000); (data || []).forEach(r => set.add(r.siren)) } catch { /* table absente */ }
  return set
}

// Zero duplicate: never an unsubscribed address, a domain already prospected by
// Chloé/Hugo or Sacha, or an address used by another Paul target.
async function contactBlock(supabase, email, targetId = null) {
  const e = String(email || '').toLowerCase(), d = domainOf(e)
  if (!e || !d) return 'adresse absente'
  const [{ data: un }, { data: pr }, { data: st }, sa] = await Promise.all([
    supabase.from('unsubscribes').select('email').eq('email', e).limit(1),
    WEBMAIL_DOMAIN.test(d) ? Promise.resolve({ data: [] }) : supabase.from('prospects').select('status').ilike('email', `%@${d}`).limit(1),
    supabase.from('paul_targets').select('id').ilike('email', e).limit(2),
    supabase.from('sacha_targets').select('id').ilike('email', `%@${d}`).limit(1).then(r => r, () => ({ data: [] }))
  ])
  if (un?.length) return 'adresse désinscrite (définitif)'
  if (pr?.length) return `domaine déjà prospecté par Chloé/Hugo (${pr[0].status})`
  if (sa?.data?.length) return 'domaine déjà contacté par Sacha'
  if ((st || []).some(x => x.id !== targetId)) return 'adresse déjà utilisée par une autre cible'
  return null
}

async function enrichOne(supabase, t, { meter }) {
  const c = await findContact(t, { supabase, meter })
  let status = c.competitor || c.email_status === 'refus' ? 'exclu' : c.email ? 'à contacter' : 'sans email', block = c.competitor || c.email_status === 'refus' ? c.why : null
  if (c.email && supabase) { block = await contactBlock(supabase, c.email, t.id); if (block) status = 'exclu' }
  return { ...c, status, excluded_reason: block }
}


// Colonnes du contact nominatif (migration 028) : sans la migration, on écrit
// le reste et on ignore ces colonnes.
async function updateTarget(supabase, table, id, patch) {
  const { error } = await supabase.from(table).update(patch).eq('id', id)
  if (error && /contact_(kind|name|role|source_url|seen_at)/.test(error.message || '')) {
    const rest = Object.fromEntries(Object.entries(patch).filter(([k]) => !/^contact_(kind|name|role|source_url|seen_at)$/.test(k)))
    await supabase.from(table).update(rest).eq('id', id)
  }
}

// ── 2. Brouillons ─────────────────────────────────────────────────────────────
async function draftFor(supabase, t, { step, meter, mode, previous = null }) {
  const d = await writeEmail(t, { step, previous, supabase, meter })
  // Contact nominatif : toujours l'accord de Nordine, même en mode automatique.
  const auto = mode === 'auto' && !d.check && t.email_status === 'vérifié' && t.contact_kind !== 'nominatif' && !!prospectFrom()
  const row = { target_id: t.id, step, to_email: t.email, subject: d.objet, body_text: d.texte, draft_check: d.check, status: auto ? 'approuvé' : 'à valider', auto, model: d.model, approved_at: auto ? iso() : null }
  if (supabase) {
    const { error } = await supabase.from('paul_emails').insert(row)
    if (error) throw new Error(`paul_emails : ${error.message}`)
    if (step === 1) await supabase.from('paul_targets').update({ status: 'brouillon', updated_at: iso() }).eq('id', t.id)
  }
  return row
}

// ── 3. Envois ─────────────────────────────────────────────────────────────────
async function settleSent(supabase, now = new Date()) {
  const { data } = await supabase.from('paul_emails').select('id, target_id, step, scheduled_for, redirected').eq('status', 'programmé').lte('scheduled_for', iso(now)).limit(500)
  for (const e of data || []) {
    await supabase.from('paul_emails').update({ status: 'envoyé', sent_at: e.scheduled_for, updated_at: iso() }).eq('id', e.id).eq('status', 'programmé')
    // Mode test : l'email est allé à Nordine, la séquence n'avance pas.
    if (e.redirected) { if (e.step === 1) await supabase.from('paul_targets').update({ status: 'à contacter', updated_at: iso() }).eq('id', e.target_id).eq('status', 'brouillon'); continue }
    const patch = e.step === 1 ? { status: 'envoyé', first_sent_at: e.scheduled_for } : { status: 'relancé', followup_sent_at: e.scheduled_for }
    await supabase.from('paul_targets').update({ ...patch, updated_at: iso() }).eq('id', e.target_id).in('status', e.step === 1 ? ['brouillon', 'à contacter'] : ['envoyé'])
  }
  await supabase.from('paul_targets').update({ status: 'terminé', updated_at: iso() }).eq('status', 'relancé').lte('followup_sent_at', iso(new Date(now - 14 * 86400000)))
  return (data || []).length
}

async function scheduleApproved(supabase, { settings, now = new Date(), mode = 'validation', onlyIds = null } = {}) {
  const win = windowToday(now)
  if (!win) return { scheduled: 0, reason: 'hors créneau d\'envoi (lundi → jeudi, 8 h 30 – 11 h 30) : partira au prochain créneau' }
  const a = await agentRow(supabase)
  if (a.status === 'paused' || settings?.paused_all) return { scheduled: 0, reason: 'Paul est en pause' }
  if (!settings?.test_mode && !prospectFrom()) return { scheduled: 0, reason: 'PROSPECT_FROM non réglé : le sous-domaine d\'envoi n\'est pas encore vérifié, rien ne part vers les partenaires (le mode test reste possible)' }
  const { data: today } = await supabase.from('paul_emails').select('scheduled_for, step').in('status', ['programmé', 'envoyé']).gte('scheduled_for', iso(new Date(win.start - 4 * 3600000))).lte('scheduled_for', iso(new Date(win.end)))
  const taken = (today || []).map(e => new Date(e.scheduled_for).getTime())
  const newToday = (today || []).filter(e => e.step === 1).length
  let q = supabase.from('paul_emails').select('id, target_id, step, to_email, subject, body_text, draft_check, auto, paul_targets(id, status, email, activity, rge, email_source_url)').eq('status', 'approuvé').order('step', { ascending: false }).order('approved_at', { ascending: true }).limit(80)
  if (onlyIds) q = q.in('id', onlyIds)
  const { data: approved } = await q
  // Fonction du contact nominatif (migration 028) : lue à part, ignorée si la colonne manque.
  const roles = new Map()
  if (approved && approved.length) { const { data: rr, error: re } = await supabase.from('paul_targets').select('id, contact_role').in('id', [...new Set(approved.map(e => e.target_id))]); if (!re) (rr || []).forEach(r => roles.set(r.id, r.contact_role)) }
  const room = Math.max(0, Math.floor((win.end - win.start) / (SCHEDULE.minGapMinutes * 60000)) - taken.length)
  let newRoom = mode === 'auto' ? Math.max(0, SCHEDULE.autoMaxPerDay - newToday) : Infinity
  const list = []
  for (const e of approved || []) {
    if (list.length >= room) break
    if (e.step === 1 && newRoom <= 0) continue
    if (e.auto && e.draft_check) continue // jamais automatique avec une alerte
    const t = e.paul_targets
    const okStatus = e.step === 1 ? ['brouillon', 'à contacter'] : ['envoyé']
    if (!t || !okStatus.includes(t.status)) { await supabase.from('paul_emails').update({ status: 'annulé', error: `cible au statut « ${t?.status || '?'} »`, updated_at: iso() }).eq('id', e.id); continue }
    const block = await contactBlock(supabase, e.to_email, t.id)
    if (block) { await supabase.from('paul_emails').update({ status: 'annulé', error: block, updated_at: iso() }).eq('id', e.id); continue }
    list.push(e); if (e.step === 1) newRoom--
  }
  const slots = pickSlots(list.length, win, taken)
  let scheduled = 0; const errors = []
  for (const [i, e] of list.entries()) {
    try {
      const r = await scheduleSend({ settings, to: e.to_email, objet: e.subject, texte: e.body_text, scheduledAt: slots[i], activity: e.paul_targets.activity, rge: e.paul_targets.rge, source_url: e.paul_targets.email_source_url || null, contact_role: roles.get(e.target_id) || null })
      await supabase.from('paul_emails').update({ status: 'programmé', scheduled_for: slots[i], resend_id: r.resend_id, redirected: r.redirected, updated_at: iso() }).eq('id', e.id)
      scheduled++
    } catch (err) {
      errors.push(err.message)
      await supabase.from('paul_emails').update({ status: 'échec', error: String(err.message).slice(0, 300), updated_at: iso() }).eq('id', e.id)
    }
  }
  return { scheduled, errors, test_mode: !!settings?.test_mode }
}

async function cancelForTarget(supabase, targetId, reason) {
  const { data } = await supabase.from('paul_emails').select('id, resend_id, status').eq('target_id', targetId).in('status', ['à valider', 'approuvé', 'programmé'])
  for (const e of data || []) {
    if (e.status === 'programmé') { try { await cancelScheduled(e.resend_id) } catch (x) { console.error('Paul cancel failed:', x.message) } }
    await supabase.from('paul_emails').update({ status: 'annulé', error: reason, updated_at: iso() }).eq('id', e.id)
  }
  return (data || []).length
}

// ── 4. Réponses, désinscriptions, rebonds, plaintes ───────────────────────────
async function findTargetByEmail(supabase, email) {
  const e = String(email || '').toLowerCase()
  const { data } = await supabase.from('paul_targets').select('*').ilike('email', e).limit(1)
  if (data?.length) return data[0]
  const d = domainOf(e)
  if (!d || WEBMAIL_DOMAIN.test(d)) return null
  const { data: byDomain } = await supabase.from('paul_targets').select('*').ilike('email', `%@${d}`).in('status', ['envoyé', 'relancé', 'terminé', 'brouillon']).limit(1)
  return byDomain?.[0] || null
}

const SERVICE = { solaire: 'solaire', couverture: 'toiture', etancheite: 'toiture', peinture: 'facade', nettoyage: null, maintenance: null }

// A reply (webhook or « A répondu » button): stop + « Partenaire » deal in Margaux's pipeline.
async function handleReply(supabase, { email, subject = '', snippet = '', target = null }) {
  const t = target || await findTargetByEmail(supabase, email)
  if (!t) return null
  if (['désinscrit', 'plainte'].includes(t.status)) return t
  const cancelled = await cancelForTarget(supabase, t.id, 'réponse reçue')
  const deal = {
    source: 'paul', source_id: t.id, channel: 'paul', company_type: 'partenaire',
    title: `${t.name} — partenaire (${ACTIVITIES[t.activity]?.label || t.activity})`.slice(0, 200), contact_email: email || t.email, contact_phone: t.phone || null,
    service: SERVICE[t.activity] || null, city: t.office_commune, department: t.department, stage: 'Nouveau', lead_at: iso(), stage_changed_at: iso(),
    notes: [`Partenaire potentiel contacté par Paul (${ACTIVITIES[t.activity]?.label || t.activity}).`, subject && `Objet : ${subject}`, snippet && String(snippet).slice(0, 500)].filter(Boolean).join('\n')
  }
  let dealId = t.deal_id || null
  const { data: ins, error } = await supabase.from('deals').upsert(deal, { onConflict: 'source,source_id', ignoreDuplicates: true }).select('id')
  if (error) console.error('Paul deal insert failed:', error.message)
  if (ins?.[0]?.id) dealId = ins[0].id
  else if (!dealId) dealId = (await supabase.from('deals').select('id').eq('source', 'paul').eq('source_id', t.id).limit(1)).data?.[0]?.id || null
  await supabase.from('paul_targets').update({ status: 'répondu', replied_at: iso(), deal_id: dealId, updated_at: iso() }).eq('id', t.id)
  return { ...t, status: 'répondu', deal_id: dealId, cancelled }
}

async function handleUnsubscribe(supabase, email) {
  const e = String(email || '').toLowerCase()
  const { data, error } = await supabase.from('paul_targets').select('id').ilike('email', e)
  if (error) return 0
  for (const t of data || []) {
    await cancelForTarget(supabase, t.id, 'désinscription')
    await supabase.from('paul_targets').update({ status: 'désinscrit', updated_at: iso() }).eq('id', t.id)
  }
  return (data || []).length
}

async function handleEmailEvent(supabase, { resendId, type, notify = null }) {
  if (!resendId) return null
  const { data } = await supabase.from('paul_emails').select('id, target_id, to_email').eq('resend_id', resendId).limit(1)
  const e = data?.[0]; if (!e) return null
  if (type === 'bounced') {
    await supabase.from('paul_emails').update({ status: 'rebond', last_event: 'bounced', updated_at: iso() }).eq('id', e.id)
    await supabase.from('paul_targets').update({ status: 'rebond', updated_at: iso() }).eq('id', e.target_id)
    await cancelForTarget(supabase, e.target_id, 'rebond')
    await checkRates(supabase, { notify })
  } else if (type === 'complained') {
    await supabase.from('paul_emails').update({ status: 'plainte', last_event: 'complained', updated_at: iso() }).eq('id', e.id)
    await supabase.from('paul_targets').update({ status: 'plainte', updated_at: iso() }).eq('id', e.target_id)
    await supabase.from('unsubscribes').upsert({ email: String(e.to_email).toLowerCase() }, { onConflict: 'email' })
    await cancelForTarget(supabase, e.target_id, 'plainte')
    await stop(supabase, `plainte pour spam reçue (${e.to_email})`, notify)
  } else if (type) {
    await supabase.from('paul_emails').update({ last_event: type, updated_at: iso() }).eq('id', e.id)
  }
  return e
}

async function rates(supabase) {
  const since = iso(new Date(Date.now() - DELIVERABILITY.windowDays * 86400000))
  const { data } = await supabase.from('paul_emails').select('status').in('status', ['envoyé', 'rebond', 'plainte']).eq('redirected', false).gte('sent_at', since).limit(5000)
  const sent = (data || []).length, bounced = (data || []).filter(e => e.status === 'rebond').length, complaints = (data || []).filter(e => e.status === 'plainte').length
  return { sent, bounced, complaints, bounce_rate: sent ? bounced / sent : 0 }
}

async function checkRates(supabase, { notify = null } = {}) {
  const r = await rates(supabase)
  if (r.complaints) await stop(supabase, `${r.complaints} plainte(s) pour spam`, notify)
  else if (r.sent >= DELIVERABILITY.minSentForRate && r.bounce_rate > DELIVERABILITY.maxBounceRate) await stop(supabase, `taux de rebond ${(r.bounce_rate * 100).toFixed(1).replace('.', ',')} % (${r.bounced} sur ${r.sent} envois en 30 jours), au-dessus de 5 %`, notify)
  return r
}

async function stop(supabase, reason, notify = null) {
  const a = await agentRow(supabase)
  await supabase.from('agents').update({ status: 'paused', config: { ...a.config, stopped_reason: reason, stopped_at: iso() }, updated_at: iso() }).eq('slug', 'paul')
  const { data } = await supabase.from('paul_emails').select('id, resend_id').eq('status', 'programmé')
  for (const e of data || []) { try { await cancelScheduled(e.resend_id) } catch { /* noted below */ } await supabase.from('paul_emails').update({ status: 'annulé', error: `arrêt automatique : ${reason}`, updated_at: iso() }).eq('id', e.id) }
  const today = parisDay()
  if (notify && a.config.stop_notified_on !== today) {
    try {
      await notify({ subject: `⛔ Paul arrêté automatiquement : ${reason}`, html: `<p>Paul s'est mis en pause : <strong>${reason}</strong>.</p><p>${(data || []).length} email(s) programmé(s) annulé(s). Rien d'autre ne partira tant que vous ne le relancez pas depuis l'onglet « Agents », après avoir regardé l'onglet « Paul ».</p>` })
      await setConfig(supabase, { stop_notified_on: today })
    } catch (e) { console.error('Paul stop email failed:', e.message) }
  }
  const { logActivity } = require('../activity')
  await logActivity(supabase, { agent: 'paul', kind: 'agent_stopped', summary: `Paul arrêté automatiquement : ${reason}` })
  await supabase.from('paul_runs').insert({ kind: 'stop', trigger: 'auto', finished_at: iso(), summary: { reason, cancelled: (data || []).length } })
}

async function pollEvents(supabase, { notify = null, max = 40 } = {}) {
  if (!process.env.RESEND_API_KEY) return 0
  const since = iso(new Date(Date.now() - 4 * 86400000))
  const { data } = await supabase.from('paul_emails').select('id, resend_id, last_event').eq('status', 'envoyé').eq('redirected', false).gte('sent_at', since).not('resend_id', 'is', null).limit(max)
  let n = 0
  for (const e of data || []) {
    if (['delivered', 'bounced', 'complained', 'opened', 'clicked'].includes(e.last_event)) continue
    try { const ev = await lastEvent(e.resend_id); if (ev && ev !== e.last_event) { await handleEmailEvent(supabase, { resendId: e.resend_id, type: ev, notify }); n++ } } catch { /* next time */ }
    await sleep(600)
  }
  return n
}

// ── 5. Passages ───────────────────────────────────────────────────────────────
async function startRun(supabase, kind, trigger) {
  const { data, error } = await supabase.from('paul_runs').insert({ kind, trigger }).select('id').single()
  if (error) throw new Error(`paul_runs : ${error.message}`)
  const meter = new Meter({ spentBeforeEur: await monthSpentEur(supabase), capEur: monthlyBudgetEur() })
  const finish = (summary, err = null) => supabase.from('paul_runs').update({ finished_at: iso(), input_tokens: meter.input, output_tokens: meter.output, searches: meter.searches, cost_eur: Number(meter.runEur.toFixed(4)), summary, error: err }).eq('id', data.id)
  return { meter, finish }
}

async function budgetStop(supabase, e, notify) {
  const month = parisDay().slice(0, 7)
  const a = await agentRow(supabase)
  if (a.config.budget_notified_month === month) return
  await setConfig(supabase, { budget_notified_month: month })
  const { logActivity } = require('../activity')
  await logActivity(supabase, { agent: 'paul', kind: 'budget_reached', summary: `Paul : ${e.spent.toFixed(2)} € dépensés sur ${e.cap} € ce mois (PAUL_MONTHLY_BUDGET_EUR). Plus rien n'est préparé jusqu'au 1er ; les emails déjà approuvés partent quand même.` })
  if (notify) { try { await notify({ subject: `Paul — budget mensuel atteint (${e.cap} €)`, html: `<p>Paul a atteint son plafond : ${e.spent.toFixed(2)} € estimés ce mois-ci sur ${e.cap} € (variable PAUL_MONTHLY_BUDGET_EUR).</p><p>Il ne prépare plus rien jusqu'au 1er du mois prochain. Les emails déjà approuvés partent quand même.</p>` }) } catch (x) { console.error('Paul budget email failed:', x.message) } }
}

/** Pool top-up: discovery and contact search (zones in order: IDF, PO, Occitanie, big cities). */
async function runPrepare({ supabase, trigger = 'cron', budgetMs = 270000, notify = null, minPool = 60 }) {
  const deadline = Date.now() + budgetMs
  resetRun()
  const { meter, finish } = await startRun(supabase, 'prepare', trigger)
  const summary = { discovered: 0, excluded: 0, enriched: 0, with_email: 0 }
  try {
    const { count: pool } = await supabase.from('paul_targets').select('id', { count: 'exact', head: true }).eq('status', 'à contacter')
    const { count: fresh } = await supabase.from('paul_targets').select('id', { count: 'exact', head: true }).eq('status', 'nouveau')
    summary.pool_before = pool || 0
    if ((pool || 0) + (fresh || 0) < minPool * 2) {
      const known = await knownSirens(supabase)
      for (const [zone, want] of [['idf', 30], ['po', 10], ['occitanie', 10], ['villes', 8]]) {
        if (Date.now() > deadline - 150000) break
        const r = await discoverZone(zone, { want, knownSirens: known, deadline: deadline - 150000 })
        for (const t of r.targets) { const { error } = await supabase.from('paul_targets').upsert(t, { onConflict: 'siren', ignoreDuplicates: true }); if (!error) { summary.discovered++; known.add(t.siren) } }
        for (const x of r.excluded) { await supabase.from('paul_targets').upsert({ activity: x.activity, siren: x.siren, siret: x.siret || null, name: x.name || '—', zone, department: x.department || null, status: 'exclu', excluded_reason: x.reason }, { onConflict: 'siren', ignoreDuplicates: true }); summary.excluded++ }
      }
    }
    const { data: todo } = await supabase.from('paul_targets').select('*').eq('status', 'nouveau').is('contact_checked_at', null).order('score', { ascending: false }).limit(60)
    let next = 0
    const worker = async () => {
      while (next < (todo || []).length && Date.now() < deadline - 20000) {
        const t = todo[next++]
        try {
          const c = await enrichOne(supabase, t, { meter })
          await updateTarget(supabase, 'paul_targets', t.id, { website: c.website || null, email: c.email || null, email_source_url: c.email_source_url || null, email_seen_at: c.email_seen_at || null, email_status: c.email_status, email_why: c.why, phone: c.phone || null, phone_source_url: c.phone_source_url || null, contact_checked_at: iso(), status: c.status, excluded_reason: c.excluded_reason, facts: [...(t.facts || []), ...(c.facts || [])], updated_at: iso(), contact_kind: c.contact_kind || null, contact_name: c.contact_name || null, contact_role: c.contact_role || null, contact_source_url: c.contact_source_url || null, contact_seen_at: c.contact_seen_at || null })
          summary.enriched++; if (c.status === 'à contacter') summary.with_email++
        } catch (e) { if (e instanceof BudgetReached) throw e; summary.errors = [...(summary.errors || []), `${t.name} : ${String(e.message).slice(0, 120)}`].slice(0, 10) }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    await finish(summary)
    return { ...summary, cost_eur: meter.runEur }
  } catch (e) {
    if (e instanceof BudgetReached) { await budgetStop(supabase, e, notify); await finish({ ...summary, budget_stopped: true }, e.message); return { ...summary, budget_stopped: true, error: e.message } }
    await finish(summary, String(e.message).slice(0, 500)); throw e
  }
}

/** Daily: settle, deliverability, drafts and follow-ups (send days), scheduling. */
async function runDaily({ supabase, trigger = 'cron', budgetMs = 270000, notify = null, settings = null, now = new Date() }) {
  const deadline = Date.now() + budgetMs
  const { meter, finish } = await startRun(supabase, 'daily', trigger)
  const a = await agentRow(supabase)
  const mode = a.config.mode === 'auto' && prospectFrom() ? 'auto' : 'validation'
  const summary = { mode, settled: 0, polled: 0, drafts: 0, followups: 0, flagged: 0 }
  try {
    summary.settled = await settleSent(supabase, now)
    summary.polled = await pollEvents(supabase, { notify })
    summary.rates = await checkRates(supabase, { notify })
    if ((await agentRow(supabase)).status === 'paused') { await finish({ ...summary, stopped: true }); return { ...summary, stopped: true } }
    if (!isSendDay(now)) { await finish({ ...summary, note: 'pas un jour d\'envoi' }); return summary }
    const due = iso(new Date(now - SCHEDULE.followupAfterDays * 86400000))
    const { data: toFollow } = await supabase.from('paul_targets').select('*').eq('status', 'envoyé').lte('first_sent_at', due).limit(60)
    for (const t of toFollow || []) {
      if (Date.now() > deadline - 60000) break
      const { data: steps } = await supabase.from('paul_emails').select('step, subject, body_text, status, redirected').eq('target_id', t.id)
      if ((steps || []).some(s => s.step === 2 && !s.redirected && !['rejeté', 'annulé', 'échec'].includes(s.status))) continue
      const first = (steps || []).find(s => s.step === 1 && s.status === 'envoyé' && !s.redirected)
      if (!first || await contactBlock(supabase, t.email, t.id)) continue
      const row = await draftFor(supabase, t, { step: 2, meter, mode, previous: { objet: first.subject, texte: first.body_text } })
      summary.followups++; if (row.draft_check) summary.flagged++
    }
    const { count: waiting } = await supabase.from('paul_emails').select('id', { count: 'exact', head: true }).eq('status', 'à valider').eq('step', 1)
    const want = mode === 'auto' ? SCHEDULE.autoMaxPerDay : Math.max(0, SCHEDULE.validationDraftsPerDay - (waiting || 0))
    const { data: pool } = await supabase.from('paul_targets').select('*').eq('status', 'à contacter').order('score', { ascending: false }).limit(want + 15)
    for (const t of pool || []) {
      if (summary.drafts >= want || Date.now() > deadline - 60000) break
      if (mode === 'auto' && t.email_status !== 'vérifié') continue
      const block = await contactBlock(supabase, t.email, t.id)
      if (block) { await supabase.from('paul_targets').update({ status: 'exclu', excluded_reason: block, updated_at: iso() }).eq('id', t.id); continue }
      try { const row = await draftFor(supabase, t, { step: 1, meter, mode }); summary.drafts++; if (row.draft_check) summary.flagged++ } catch (e) { if (e instanceof BudgetReached) throw e; summary.errors = [...(summary.errors || []), `${t.name} : ${String(e.message).slice(0, 120)}`].slice(0, 10) }
    }
    summary.schedule = await scheduleApproved(supabase, { settings, now: new Date(), mode })
    await finish(summary)
    return { ...summary, cost_eur: meter.runEur }
  } catch (e) {
    if (e instanceof BudgetReached) { await budgetStop(supabase, e, notify); await finish({ ...summary, budget_stopped: true }, e.message); return { ...summary, budget_stopped: true, error: e.message } }
    await finish(summary, String(e.message).slice(0, 500)); throw e
  }
}

// Emails from Paul go ONLY to Nordine (NOTIFICATION_EMAIL): stops, budget.
function nordineNotifier() {
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFICATION_EMAIL) return null
  return async ({ subject, html }) => {
    const { Resend } = require('resend')
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: 'Paul - Exadrone Enterprise <contact@exadrone-enterprise.com>', to: process.env.NOTIFICATION_EMAIL, subject, html })
    if (error) throw new Error(error.message || 'Resend error')
  }
}

module.exports = { nordineNotifier, discoverZone, quotas, enrichOne, draftFor, settleSent, scheduleApproved, cancelForTarget, handleReply, handleUnsubscribe, handleEmailEvent, checkRates, rates, stop, pollEvents, runPrepare, runDaily, agentRow, setConfig, contactBlock, startRun, knownSirens }
