// Rose — onglet « Rose - Clients et avis » (api/admin/dashboard.js?resource=rose).
// Tout envoi part d'un clic de Nordine (aucun mode automatique).
const rose = require('./index')
const { TIMING, MAINTENANCE_SERVICES, REFERRAL_LINE, reviewUrl, monthlyBudgetEur, fromAddress } = require('./config')
const { getSettings } = require('../settings')
const { logActivity } = require('../activity')

const migrationMessage = 'Migration 026 non exécutée dans Supabase : Rose n\'est pas encore disponible.'
const isMigrationError = (e) => /rose_|does not exist|schema cache/i.test(e?.message || '')
const SERVICES = ['toiture', 'facade', 'bardage', 'solaire', 'vitrage', 'inspection', 'cartographie', 'autre']
const clean = (v, n = 200) => v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, n)

async function handle(req, res, supabase) {
  const now = new Date().toISOString()
  if (req.method === 'GET') {
    try { await rose.syncClients(supabase) } catch (e) { if (isMigrationError(e)) return res.status(200).json({ migrationMissing: true, message: migrationMessage }) }
    const month = `${new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 7)}-01T00:00:00+01:00`
    const [{ data: clients, error }, { data: drafts }, { data: emails }, { data: reviews }, settings, { data: runs }, due] = await Promise.all([
      supabase.from('rose_clients').select('*').order('created_at', { ascending: false }).limit(1000),
      supabase.from('rose_emails').select('*, rose_clients(id, name, company, city, service, job_done_at, email)').eq('status', 'à valider').order('created_at', { ascending: true }).limit(100),
      supabase.from('rose_emails').select('id, client_id, kind, to_email, subject, status, sent_at, redirected, replied_at, error, reject_reason, rose_clients(name, company)').neq('status', 'à valider').order('updated_at', { ascending: false }).limit(200),
      supabase.from('rose_reviews').select('*').order('reported_at', { ascending: false }).limit(200),
      getSettings(supabase),
      supabase.from('rose_runs').select('cost_eur').gte('started_at', month).limit(5000),
      rose.dueDrafts(supabase).catch(() => [])
    ])
    if (isMigrationError(error)) return res.status(200).json({ migrationMissing: true, message: migrationMessage })
    if (error) return res.status(500).json({ error: error.message })
    const done = (clients || []).filter(c => c.job_done_at)
    return res.status(200).json({
      clients: clients || [], drafts: drafts || [], emails: emails || [], reviews: reviews || [], due: due.length,
      stats: { clients: (clients || []).length, jobs_done: done.length, review_asked: done.filter(c => c.review_requested_at).length, reviews: (reviews || []).length },
      test_mode: !!settings.test_mode, review_url: reviewUrl(), from: fromAddress(), referral_line: REFERRAL_LINE, timing: TIMING,
      maintenance_services: Object.keys(MAINTENANCE_SERVICES), services: SERVICES,
      budget: { spent_eur: (runs || []).reduce((x, r) => x + Number(r.cost_eur || 0), 0), cap_eur: monthlyBudgetEur() }
    })
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const b = req.body || {}
  const settings = await getSettings(supabase)

  if (b.action === 'add_client') { // formulaire « Ajouter un client »
    const email = clean(b.email, 200)?.toLowerCase()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'adresse email valide requise' })
    const row = { source: 'manuel', name: clean(b.name, 120), greeting_name: clean(b.greeting_name, 80), company: clean(b.company, 120), email, phone: clean(b.phone, 40), city: clean(b.city, 80), service: SERVICES.includes(b.service) ? b.service : null, job_done_at: clean(b.job_done_at, 10), notes: clean(b.notes, 1000) }
    const { data, error } = await supabase.from('rose_clients').insert(row).select('id').single()
    if (error) return res.status(400).json({ error: /unique|duplicate/i.test(error.message) ? 'ce client existe déjà' : error.message })
    await logActivity(supabase, { agent: 'rose', kind: 'admin_action', summary: `Rose : client ajouté à la main (${row.company || row.name || 'client'}, ${row.city || 'ville ?'})` })
    return res.status(200).json({ ok: true, id: data.id })
  }
  if (b.action === 'update_client') {
    const patch = {}
    for (const k of ['name', 'greeting_name', 'company', 'phone', 'city', 'notes']) if (k in b) patch[k] = clean(b[k], k === 'notes' ? 1000 : 120)
    if ('service' in b) patch.service = SERVICES.includes(b.service) ? b.service : null
    if ('email' in b) patch.email = clean(b.email, 200)?.toLowerCase() || null
    patch.updated_at = now
    const { error } = await supabase.from('rose_clients').update(patch).eq('id', b.id)
    return error ? res.status(400).json({ error: error.message }) : res.status(200).json({ ok: true })
  }
  if (b.action === 'job_done') { // « Chantier terminé » : déclenche la demande d'avis (pour TOUS les clients)
    const day = clean(b.date, 10) || now.slice(0, 10)
    const { error } = await supabase.from('rose_clients').update({ job_done_at: day, updated_at: now }).eq('id', b.id)
    if (error) return res.status(400).json({ error: error.message })
    return res.status(200).json({ ok: true, message: 'Chantier noté terminé : Rose prépare la demande d\'avis (bouton « Préparer maintenant » ou passage de demain matin).' })
  }
  if (b.action === 'prepare') { // « Préparer maintenant » : même passage que le cron, sans envoi
    const r = await require('./task').run({ supabase, trigger: 'admin' })
    return res.status(200).json({ ...r, message: `${r.drafts} brouillon(s) préparé(s)${r.budget_stopped ? ' — budget du mois atteint' : ''}` })
  }
  if (b.action === 'approve') {
    try {
      const r = await rose.approveAndSend(supabase, b.id, { settings, subject: b.subject ?? null, body: b.body ?? null, referral: b.referral ?? null })
      await logActivity(supabase, { agent: 'rose', kind: 'admin_action', summary: `Rose : email envoyé après validation${r.redirected ? ' (mode test : vers Nordine)' : ''}` })
      return res.status(200).json({ ok: true, message: r.redirected ? 'Envoyé en mode test, vers votre propre adresse.' : 'Envoyé au client.' })
    } catch (e) { return res.status(400).json({ error: e.message }) }
  }
  if (b.action === 'reject') {
    const reason = clean(b.reason, 200)
    if (!reason) return res.status(400).json({ error: 'motif requis' })
    const { data } = await supabase.from('rose_emails').update({ status: 'rejeté', reject_reason: reason, updated_at: now }).eq('id', b.id).eq('status', 'à valider').select('id, kind')
    await logActivity(supabase, { agent: 'rose', kind: 'admin_action', summary: `Rose : brouillon rejeté (${data?.[0]?.kind || '?'}) — motif : ${reason}` })
    return res.status(200).json({ ok: true })
  }
  if (b.action === 'review_received') { // bouton « Avis reçu »
    const c = await rose.reviewReceived(supabase, { clientId: b.client_id || null, note: b.note || '' })
    await logActivity(supabase, { agent: 'rose', kind: 'google_review', summary: `Nouvel avis Google signalé${c ? ` (${c.company || c.name || 'client'}${c.city ? `, ${c.city}` : ''})` : ''}${b.note ? ` — ${String(b.note).slice(0, 120)}` : ''}` })
    return res.status(200).json({ ok: true })
  }
  if (b.action === 'replied') {
    try {
      const r = await rose.replied(supabase, b.email_id, { note: b.note || '' })
      if (r.deal_id) await logActivity(supabase, { agent: 'rose', kind: 'rose_reply', summary: `${r.client.company || r.client.name || 'Un client'} a répondu à l'offre d'entretien — affaire créée dans le pipeline` })
      return res.status(200).json({ ok: true, deal_id: r.deal_id })
    } catch (e) { return res.status(400).json({ error: e.message }) }
  }
  return res.status(400).json({ error: 'action inconnue' })
}

module.exports = { handle, migrationMessage, isMigrationError }
