// Rose — existing clients: Google reviews and repeat business.
// - Clients: won deals of Margaux's pipeline (stage « Signé », with an email),
//   plus the ones Nordine adds by hand in the « Rose » tab.
// - Review request: once Nordine marks the job done, Rose drafts a short email
//   with the Google review link (GOOGLE_REVIEW_URL). ALL clients, never only the
//   happy ones; nothing in exchange; never a suggested text. One reminder after
//   5 days at most, only while no review is reported.
// - Maintenance offer: 10 to 11 months after the job (roofs, solar panels,
//   windows), validated prices only.
// - Nothing is sent without Nordine's approval (no automatic mode). An approved
//   email goes out immediately (test mode honoured).
const { TIMING, MAINTENANCE_SERVICES, reviewUrl, monthlyBudgetEur, PRICE, usdEur } = require('./config')
const { writeEmail } = require('./writer')
const { sendNow } = require('./mail')

const iso = (d = new Date()) => new Date(d).toISOString()
const DAY = 86400000
const monthsAgo = (n, now = new Date()) => { const d = new Date(now); d.setMonth(d.getMonth() - n); return d }
const parisMonth = (d = new Date()) => new Date(d).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 7)

const SERVICE_LABEL = { toiture: 'nettoyage de toiture', facade: 'nettoyage de façade', bardage: 'nettoyage de bardage', solaire: 'nettoyage de panneaux solaires', vitrage: 'nettoyage de vitres en hauteur', inspection: 'inspection par drone', cartographie: 'cartographie par drone' }

// ── Budget (ROSE_MONTHLY_BUDGET_EUR, 5 € by default) ──────────────────────────
class BudgetReached extends Error { constructor(spent, cap) { super(`Budget mensuel de Rose atteint : ${spent.toFixed(2)} € sur ${cap} €`); this.name = 'BudgetReached'; this.spent = spent; this.cap = cap } }
class Meter {
  constructor({ spentBeforeEur = 0, capEur = monthlyBudgetEur() } = {}) { this.spentBefore = spentBeforeEur; this.cap = capEur; this.input = 0; this.output = 0; this.usd = 0 }
  add(u) { const i = u?.input_tokens || 0, o = u?.output_tokens || 0; this.input += i; this.output += o; this.usd += i * PRICE.input + o * PRICE.output }
  get runEur() { return this.usd * usdEur() }
  get totalEur() { return this.spentBefore + this.runEur }
  guard(next = 0.02) { if (this.totalEur + next > this.cap) throw new BudgetReached(this.totalEur, this.cap) }
}
async function monthSpentEur(supabase) {
  const { data, error } = await supabase.from('rose_runs').select('cost_eur').gte('started_at', `${parisMonth()}-01T00:00:00+01:00`).limit(5000)
  if (error) throw new Error(`rose_runs : ${error.message}`)
  return (data || []).reduce((s, r) => s + Number(r.cost_eur || 0), 0)
}
async function startRun(supabase, kind, trigger) {
  const { data, error } = await supabase.from('rose_runs').insert({ kind, trigger }).select('id').single()
  if (error) throw new Error(`rose_runs : ${error.message}`)
  const meter = new Meter({ spentBeforeEur: await monthSpentEur(supabase) })
  const finish = (summary, err = null) => supabase.from('rose_runs').update({ finished_at: iso(), input_tokens: meter.input, output_tokens: meter.output, cost_eur: Number(meter.runEur.toFixed(4)), summary, error: err }).eq('id', data.id)
  return { meter, finish }
}

