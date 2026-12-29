// Paul — onglet « Paul - Partenaires » (api/admin/dashboard.js?resource=paul).
// Rien ne part vers un partenaire sans clic de Nordine en mode validation ; sans
// PROSPECT_FROM, rien ne part du tout (mode test seulement, vers Nordine).
const paul = require('./index')
const { WEIGHTS, CRITERIA_LABELS, SCHEDULE, ACTIVITIES, ZONES, monthlyBudgetEur, SENDER, fromAddress, prospectFrom } = require('./config')
const { getSettings } = require('../settings')
const { logActivity } = require('../activity')

const migrationMessage = 'Migration 025 non exécutée dans Supabase : Paul n\'est pas encore disponible.'
const isMigrationError = (e) => /paul_|does not exist|schema cache/i.test(e?.message || '')

async function handle(req, res, supabase) {
  const now = new Date().toISOString()
  if (req.method === 'GET') {
    try { await paul.settleSent(supabase) } catch (e) { if (isMigrationError(e)) return res.status(200).json({ migrationMissing: true, message: migrationMessage }) }
    const month = `${new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 7)}-01T00:00:00+01:00`
    const [{ data: drafts, error }, { data: emails }, { data: targets }, agent, rates, settings, { data: runs }] = await Promise.all([
      supabase.from('paul_emails').select('*, paul_targets(id, name, activity, office_commune, department, zone, effectif, rge, rge_solar, score, website, email, email_status, email_why, email_source_url, facts, status)').eq('status', 'à valider').order('step', { ascending: false }).order('created_at', { ascending: true }).limit(60),
      supabase.from('paul_emails').select('id, target_id, step, to_email, subject, status, scheduled_for, sent_at, redirected, last_event, error, auto, edited, paul_targets(name, office_commune)').neq('status', 'à valider').order('updated_at', { ascending: false }).limit(150),
      supabase.from('paul_targets').select('id, name, activity, office_commune, department, zone, effectif, rge, rge_solar, nearest_base, score, score_detail, website, email, email_status, email_why, email_source_url, phone, phone_source_url, status, excluded_reason, first_sent_at, followup_sent_at, replied_at, deal_id, facts, updated_at').order('score', { ascending: false, nullsFirst: false }).limit(500),
      paul.agentRow(supabase), paul.rates(supabase), getSettings(supabase),
      supabase.from('paul_runs').select('cost_eur').gte('started_at', month).limit(5000)
    ])
    if (isMigrationError(error)) return res.status(200).json({ migrationMissing: true, message: migrationMessage })
    if (error) return res.status(500).json({ error: error.message })
    const counts = {}; (targets || []).forEach(t => { counts[t.status] = (counts[t.status] || 0) + 1 })
    return res.status(200).json({
      drafts: drafts || [], emails: emails || [], targets: targets || [], counts,
      agent: { status: agent.status, mode: agent.config.mode, stopped_reason: agent.config.stopped_reason || null, dns: agent.config.dns || null },
      rates, test_mode: !!settings.test_mode, paused_all: !!settings.paused_all, prospect_from: !!prospectFrom(),
      budget: { spent_eur: (runs || []).reduce((x, r) => x + Number(r.cost_eur || 0), 0), cap_eur: monthlyBudgetEur() },
      weights: WEIGHTS, criteria: CRITERIA_LABELS, schedule: SCHEDULE, sender: { ...SENDER, from: fromAddress() },
      activities: Object.fromEntries(Object.entries(ACTIVITIES).map(([k, a]) => [k, a.label])), zones: Object.fromEntries(Object.entries(ZONES).map(([k, z]) => [k, z.label]))
    })
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const body = req.body || {}
  const settings = await getSettings(supabase)
  const agent = await paul.agentRow(supabase)
  const mode = agent.config.mode === 'auto' && prospectFrom() ? 'auto' : 'validation'

  if (body.action === 'approve') {
    const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).filter(Boolean).slice(0, 60)
    if (!ids.length) return res.status(400).json({ error: 'id requis' })
    if (ids.length === 1 && (body.subject != null || body.body != null)) {
      const { checkDraft } = require('./writer')
      const { data: e } = await supabase.from('paul_emails').select('*, paul_targets(*)').eq('id', ids[0]).single()
      const subject = String(body.subject ?? e.subject).trim().slice(0, 120), text = String(body.body ?? e.body_text).trim().slice(0, 3000)
      if (!subject || !text) return res.status(400).json({ error: 'objet et texte requis' })
      const edited = subject !== e.subject || text !== e.body_text
      await supabase.from('paul_emails').update({ subject, body_text: text, edited: e.edited || edited, draft_check: edited ? checkDraft({ objet: subject, texte: text }, e.paul_targets, { step: e.step }) : e.draft_check, updated_at: now }).eq('id', e.id)
    }
    const { data: upd } = await supabase.from('paul_emails').update({ status: 'approuvé', approved_at: now, auto: false, updated_at: now }).in('id', ids).eq('status', 'à valider').select('id')
    if (settings.paused_all || agent.status === 'paused') return res.status(200).json({ approved: (upd || []).length, scheduled: 0, message: 'Approuvé, mais Paul est en pause : rien ne partira avant la reprise.' })
    const r = await paul.scheduleApproved(supabase, { settings, mode, onlyIds: ids })
    await logActivity(supabase, { agent: 'paul', kind: 'admin_action', summary: `Paul : ${(upd || []).length} email(s) approuvé(s), ${r.scheduled} programmé(s)${settings.test_mode ? ' (mode test : vers Nordine)' : ''}` })
    return res.status(200).json({ approved: (upd || []).length, ...r, message: r.scheduled ? `${r.scheduled} email(s) programmé(s) entre 8 h 30 et 11 h 30${settings.test_mode ? ' — mode test : ils partent vers votre adresse, pas vers les partenaires' : ''}.` : `${(upd || []).length} approuvé(s) : ${r.reason || 'partira au prochain créneau d\'envoi'}.` })
  }
  if (body.action === 'reject' || body.action === 'reject_many') {
    const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).filter(Boolean).slice(0, 60)
    const { data: list } = await supabase.from('paul_emails').update({ status: 'rejeté', updated_at: now }).in('id', ids).eq('status', 'à valider').select('target_id, step')
    for (const e of list || []) await supabase.from('paul_targets').update({ status: e.step === 1 ? 'exclu' : 'terminé', excluded_reason: e.step === 1 ? 'rejeté par Nordine' : null, updated_at: now }).eq('id', e.target_id)
    return res.status(200).json({ ok: true, message: `${(list || []).length} email(s) rejeté(s).` })
  }
  if (body.action === 'rewrite') {
    const { data: e } = await supabase.from('paul_emails').select('*, paul_targets(*)').eq('id', body.id).eq('status', 'à valider').single()
    if (!e) return res.status(404).json({ error: 'brouillon introuvable' })
    const run = await paul.startRun(supabase, 'admin', 'admin')
    let previous = null
    if (e.step === 2) { const { data: f } = await supabase.from('paul_emails').select('subject, body_text').eq('target_id', e.target_id).eq('step', 1).eq('status', 'envoyé').limit(1); previous = f?.[0] ? { objet: f[0].subject, texte: f[0].body_text } : null }
    await supabase.from('paul_emails').update({ status: 'rejeté', error: 'réécrit à la demande de Nordine', updated_at: now }).eq('id', e.id)
    try {
      const row = await paul.draftFor(supabase, e.paul_targets, { step: e.step, meter: run.meter, mode: 'validation', previous })
      await run.finish({ rewrite: e.id })
      return res.status(200).json({ ok: true, draft_check: row.draft_check })
    } catch (x) { await supabase.from('paul_emails').update({ status: 'à valider', error: null }).eq('id', e.id); await run.finish({ rewrite: e.id }, x.message); return res.status(500).json({ error: x.message }) }
  }
  if (body.action === 'replied') {
    const { data: t } = await supabase.from('paul_targets').select('*').eq('id', body.target_id).single()
    if (!t) return res.status(404).json({ error: 'cible introuvable' })
    const r = await paul.handleReply(supabase, { email: t.email, subject: 'Réponse signalée par Nordine', snippet: body.note || '', target: t })
    await logActivity(supabase, { agent: 'paul', kind: 'paul_reply', summary: `${t.name} (${ACTIVITIES[t.activity]?.label || t.activity}) a répondu — affaire « Partenaire » créée, relance annulée` })
    return res.status(200).json({ ok: true, deal_id: r?.deal_id || null })
  }
  if (body.action === 'exclude') {
    await paul.cancelForTarget(supabase, body.target_id, 'exclu par Nordine')
    await supabase.from('paul_targets').update({ status: 'exclu', excluded_reason: String(body.reason || 'exclu par Nordine').slice(0, 200), updated_at: now }).eq('id', body.target_id)
    return res.status(200).json({ ok: true })
  }
  if (body.action === 'mode') {
    const want = body.mode === 'auto' ? 'auto' : 'validation'
    if (want === 'auto' && !prospectFrom()) return res.status(400).json({ error: 'Le mode automatique demande d\'abord PROSPECT_FROM (sous-domaine d\'envoi vérifié dans Resend).' })
    await paul.setConfig(supabase, { mode: want })
    await logActivity(supabase, { agent: 'paul', kind: 'admin_action', summary: `Paul passe en mode ${want === 'auto' ? 'automatique (25 emails par jour au plus, lundi → jeudi, 8 h 30 – 11 h 30)' : 'validation'}` })
    return res.status(200).json({ ok: true, mode: want })
  }
  if (body.action === 'test_email') {
    const r = await require('../test-email').sendTestEmail('paul')
    await logActivity(supabase, { agent: 'paul', kind: 'admin_action', summary: `Paul : email de test envoyé à ${r.to} depuis ${r.from}` })
    return res.status(200).json(r)
  }
  if (body.action === 'dns') {
    const r = await require('./deliverability').dnsCheck()
    await paul.setConfig(supabase, { dns: r })
    return res.status(200).json(r)
  }
  if (body.action === 'run') { // « Lancer maintenant » : même passage que le cron
    const r = await require('./task').run({ supabase, action: body.step === 'prepare' ? 'prepare' : 'daily', trigger: 'admin', settings })
    return res.status(200).json({ ...r, message: body.step === 'prepare' ? `${r.discovered} entreprise(s) ajoutée(s), ${r.with_email} adresse(s) trouvée(s)` : `${r.drafts} brouillon(s) préparé(s)` })
  }
  return res.status(400).json({ error: 'action inconnue' })
}

module.exports = { handle, migrationMessage, isMigrationError }
