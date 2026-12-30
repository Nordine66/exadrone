// Sacha — B2B prospecting of syndics de copropriété (gré à gré).
//
// prepare (cron, every day 05:15 UTC): tops up the pool of targets from the
//   public registers (RNIC + SIRENE), finds their website and a generic
//   contact address published on it.
// daily (cron, every day 06:15 UTC): settles sent emails, checks bounces and
//   complaints (automatic stop above 5 % or at the first complaint), and on
//   send days (Monday → Thursday) writes the day's drafts and follow-ups.
//   Validation mode (weeks 1-2): drafts wait for Nordine in the « Sacha » tab;
//   an approved email is scheduled in today's window (8:30–11:30 Paris) or the
//   next send day. Automatic mode (switched by Nordine himself, after 14 days of
//   sends): at most 25 new emails per day, randomized spacing; a draft with a
//   problem is never sent automatically.
// Every email: sender identified, reason, one-click unsubscribe. Unsubscribes
// are permanent (table unsubscribes). Replies stop everything for that target
// and create a deal in Margaux's pipeline (source « sacha »).
const { ZONES, SCHEDULE, DELIVERABILITY, monthlyBudgetEur } = require('./config')
const { rnicZone, sireneLookup, exclusionReason, networkByName } = require('./sources')
const { scoreTarget } = require('./score')
const { findContact } = require('./contact')
const { writeEmail } = require('./writer')
const { windowToday, pickSlots, isSendDay, parisDay, scheduleSend, cancelScheduled, lastEvent } = require('./mail')
const { Meter, BudgetReached, monthSpentEur } = require('./meter')
const { resetRun } = require('./fetcher')

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const iso = (d = new Date()) => new Date(d).toISOString()
const domainOf = (email) => String(email || '').split('@')[1]?.toLowerCase() || null

async function agentRow(supabase) {
  const { data } = await supabase.from('agents').select('status, config').eq('slug', 'sacha').single()
  return { status: data?.status || 'active', config: { mode: 'validation', ...(data?.config || {}) } }
}
async function setConfig(supabase, patch) {
  const a = await agentRow(supabase)
  await supabase.from('agents').update({ config: { ...a.config, ...patch }, updated_at: iso() }).eq('slug', 'sacha')
}

// ── 1. Découverte ─────────────────────────────────────────────────────────────────
// Ordre de passage (décision du 26/12/2026) : tous les syndics indépendants
// avant les réseaux (Nestenn, Oralia, Foncia…), puis le score.
const byPriority = (a, b) => ((a.network ? 1 : 0) - (b.network ? 1 : 0)) || ((b.score || 0) - (a.score || 0))