// ── 1. Clients ────────────────────────────────────────────────────────────────
// Won deals → rose_clients (insert only: Nordine's edits always win).
async function syncClients(supabase) {
  const { data: deals, error } = await supabase.from('deals').select('id, title, contact_name, contact_email, contact_phone, city, service, company_type, signed_at, quote_id').eq('stage', 'Signé').is('merged_into', null).limit(2000)
  if (error) throw new Error(`deals : ${error.message}`)
  const rows = (deals || []).filter(d => d.contact_email).map(d => ({
    source: 'pipeline', deal_id: d.id, name: d.contact_name || null, company: d.company_type && d.company_type !== 'particulier' ? String(d.title || '').split(' — ')[0].slice(0, 120) : null,
    email: String(d.contact_email).trim().toLowerCase(), phone: d.contact_phone || null, city: d.city || null, service: d.service || null, signed_at: d.signed_at || null
  }))
  let created = 0
  for (let i = 0; i < rows.length; i += 200) {
    const { data } = await supabase.from('rose_clients').upsert(rows.slice(i, i + 200), { onConflict: 'deal_id', ignoreDuplicates: true }).select('id')
    created += (data || []).length
  }
  return { signed_deals: (deals || []).length, with_email: rows.length, created }
}

// Why a client must not receive anything (null = OK).
async function clientBlock(supabase, c) {
  if (!c?.email) return 'pas d\'adresse email'
  if (['désinscrit', 'rebond'].includes(c.status)) return `client ${c.status}`
  const { data } = await supabase.from('unsubscribes').select('email').eq('email', String(c.email).toLowerCase()).limit(1)
  return data?.length ? 'adresse désinscrite (définitif)' : null
}

// ── 2. Brouillons ─────────────────────────────────────────────────────────────
async function draft(supabase, c, kind, { meter, previous = null }) {
  const d = await writeEmail(kind, { ...c, service_label: SERVICE_LABEL[c.service] || null }, { previous, supabase, meter })
  const row = { client_id: c.id, kind, job_ref: String(c.job_done_at).slice(0, 10), to_email: c.email, subject: d.objet, body_text: d.texte, draft_check: d.check, referral: kind === 'entretien', status: 'à valider', model: d.model }
  const { error } = await supabase.from('rose_emails').insert(row)
  if (error && !/duplicate|unique/i.test(error.message)) throw new Error(`rose_emails : ${error.message}`)
  return error ? null : row
}

// Which emails are due today. Pure selection, no write.
async function dueDrafts(supabase, now = new Date()) {
  const [{ data: clients }, { data: emails }] = await Promise.all([
    supabase.from('rose_clients').select('*').not('job_done_at', 'is', null).eq('status', 'actif').limit(5000),
    supabase.from('rose_emails').select('client_id, kind, job_ref, status, sent_at, redirected, subject, body_text').limit(20000)
  ])
  const live = (e) => !['rejeté', 'annulé', 'échec'].includes(e.status) && !e.redirected
  const has = (c, kind) => (emails || []).filter(e => e.client_id === c.id && e.kind === kind && e.job_ref === String(c.job_done_at).slice(0, 10))
  const out = []
  for (const c of clients || []) {
    const job = new Date(c.job_done_at)
    if (job > now) continue
    const avis = has(c, 'avis')
    // Every client whose job is done: no filter on satisfaction (Google rule).
    if (!avis.some(e => live(e) || e.status === 'rejeté') && now - job < 120 * DAY) out.push({ client: c, kind: 'avis' })
    const sent = avis.find(e => e.status === 'envoyé' && !e.redirected)
    if (sent && !c.review_received_at && now - new Date(sent.sent_at) >= TIMING.reviewReminderDays * DAY && !has(c, 'avis_relance').some(e => live(e) || e.status === 'rejeté')) out.push({ client: c, kind: 'avis_relance', previous: { objet: sent.subject, texte: sent.body_text } })
    if (MAINTENANCE_SERVICES[c.service] && job <= monthsAgo(TIMING.maintenanceFromMonths, now) && job >= monthsAgo(12, now) && !has(c, 'entretien').some(e => live(e) || e.status === 'rejeté')) out.push({ client: c, kind: 'entretien' })
  }
  return out
}

