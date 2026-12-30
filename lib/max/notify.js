// Max — messages envoyés de lui-même à Nordine (décision du 27/12/2026).
// - Nouvelle demande de devis ou nouveau contact : tout de suite, même la nuit.
// - Réponse d'un prospect ou d'un syndic, article de Marco publié ou bloqué,
//   erreur d'un agent, plafond de budget atteint : tout de suite, sauf pendant
//   les heures calmes (21:00 → 7:30, heure de Paris) : le message est alors mis
//   de côté (max_outbox) et repris dans le point de 8:00.
// Ne lève jamais d'erreur : une notification ratée ne doit rien bloquer.
'use strict'

const telegram = require('./telegram')
const { supabaseStore } = require('./store')
const { short } = require('./data')

const QUIET_START = 21 * 60      // 21:00
const QUIET_END = 7 * 60 + 30    // 07:30

function parisMinutes(now = new Date()) {
  const [h, m] = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Paris' }).split(':').map(Number)
  return (h % 24) * 60 + m
}
const isQuiet = (now = new Date()) => { const m = parisMinutes(now); return m >= QUIET_START || m < QUIET_END }

async function maxPaused(supabase) {
  try {
    const { data } = await supabase.from('agents').select('status').eq('slug', 'max').maybeSingle()
    return data?.status === 'paused'
  } catch (e) { return false }
}

/**
 * Envoie (ou met de côté la nuit) un message à Nordine.
 * urgent = true : envoyé même pendant les heures calmes (demandes de devis).
 */
async function notify(supabase, text, { urgent = false, kind = 'info', now = new Date() } = {}) {
  try {
    const chat = telegram.allowedChat()
    if (!telegram.configured() || !chat || !supabase) return { skipped: 'Telegram non configuré' }
    if (await maxPaused(supabase)) return { skipped: 'Max en pause' }
    if (!urgent && isQuiet(now)) {
      await supabaseStore(supabase).queue(text, kind)
      return { queued: true }
    }
    await telegram.sendMessage(chat, text)
    return { sent: true }
  } catch (e) {
    console.error('Max notify failed:', e.message)
    return { error: e.message }
  }
}

// Journal d'activité → message de Max. Seuls ces événements sont signalés.
const NAMES = { victoria: 'Victoria', marco: 'Marco', chloe: 'Chloé', hugo: 'Hugo', alice: 'Alice', margaux: 'Margaux', oscar: 'Oscar', sacha: 'Sacha', paul: 'Paul', rose: 'Rose' }
function messageFor({ agent, kind, summary, meta = {} }) {
  const s = short(summary, 350)
  switch (kind) {
    case 'web_quote': return { urgent: true, text: `🔥 Nouvelle demande de devis (devis instantané du site)\n${s}\n→ Onglet Pipeline de l'admin pour rappeler.` }
    case 'contact_lead': return { urgent: true, text: `📩 Nouveau contact depuis le site\n${s}` }
    case 'lead_captured': return { urgent: true, text: `📞 Nouveau contact recueilli par Victoria\n${s}` }
    case 'reply_received': return { text: `💬 Un prospect a répondu\n${s}` }
    case 'syndic_reply': case 'sacha_reply': return { text: `💬 Un syndic a répondu (Sacha)\n${s}` }
    case 'paul_reply': return { text: `🤝 Un partenaire a répondu (Paul)\n${s}\n→ Affaire « Partenaire » dans l'onglet Pipeline.` }
    case 'rose_reply': return { text: `💬 Un client a répondu à Rose\n${s}\n→ Affaire dans l'onglet Pipeline.` }
    case 'google_review': return { text: `⭐ Nouvel avis Google signalé\n${s}` }
    case 'rose_drafts': return meta.count ? { text: `🌹 Rose : ${s}\n→ Onglet Rose de l'admin pour valider.` } : null
    case 'article_published': return { text: `📰 Marco : ${s}` }
    case 'weekly_blocked': return { text: `⛔ Marco : ${s}\n→ Onglet Marco de l'admin.` }
    case 'agent_stopped': return { urgent: true, text: `⛔ ${s}\n→ Rien ne repart sans toi (onglet Agents).` }
    case 'competitor_articles': return { text: `📝 Oscar : ${s}\n→ Onglet Concurrents ; sujets proposés à Marco dans l'onglet Blog.` }
    case 'competitor_watch': return meta.budget_stopped ? { text: `💶 Oscar : plafond de budget atteint, veille arrêtée pour le mois.\n${s}` } : null
    case 'alice_failed': return { urgent: true, text: `⚠️ Alice : ${s}\n→ Onglet Alice, « Passages d'Alice ».` }
    case 'alice_skipped': return { text: `⏸ Alice : ${s}` }
    case 'budget_warning': return { text: `💶 ${NAMES[agent] || agent || 'Agent'} : ${s}` }
    case 'budget_reached': return { text: `💶 ${NAMES[agent] || agent || 'Agent'} : plafond de budget atteint.\n${s}` }
    default: return null
  }
}

async function fromActivity(supabase, row) {
  const m = messageFor(row || {})
  if (!m) return null
  return notify(supabase, m.text, { urgent: !!m.urgent, kind: row.kind })
}

// Erreur d'un agent (lib/claude.js, une fois par jour et par agent).
function agentError(supabase, agent, err) {
  const name = NAMES[agent] || agent
  return notify(supabase, `🔴 ${name} en échec : ${short(err && err.message, 200)}\nRien n'a été envoyé ni publié. Détail : « État des agents » dans l'admin.`, { kind: 'agent_error' })
}

// Plafond mensuel de Max lui-même : un seul message par mois (agents.config).
async function maxBudgetOnce(supabase, spent, cap, now = new Date()) {
  try {
    const month = now.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 7)
    const { data } = await supabase.from('agents').select('config').eq('slug', 'max').maybeSingle()
    const config = data?.config || {}
    if (config.budget_notified_month === month) return false
    await supabase.from('agents').update({ config: { ...config, budget_notified_month: month } }).eq('slug', 'max')
    await notify(supabase, `💶 Max : plafond mensuel atteint (${spent.toFixed(2).replace('.', ',')} € sur ${String(cap).replace('.', ',')} €). Je ne réponds plus qu'aux commandes (/brief, /kpi, /actions, /alice, /concurrents, /agents) jusqu'au 1er du mois. Pour relever le plafond : variable MAX_MONTHLY_BUDGET_EUR dans Vercel.`, { urgent: true, kind: 'budget_reached' })
    return true
  } catch (e) { return false }
}

module.exports = { notify, fromActivity, agentError, maxBudgetOnce, messageFor, isQuiet, parisMinutes }