// Targets of a zone from RNIC, best first, checked in SIRENE. Pure when
// supabase is null (dry run): returns rows, writes nothing.
async function discoverZone(zone, { want = 30, knownSirens = new Set(), lookups = Math.ceil(want * 1.6), deadline = Infinity, log = () => {} } = {}) {
  const seenAt = iso()
  const rows = await rnicZone(zone, { seenAt, onDepartment: (dep, err, n) => log(`RNIC ${dep} : ${err ? 'erreur ' + err.message : n + ' syndic(s)'}`) })
  const pre = rows.filter(r => !knownSirens.has(r.siren) && r.copros > 0)
    .map(r => ({ ...r, network: networkByName(r.name), pre: scoreTarget({ ...r, network: networkByName(r.name) }).score }))
    .sort((a, b) => ((a.network ? 1 : 0) - (b.network ? 1 : 0)) || (b.pre - a.pre)) // indépendants d'abord, puis réseaux
  const out = [], excluded = []
  const doneSiren = new Set()
  for (const r of pre) {
    if (out.length >= want || excluded.length + out.length >= lookups + want || Date.now() > deadline) break
    if (doneSiren.has(r.siren)) continue
    doneSiren.add(r.siren)
    let s = null
    try { s = await sireneLookup(r.siren, r.siret) } catch (e) { excluded.push({ ...r, reason: `SIRENE indisponible : ${e.message}` }); continue }
    await sleep(160) // API Recherche d'entreprises : 7 requêtes/s au plus
    const why = exclusionReason(s)
    if (why) { excluded.push({ ...r, reason: why }); continue }
    const office = s.etablissement?.lat ? s.etablissement : s.siege
    const network = r.network || networkByName(s.name) || (['ETI', 'GE'].includes(s.categorie) ? `groupe (${s.categorie})` : null)
    const sc = scoreTarget({ copros: r.copros, lots: r.lots, zone, network, office })
    out.push({
      kind: 'syndic', siren: r.siren, siret: r.siret, name: s.name || r.name, office_commune: office.commune || r.office_commune,
      office_address: office.adresse || null, office_postcode: office.code_postal || null, department: String(office.code_postal || '').slice(0, 2) || null,
      zone, lat: office.lat, lng: office.lng, nearest_base: sc.detail.nearest_base?.name || null, distance_km: sc.detail.nearest_base?.km ?? null,
      copros: r.copros, lots: r.lots, by_department: r.by_department, network, categorie: s.categorie || null,
      facts: [...r.facts, { fact: `Société active (SIREN ${r.siren}), activité ${s.activite || '—'}, siège : ${s.siege.adresse || '—'}${s.categorie ? `, catégorie ${s.categorie}` : ''}`, source: 'Annuaire des entreprises (SIRENE)', source_url: s.source_url, seen_at: seenAt }],
      score: sc.score, score_detail: sc.detail, status: 'nouveau'
    })
  }
  return { targets: out.sort(byPriority), excluded, rnicCount: rows.length }
}

async function knownSirens(supabase) {
  const set = new Set()
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from('sacha_targets').select('siren').range(from, from + 999)
    ;(data || []).forEach(r => set.add(r.siren))
    if (!data || data.length < 1000) break
  }
  return set
}

// Zero duplicate: never an address already unsubscribed, already prospected by
// Chloé/Hugo (same address or same domain), or used by another Sacha target.
async function contactBlock(supabase, email, targetId = null) {
  const e = String(email || '').toLowerCase(), d = domainOf(e)
  const [{ data: un }, { data: pr }, { data: st }] = await Promise.all([
    supabase.from('unsubscribes').select('email').eq('email', e).limit(1),
    supabase.from('prospects').select('email, status').ilike('email', `%@${d}`).limit(1),
    supabase.from('sacha_targets').select('id').ilike('email', e).limit(2)
  ])
  if (un?.length) return 'adresse désinscrite (définitif)'
  if (pr?.length) return `domaine déjà prospecté par Chloé/Hugo (${pr[0].status})`
  if ((st || []).some(x => x.id !== targetId)) return 'adresse déjà utilisée par une autre cible'
  return null
}