// ── 3. Envoi (après validation de Nordine) ────────────────────────────────────
async function approveAndSend(supabase, id, { settings, subject = null, body = null, referral = null } = {}) {
  const { data: e } = await supabase.from('rose_emails').select('*, rose_clients(*)').eq('id', id).eq('status', 'à valider').maybeSingle()
  if (!e) throw new Error('brouillon introuvable ou déjà traité')
  const c = e.rose_clients
  const block = await clientBlock(supabase, c)
  if (block) { await supabase.from('rose_emails').update({ status: 'annulé', error: block, updated_at: iso() }).eq('id', id); throw new Error(`annulé : ${block}`) }
  if (e.kind !== 'entretien' && !reviewUrl() && !settings?.test_mode) throw new Error('GOOGLE_REVIEW_URL non réglé : la demande d\'avis ne peut pas partir (le mode test reste possible)')
  const patch = {}
  if (subject != null) patch.subject = String(subject).trim().slice(0, 120)
  if (body != null) patch.body_text = String(body).trim().slice(0, 3000)
  if (referral != null) patch.referral = !!referral
  if (patch.subject || patch.body_text) {
    const { checkDraft } = require('./writer')
    const edited = (patch.subject && patch.subject !== e.subject) || (patch.body_text && patch.body_text !== e.body_text)
    if (edited) { patch.edited = true; patch.draft_check = checkDraft({ objet: patch.subject || e.subject, texte: patch.body_text || e.body_text }, e.kind, c) }
  }
  const final = { ...e, ...patch }
  if (final.draft_check && e.kind !== 'entretien' && /Google/.test(final.draft_check)) throw new Error(`refusé : ${final.draft_check}`)
  const { data: claimed } = await supabase.from('rose_emails').update({ ...patch, status: 'envoi', approved_at: iso(), updated_at: iso() }).eq('id', id).eq('status', 'à valider').select('id')
  if (!claimed?.length) throw new Error('déjà en cours d\'envoi')
  try {
    const r = await sendNow({ settings, client: c, kind: e.kind, objet: final.subject, texte: final.body_text, referral: final.referral })
    await supabase.from('rose_emails').update({ status: 'envoyé', sent_at: iso(), resend_id: r.resend_id, redirected: r.redirected, updated_at: iso() }).eq('id', id)
    if (!r.redirected) {
      const col = { avis: 'review_requested_at', avis_relance: 'review_reminded_at', entretien: 'maintenance_offered_at' }[e.kind]
      await supabase.from('rose_clients').update({ [col]: iso(), updated_at: iso() }).eq('id', c.id)
    }
    return { sent: true, redirected: r.redirected }
  } catch (err) {
    await supabase.from('rose_emails').update({ status: 'échec', error: String(err.message).slice(0, 300), updated_at: iso() }).eq('id', id)
    throw err
  }
}

// ── 4. Retours : avis reçu, réponse, désinscription, rebond ───────────────────
async function reviewReceived(supabase, { clientId = null, note = '' } = {}) {
  let c = null
  if (clientId) { const { data } = await supabase.from('rose_clients').select('*').eq('id', clientId).maybeSingle(); c = data }
  await supabase.from('rose_reviews').insert({ client_id: c?.id || null, note: String(note || '').slice(0, 300) || null })
  if (c) {
    await supabase.from('rose_clients').update({ review_received_at: iso(), updated_at: iso() }).eq('id', c.id)
    // Plus de relance : l'avis est là.
    await supabase.from('rose_emails').update({ status: 'annulé', error: 'avis reçu', updated_at: iso() }).eq('client_id', c.id).eq('kind', 'avis_relance').eq('status', 'à valider')
  }
  return c
}

async function replied(supabase, emailId, { note = '' } = {}) {
  const { data: e } = await supabase.from('rose_emails').select('*, rose_clients(*)').eq('id', emailId).maybeSingle()
  if (!e) throw new Error('email introuvable')
  const c = e.rose_clients
  await supabase.from('rose_emails').update({ replied_at: iso(), updated_at: iso() }).eq('id', e.id)
  if (e.kind !== 'entretien') return { deal_id: null }
  const deal = {
    source: 'rose', source_id: e.id, channel: 'rose', company_type: c.company ? 'entreprise' : 'particulier',
    title: `${c.company || c.name || c.email} — entretien (Rose)`.slice(0, 200), contact_name: c.name, contact_email: c.email, contact_phone: c.phone,
    service: c.service, city: c.city, stage: 'Nouveau', lead_at: iso(), stage_changed_at: iso(),
    notes: [`Client existant : réponse à l'offre d'entretien envoyée le ${new Date(e.sent_at).toLocaleDateString('fr-FR')}.`, note && String(note).slice(0, 500)].filter(Boolean).join('\n')
  }
  const { data: ins, error } = await supabase.from('deals').upsert(deal, { onConflict: 'source,source_id', ignoreDuplicates: true }).select('id')
  if (error) throw new Error(`deals : ${error.message}`)
  const dealId = ins?.[0]?.id || (await supabase.from('deals').select('id').eq('source', 'rose').eq('source_id', e.id).limit(1)).data?.[0]?.id || null
  await supabase.from('rose_clients').update({ maintenance_replied_at: iso(), updated_at: iso() }).eq('id', c.id)
  return { deal_id: dealId, client: c }
}

async function handleUnsubscribe(supabase, email) {
  const e = String(email || '').toLowerCase()
  const { data, error } = await supabase.from('rose_clients').select('id').ilike('email', e)
  if (error) return 0
  for (const c of data || []) {
    await supabase.from('rose_clients').update({ status: 'désinscrit', updated_at: iso() }).eq('id', c.id)
    await supabase.from('rose_emails').update({ status: 'annulé', error: 'désinscription', updated_at: iso() }).eq('client_id', c.id).eq('status', 'à valider')
  }
  return (data || []).length
}

async function handleEmailEvent(supabase, { resendId, type }) {
  if (!resendId || !['bounced', 'complained'].includes(type)) return null
  const { data } = await supabase.from('rose_emails').select('id, client_id, to_email').eq('resend_id', resendId).limit(1)
  const e = data?.[0]; if (!e) return null
  await supabase.from('rose_emails').update({ status: type === 'bounced' ? 'rebond' : 'plainte', last_event: type, updated_at: iso() }).eq('id', e.id)
  await supabase.from('rose_clients').update({ status: type === 'bounced' ? 'rebond' : 'désinscrit', updated_at: iso() }).eq('id', e.client_id)
  if (type === 'complained') await supabase.from('unsubscribes').upsert({ email: String(e.to_email).toLowerCase() }, { onConflict: 'email' })
  return e
}

// ── 5. Passage quotidien : synchronisation + brouillons dus ──────────────────
async function runDaily({ supabase, trigger = 'cron', now = new Date(), max = 15 }) {
  const { meter, finish } = await startRun(supabase, 'daily', trigger)
  const summary = { drafts: 0, flagged: 0, by_kind: {} }
  try {
    summary.sync = await syncClients(supabase)
    const due = await dueDrafts(supabase, now)
    summary.due = due.length
    for (const x of due.slice(0, max)) {
      if (await clientBlock(supabase, x.client)) continue
      const row = await draft(supabase, x.client, x.kind, { meter, previous: x.previous })
      if (!row) continue
      summary.drafts++; summary.by_kind[x.kind] = (summary.by_kind[x.kind] || 0) + 1; if (row.draft_check) summary.flagged++
    }
    await finish(summary)
    return { ...summary, cost_eur: meter.runEur }
  } catch (e) {
    if (e instanceof BudgetReached) {
      await finish({ ...summary, budget_stopped: true }, e.message)
      const { data: a } = await supabase.from('agents').select('config').eq('slug', 'rose').maybeSingle()
      if (a?.config?.budget_notified_month !== parisMonth()) {
        await supabase.from('agents').update({ config: { ...(a?.config || {}), budget_notified_month: parisMonth() } }).eq('slug', 'rose')
        await require('../activity').logActivity(supabase, { agent: 'rose', kind: 'budget_reached', summary: `Rose : ${e.spent.toFixed(2)} € sur ${e.cap} € ce mois (ROSE_MONTHLY_BUDGET_EUR). Plus de nouveau brouillon jusqu'au 1er.` })
      }
      return { ...summary, budget_stopped: true, error: e.message }
    }
    await finish(summary, String(e.message).slice(0, 500)); throw e
  }
}

module.exports = { syncClients, dueDrafts, draft, approveAndSend, reviewReceived, replied, handleUnsubscribe, handleEmailEvent, runDaily, clientBlock, startRun, Meter, BudgetReached, SERVICE_LABEL }