async function enrichOne(supabase, t, { meter }) {
  const c = await findContact(t, { supabase, meter })
  let status = c.email ? 'à contacter' : 'sans email', block = null
  if (c.email_status === 'refus') { status = 'exclu'; block = c.why }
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

// ── 2. Brouillons ────────────────────────────────────────────────────────────────
async function draftFor(supabase, t, { step, meter, mode, previous = null }) {
  const d = await writeEmail(t, { step, previous, supabase, meter })
  // Contact nominatif : toujours l'accord de Nordine, même en mode automatique.
  const status = mode === 'auto' && !d.check && t.contact_kind !== 'nominatif' ? 'approuvé' : 'à valider'
  const row = { target_id: t.id, step, to_email: t.email, subject: d.objet, body_text: d.texte, draft_check: d.check, status, auto: status === 'approuvé', model: d.model, approved_at: status === 'approuvé' ? iso() : null }
  if (supabase) {
    const { error } = await supabase.from('sacha_emails').insert(row)
    if (error) throw new Error(`sacha_emails : ${error.message}`)
    if (step === 1) await supabase.from('sacha_targets').update({ status: 'brouillon', updated_at: iso() }).eq('id', t.id)
  }
  return row
}

// ── 3. Envois ──────────────────────────────────────────────────────────────────
// Programmé → envoyé once the scheduled time is past.
async function settleSent(supabase, now = new Date()) {
  const { data } = await supabase.from('sacha_emails').select('id, target_id, step, scheduled_for, redirected').eq('status', 'programmé').lte('scheduled_for', iso(now)).limit(500)
  for (const e of data || []) {
    await supabase.from('sacha_emails').update({ status: 'envoyé', sent_at: e.scheduled_for, updated_at: iso() }).eq('id', e.id).eq('status', 'programmé')
    // Test mode: the email went to Nordine, not to the syndic — the sequence does not move.
    if (e.redirected) { if (e.step === 1) await supabase.from('sacha_targets').update({ status: 'à contacter', updated_at: iso() }).eq('id', e.target_id).eq('status', 'brouillon'); continue }
    const patch = e.step === 1 ? { status: 'envoyé', first_sent_at: e.scheduled_for } : { status: 'relancé', followup_sent_at: e.scheduled_for }
    await supabase.from('sacha_targets').update({ ...patch, updated_at: iso() }).eq('id', e.target_id).in('status', e.step === 1 ? ['brouillon', 'à contacter'] : ['envoyé'])
  }
  // Relance faite il y a plus de 14 jours sans réponse : la séquence est terminée.
  await supabase.from('sacha_targets').update({ status: 'terminé', updated_at: iso() }).eq('status', 'relancé').lte('followup_sent_at', iso(new Date(now - 14 * 86400000)))
  return (data || []).length
}

/**
 * Schedules approved emails in today's window (nothing if not a send day or
 * the window is over: they wait for the next send day).
 */
async function scheduleApproved(supabase, { settings, now = new Date(), mode = 'validation', onlyIds = null } = {}) {
  const win = windowToday(now)
  if (!win) return { scheduled: 0, reason: 'hors créneau d\'envoi (lundi → jeudi, 8 h 30 – 11 h 30)' }
  const a = await agentRow(supabase)
  if (a.status === 'paused') return { scheduled: 0, reason: 'Sacha est en pause' }
  // Décision du 26/12/2026 : aucun envoi à un syndic avant que le sous-domaine
  // d'envoi (prospection.exadrone-enterprise.com) soit vérifié dans Resend et
  // que SACHA_FROM soit réglé. Le mode test (tout vers Nordine) reste possible.
  if (!settings?.test_mode && !process.env.SACHA_FROM) return { scheduled: 0, reason: 'SACHA_FROM non réglé : le sous-domaine d\'envoi n\'est pas encore vérifié, rien ne part vers les syndics (le mode test reste possible)' }
  const { data: today } = await supabase.from('sacha_emails').select('scheduled_for, step, status').in('status', ['programmé', 'envoyé']).gte('scheduled_for', iso(new Date(win.start - 4 * 3600000))).lte('scheduled_for', iso(new Date(win.end)))
  const taken = (today || []).map(e => new Date(e.scheduled_for).getTime())
  const newToday = (today || []).filter(e => e.step === 1).length
  let q = supabase.from('sacha_emails').select('id, target_id, step, to_email, subject, body_text, draft_check, auto, sacha_targets(id, status, email, email_source_url)').eq('status', 'approuvé').order('step', { ascending: false }).order('approved_at', { ascending: true }).limit(80)
  if (onlyIds) q = q.in('id', onlyIds)
  const { data: approved } = await q
  // Fonction du contact nominatif (migration 028) : lue à part, ignorée si la colonne manque.
  const roles = new Map()
  if (approved && approved.length) { const { data: rr, error: re } = await supabase.from('sacha_targets').select('id, contact_role').in('id', [...new Set(approved.map(e => e.target_id))]); if (!re) (rr || []).forEach(r => roles.set(r.id, r.contact_role)) }
  let room = Math.max(0, Math.floor((win.end - win.start) / (SCHEDULE.minGapMinutes * 60000)) - taken.length)
  let newRoom = mode === 'auto' ? Math.max(0, SCHEDULE.autoMaxPerDay - newToday) : Infinity
  const list = []
  for (const e of approved || []) {
    if (list.length >= room) break
    if (e.step === 1 && newRoom <= 0) continue
    if (e.auto && e.draft_check) continue // never automatic with a problem
    const t = e.sacha_targets
    const okStatus = e.step === 1 ? ['brouillon', 'à contacter'] : ['envoyé']
    if (!t || !okStatus.includes(t.status)) { await supabase.from('sacha_emails').update({ status: 'annulé', error: `cible au statut « ${t?.status || '?'} »`, updated_at: iso() }).eq('id', e.id); continue }
    const block = await contactBlock(supabase, e.to_email, t.id)
    if (block) { await supabase.from('sacha_emails').update({ status: 'annulé', error: block, updated_at: iso() }).eq('id', e.id); continue }
    list.push(e); if (e.step === 1) newRoom--
  }
  const slots = pickSlots(list.length, win, taken)
  let scheduled = 0; const errors = []
  for (const [i, e] of list.entries()) {
    try {
      const r = await scheduleSend({ settings, to: e.to_email, objet: e.subject, texte: e.body_text, scheduledAt: slots[i], source_url: e.sacha_targets?.email_source_url || null, contact_role: roles.get(e.target_id) || null })
      await supabase.from('sacha_emails').update({ status: 'programmé', scheduled_for: slots[i], resend_id: r.resend_id, redirected: r.redirected, updated_at: iso() }).eq('id', e.id)
      scheduled++
    } catch (err) {
      errors.push(err.message)
      await supabase.from('sacha_emails').update({ status: 'échec', error: String(err.message).slice(0, 300), updated_at: iso() }).eq('id', e.id)
    }
  }
  return { scheduled, errors, test_mode: !!settings?.test_mode }
}

async function cancelForTarget(supabase, targetId, reason) {
  const { data } = await supabase.from('sacha_emails').select('id, resend_id, status').eq('target_id', targetId).in('status', ['à valider', 'approuvé', 'programmé'])
  for (const e of data || []) {
    if (e.status === 'programmé') { try { await cancelScheduled(e.resend_id) } catch (x) { console.error('Sacha cancel failed:', x.message) } }
    await supabase.from('sacha_emails').update({ status: 'annulé', error: reason, updated_at: iso() }).eq('id', e.id)
  }
  return (data || []).length
}

// ── 4. Réponses, désinscriptions, rebonds, plaintes ─────────────────────────────
async function findTargetByEmail(supabase, email) {
  const e = String(email || '').toLowerCase()
  const { data } = await supabase.from('sacha_targets').select('*').ilike('email', e).limit(1)
  if (data?.length) return data[0]
  const d = domainOf(e)
  if (!d || /gmail|yahoo|hotmail|outlook|orange|free|sfr|wanadoo|laposte|icloud|live|aol|gmx|bbox|numericable/.test(d)) return null
  const { data: byDomain } = await supabase.from('sacha_targets').select('*').ilike('email', `%@${d}`).in('status', ['envoyé', 'relancé', 'terminé', 'brouillon']).limit(1)
  return byDomain?.[0] || null
}

// A reply (webhook or « A répondu » button): stop + deal in Margaux's pipeline.
async function handleReply(supabase, { email, subject = '', snippet = '', target = null }) {
  const t = target || await findTargetByEmail(supabase, email)
  if (!t) return null
  if (['désinscrit', 'plainte'].includes(t.status)) return t
  const cancelled = await cancelForTarget(supabase, t.id, 'réponse reçue')
  const deal = {
    source: 'sacha', source_id: t.id, channel: 'sacha', company_type: t.kind === 'bailleur' ? 'bailleur' : 'syndic',
    title: `${t.name} — réponse à Sacha`, contact_email: email || t.email, city: t.office_commune, department: t.department,
    stage: 'Nouveau', lead_at: iso(), notes: [subject && `Objet : ${subject}`, snippet && String(snippet).slice(0, 500)].filter(Boolean).join('\n') || null
  }
  let dealId = t.deal_id || null
  const { data: ins, error } = await supabase.from('deals').upsert(deal, { onConflict: 'source,source_id', ignoreDuplicates: true }).select('id')
  if (error) console.error('Sacha deal insert failed:', error.message)
  if (ins?.[0]?.id) dealId = ins[0].id
  else if (!dealId) dealId = (await supabase.from('deals').select('id').eq('source', 'sacha').eq('source_id', t.id).limit(1)).data?.[0]?.id || null
  await supabase.from('sacha_targets').update({ status: 'répondu', replied_at: iso(), deal_id: dealId, updated_at: iso() }).eq('id', t.id)
  return { ...t, status: 'répondu', deal_id: dealId, cancelled }
}

async function handleUnsubscribe(supabase, email) {
  const e = String(email || '').toLowerCase()
  const { data } = await supabase.from('sacha_targets').select('id').ilike('email', e)
  for (const t of data || []) {
    await cancelForTarget(supabase, t.id, 'désinscription')
    await supabase.from('sacha_targets').update({ status: 'désinscrit', updated_at: iso() }).eq('id', t.id)
  }
  return (data || []).length
}

// Resend event for one of our emails (webhook or daily polling).
async function handleEmailEvent(supabase, { resendId, type, notify = null }) {
  const { data } = await supabase.from('sacha_emails').select('id, target_id, to_email').eq('resend_id', resendId).limit(1)
  const e = data?.[0]; if (!e) return null
  if (type === 'bounced') {
    await supabase.from('sacha_emails').update({ status: 'rebond', last_event: 'bounced', updated_at: iso() }).eq('id', e.id)
    await supabase.from('sacha_targets').update({ status: 'rebond', updated_at: iso() }).eq('id', e.target_id)
    await cancelForTarget(supabase, e.target_id, 'rebond')
    await checkRates(supabase, { notify })
  } else if (type === 'complained') {
    await supabase.from('sacha_emails').update({ status: 'plainte', last_event: 'complained', updated_at: iso() }).eq('id', e.id)
    await supabase.from('sacha_targets').update({ status: 'plainte', updated_at: iso() }).eq('id', e.target_id)
    await supabase.from('unsubscribes').upsert({ email: String(e.to_email).toLowerCase() }, { onConflict: 'email' })
    await cancelForTarget(supabase, e.target_id, 'plainte')
    await stop(supabase, `plainte pour spam reçue (${e.to_email})`, notify)
  } else if (type) {
    await supabase.from('sacha_emails').update({ last_event: type, updated_at: iso() }).eq('id', e.id)
  }
  return e
}

// Bounce rate over the last 30 days (status of our sent emails).
async function rates(supabase) {
  const since = iso(new Date(Date.now() - DELIVERABILITY.windowDays * 86400000))
  const { data } = await supabase.from('sacha_emails').select('status').in('status', ['envoyé', 'rebond', 'plainte']).eq('redirected', false).gte('sent_at', since).limit(5000)
  const sent = (data || []).length
  const bounced = (data || []).filter(e => e.status === 'rebond').length
  const complaints = (data || []).filter(e => e.status === 'plainte').length
  return { sent, bounced, complaints, bounce_rate: sent ? bounced / sent : 0 }
}

async function checkRates(supabase, { notify = null } = {}) {
  const r = await rates(supabase)
  if (r.complaints) await stop(supabase, `${r.complaints} plainte(s) pour spam`, notify)
  else if (r.sent >= DELIVERABILITY.minSentForRate && r.bounce_rate > DELIVERABILITY.maxBounceRate) await stop(supabase, `taux de rebond ${(r.bounce_rate * 100).toFixed(1).replace('.', ',')} % (${r.bounced} sur ${r.sent} envois en 30 jours), au-dessus de 5 %`, notify)
  return r
}

// Automatic stop: pause, cancel every scheduled email, one email to Nordine per day.
async function stop(supabase, reason, notify = null) {
  const a = await agentRow(supabase)
  await supabase.from('agents').update({ status: 'paused', config: { ...a.config, stopped_reason: reason, stopped_at: iso() }, updated_at: iso() }).eq('slug', 'sacha')
  const { data } = await supabase.from('sacha_emails').select('id, resend_id').eq('status', 'programmé')
  for (const e of data || []) { try { await cancelScheduled(e.resend_id) } catch { /* logged below */ } await supabase.from('sacha_emails').update({ status: 'annulé', error: `arrêt automatique : ${reason}`, updated_at: iso() }).eq('id', e.id) }
  const today = parisDay()
  if (notify && a.config.stop_notified_on !== today) {
    try {
      await notify({ subject: `⛔ Sacha arrêté automatiquement : ${reason}`, html: `<p>Sacha s'est mis en pause : <strong>${reason}</strong>.</p><p>${(data || []).length} email(s) programmé(s) ont été annulés. Aucun autre email ne partira tant que vous ne le relancez pas depuis l'onglet « Agents » (bouton reprendre), après avoir regardé l'onglet « Sacha ».</p>` })
      await setConfig(supabase, { stop_notified_on: today })
    } catch (e) { console.error('Sacha stop email failed:', e.message) }
  }
  const { logActivity } = require('../activity')
  await logActivity(supabase, { agent: 'sacha', kind: 'agent_stopped', summary: `Sacha arrêté automatiquement : ${reason}` })
  await supabase.from('sacha_runs').insert({ kind: 'stop', trigger: 'auto', finished_at: iso(), summary: { reason, cancelled: (data || []).length } })
}

// Polls Resend for recent sends without a final event (safety net if the
// webhook events are not configured).
async function pollEvents(supabase, { notify = null, max = 40 } = {}) {
  if (!process.env.RESEND_API_KEY) return 0
  const since = iso(new Date(Date.now() - 4 * 86400000))
  const { data } = await supabase.from('sacha_emails').select('id, resend_id, last_event').eq('status', 'envoyé').eq('redirected', false).gte('sent_at', since).not('resend_id', 'is', null).limit(max)
  let n = 0
  for (const e of data || []) {
    if (['delivered', 'bounced', 'complained', 'opened', 'clicked'].includes(e.last_event)) continue
    try { const ev = await lastEvent(e.resend_id); if (ev && ev !== e.last_event) { await handleEmailEvent(supabase, { resendId: e.resend_id, type: ev, notify }); n++ } } catch { /* next time */ }
    await sleep(600) // Resend : 2 requêtes/s
  }
  return n
}

// ── 5. Passages ──────────────────────────────────────────────────────────────────
async function startRun(supabase, kind, trigger) {
  const { data, error } = await supabase.from('sacha_runs').insert({ kind, trigger }).select('id').single()
  if (error) throw new Error(`sacha_runs : ${error.message}`)
  const meter = new Meter({ spentBeforeEur: await monthSpentEur(supabase), capEur: monthlyBudgetEur() })
  const finish = (summary, err = null) => supabase.from('sacha_runs').update({ finished_at: iso(), input_tokens: meter.input, output_tokens: meter.output, searches: meter.searches, cost_eur: Number(meter.runEur.toFixed(4)), summary, error: err }).eq('id', data.id)
  return { meter, finish }
}

async function budgetStop(supabase, e, notify) {
  const month = parisDay().slice(0, 7)
  const a = await agentRow(supabase)
  if (notify && a.config.budget_notified_month !== month) {
    try { await notify({ subject: `Sacha — budget mensuel atteint (${e.cap} €)`, html: `<p>Sacha a atteint son plafond : ${e.spent.toFixed(2)} € estimés ce mois-ci sur ${e.cap} € (variable SACHA_MONTHLY_BUDGET_EUR).</p><p>Il ne prépare plus rien jusqu'au 1er du mois prochain. Les emails déjà approuvés partent quand même (l'envoi ne coûte rien en IA).</p>` }); await setConfig(supabase, { budget_notified_month: month }) } catch (x) { console.error('Sacha budget email failed:', x.message) }
  }
}

/** Pool top-up: discovery (RNIC + SIRENE) and contact search. */
async function runPrepare({ supabase, trigger = 'cron', budgetMs = 270000, notify = null, minPool = 60 }) {
  const deadline = Date.now() + budgetMs
  resetRun()
  const { meter, finish } = await startRun(supabase, 'prepare', trigger)
  const summary = { discovered: 0, excluded: 0, enriched: 0, with_email: 0 }
  try {
    const { count: pool } = await supabase.from('sacha_targets').select('id', { count: 'exact', head: true }).eq('status', 'à contacter')
    summary.pool_before = pool || 0
    const { count: fresh } = await supabase.from('sacha_targets').select('id', { count: 'exact', head: true }).eq('status', 'nouveau')
    if ((pool || 0) + (fresh || 0) < minPool * 2) {
      const known = await knownSirens(supabase)
      for (const zone of Object.keys(ZONES)) {
        if (Date.now() > deadline - 150000) break
        const want = zone === 'idf' ? 40 : 20
        const r = await discoverZone(zone, { want, knownSirens: known, deadline: deadline - 150000 })
        for (const t of r.targets) { const { error } = await supabase.from('sacha_targets').upsert(t, { onConflict: 'siren', ignoreDuplicates: true }); if (!error) summary.discovered++ }
        for (const x of r.excluded) { await supabase.from('sacha_targets').upsert({ kind: 'syndic', siren: x.siren, siret: x.siret, name: x.name, zone, copros: x.copros, lots: x.lots, status: 'exclu', excluded_reason: x.reason, facts: x.facts }, { onConflict: 'siren', ignoreDuplicates: true }); summary.excluded++ }
      }
    }
    // Contact search, best scores first, 3 at a time.
    const { data: todo } = await supabase.from('sacha_targets').select('*').eq('status', 'nouveau').is('contact_checked_at', null).order('network', { ascending: true, nullsFirst: true }).order('score', { ascending: false }).limit(60)
    let next = 0
    const worker = async () => {
      while (next < (todo || []).length && Date.now() < deadline - 20000) {
        const t = todo[next++]
        try {
          const c = await enrichOne(supabase, t, { meter })
          await updateTarget(supabase, 'sacha_targets', t.id, { website: c.website, email: c.email, email_source_url: c.email_source_url || null, email_seen_at: c.email_seen_at || null, email_status: c.email_status, email_why: c.why, phone: c.phone || null, phone_source_url: c.phone_source_url || null, phone_seen_at: c.phone_seen_at || null, phone_why: c.phone_why || null, contact_checked_at: iso(), status: c.status, excluded_reason: c.excluded_reason, facts: [...(t.facts || []), ...(c.facts || [])], updated_at: iso(), contact_kind: c.contact_kind || null, contact_name: c.contact_name || null, contact_role: c.contact_role || null, contact_source_url: c.contact_source_url || null, contact_seen_at: c.contact_seen_at || null })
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

/** Daily: settle, deliverability, drafts and follow-ups (send days), auto scheduling. */
async function runDaily({ supabase, trigger = 'cron', budgetMs = 270000, notify = null, settings = null, now = new Date() }) {
  const deadline = Date.now() + budgetMs
  const { meter, finish } = await startRun(supabase, 'daily', trigger)
  const a = await agentRow(supabase)
  const mode = a.config.mode === 'auto' ? 'auto' : 'validation'
  const summary = { mode, settled: 0, polled: 0, drafts: 0, followups: 0, flagged: 0 }
  try {
    summary.settled = await settleSent(supabase, now)
    summary.polled = await pollEvents(supabase, { notify })
    summary.rates = await checkRates(supabase, { notify })
    if ((await agentRow(supabase)).status === 'paused') { await finish({ ...summary, stopped: true }); return { ...summary, stopped: true } }
    if (!isSendDay(now)) { await finish({ ...summary, note: 'pas un jour d\'envoi' }); return summary }

    // Follow-ups due (7 days after the first email, no reply).
    const due = iso(new Date(now - SCHEDULE.followupAfterDays * 86400000))
    const { data: toFollow } = await supabase.from('sacha_targets').select('*').eq('status', 'envoyé').lte('first_sent_at', due).limit(60)
    for (const t of toFollow || []) {
      if (Date.now() > deadline - 60000) break
      const { data: steps } = await supabase.from('sacha_emails').select('step, subject, body_text, status, redirected').eq('target_id', t.id)
      if ((steps || []).some(s => s.step === 2 && !s.redirected && !['rejeté', 'annulé', 'échec'].includes(s.status))) continue
      const first = (steps || []).find(s => s.step === 1 && s.status === 'envoyé' && !s.redirected)
      if (!first || await contactBlock(supabase, t.email, t.id)) continue
      const row = await draftFor(supabase, t, { step: 2, meter, mode, previous: { objet: first.subject, texte: first.body_text } })
      summary.followups++; if (row.draft_check) summary.flagged++
    }

    // New first emails: 20 drafts a day in validation mode, 25 in automatic mode.
    const { count: waiting } = await supabase.from('sacha_emails').select('id', { count: 'exact', head: true }).eq('status', 'à valider').eq('step', 1)
    const want = mode === 'auto' ? SCHEDULE.autoMaxPerDay : Math.max(0, SCHEDULE.validationDraftsPerDay - (waiting || 0))
    const { data: pool } = await supabase.from('sacha_targets').select('*').eq('status', 'à contacter').order('network', { ascending: true, nullsFirst: true }).order('score', { ascending: false }).limit(want + 10)
    for (const t of pool || []) {
      if (summary.drafts >= want || Date.now() > deadline - 60000) break
      if (mode === 'auto' && t.email_status !== 'vérifié') continue // auto: only confirmed sites
      const block = await contactBlock(supabase, t.email, t.id)
      if (block) { await supabase.from('sacha_targets').update({ status: 'exclu', excluded_reason: block, updated_at: iso() }).eq('id', t.id); continue }
      try { const row = await draftFor(supabase, t, { step: 1, meter, mode }); summary.drafts++; if (row.draft_check) summary.flagged++ } catch (e) { if (e instanceof BudgetReached) throw e; summary.errors = [...(summary.errors || []), `${t.name} : ${String(e.message).slice(0, 120)}`].slice(0, 10) }
    }
    // Approved emails (validation: by Nordine; auto: drafts without problem) go out today.
    summary.schedule = await scheduleApproved(supabase, { settings, now: new Date(), mode })
    await finish(summary)
    return { ...summary, cost_eur: meter.runEur }
  } catch (e) {
    if (e instanceof BudgetReached) { await budgetStop(supabase, e, notify); await finish({ ...summary, budget_stopped: true }, e.message); return { ...summary, budget_stopped: true, error: e.message } }
    await finish(summary, String(e.message).slice(0, 500)); throw e
  }
}

// Automatic mode opens 14 days after the first email actually sent.
async function autoUnlock(supabase) {
  const { data } = await supabase.from('sacha_emails').select('sent_at').eq('status', 'envoyé').eq('redirected', false).order('sent_at', { ascending: true }).limit(1)
  const first = data?.[0]?.sent_at || null
  const opensAt = first ? new Date(new Date(first).getTime() + SCHEDULE.validationWeeks * 7 * 86400000) : null
  return { first_sent_at: first, opens_at: opensAt ? iso(opensAt) : null, open: !!opensAt && opensAt <= new Date() }
}

// Emails from Sacha go ONLY to Nordine (NOTIFICATION_EMAIL): stops, budget.
function nordineNotifier() {
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFICATION_EMAIL) return null
  return async ({ subject, html }) => {
    const { Resend } = require('resend')
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: 'Sacha - Exadrone Enterprise <contact@exadrone-enterprise.com>', to: process.env.NOTIFICATION_EMAIL, subject, html })
    if (error) throw new Error(error.message || 'Resend error')
  }
}

module.exports = { nordineNotifier, discoverZone, enrichOne, draftFor, settleSent, scheduleApproved, cancelForTarget, handleReply, handleUnsubscribe, handleEmailEvent, checkRates, rates, stop, pollEvents, runPrepare, runDaily, autoUnlock, agentRow, setConfig, contactBlock, startRun }
