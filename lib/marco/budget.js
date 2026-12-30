// Marco — plafond mensuel (MARCO_MONTHLY_BUDGET_EUR, 18 € par défaut ; décision
// de Nordine du 30/12/2026). Dépense du mois (heure de Paris) = appels Claude de
// Marco enregistrés dans claude_usage (migration 019) + recherches web (6 au plus
// par recherche de sources, 10 $ les 1 000, comptées d'après le journal
// « topic_research »). Les illustrations Vertex sont payées par les crédits
// Google Cloud (lib/marco/illustration.js) : hors de ce plafond.
//   80 % : une alerte (Max + journal), une fois par mois.
//   100 % : plus aucun appel IA de Marco jusqu'au 1er du mois (préparation,
//   corrections) ; un brouillon déjà prêt peut encore être publié (aucun coût).
'use strict'
const { logActivity } = require('../activity')

const PRICES = { // $ par million de jetons
  haiku: { input: 0.10, output: 0.50, cache: 0.01 },
  sonnet: { input: 2, output: 10, cache: 0.2 },
  opus: { input: 5, output: 25, cache: 0.5 }
}
const SEARCHES_PER_RESEARCH = 6
const SEARCH_USD = 0.01
const usdEur = () => Number(process.env.MARCO_USD_EUR) || 0.92
const monthlyBudgetEur = () => { const v = Number(process.env.MARCO_MONTHLY_BUDGET_EUR); return Number.isFinite(v) && v > 0 ? v : 18 }
const priceOf = (model) => /haiku/.test(model || '') ? PRICES.haiku : /opus/.test(model || '') ? PRICES.opus : PRICES.sonnet
const parisMonth = (d = new Date()) => new Date(d).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 7)

async function monthSpentEur(supabase, now = new Date()) {
  const month = parisMonth(now)
  const { data, error } = await supabase.from('claude_usage').select('model, input_tokens, output_tokens, cache_read_tokens').eq('agent_slug', 'marco').gte('day', `${month}-01`).limit(5000)
  if (error) throw new Error(`claude_usage : ${error.message}`)
  let usd = 0
  for (const r of data || []) {
    const p = priceOf(r.model)
    usd += ((r.input_tokens || 0) * p.input + (r.output_tokens || 0) * p.output + (r.cache_read_tokens || 0) * p.cache) / 1e6
  }
  const { data: research } = await supabase.from('agent_activity').select('id').eq('agent_slug', 'marco').eq('kind', 'topic_research').gte('created_at', `${month}-01T00:00:00+01:00`).limit(1000)
  usd += (research || []).length * SEARCHES_PER_RESEARCH * SEARCH_USD
  return usd * usdEur()
}

/**
 * État du budget ; envoie l'alerte de 80 % ou de 100 % une seule fois par mois.
 * Renvoie { spent, cap, pct, stopped }. En cas d'erreur de lecture : jamais
 * bloquant (stopped = false), l'erreur est renvoyée.
 */
async function check(supabase, { now = new Date(), alert = true } = {}) {
  const cap = monthlyBudgetEur()
  let spent
  try { spent = await monthSpentEur(supabase, now) } catch (e) { return { spent: null, cap, pct: null, stopped: false, error: e.message } }
  const pct = Math.round(100 * spent / cap)
  const stopped = spent >= cap
  if (alert && pct >= 80) {
    const month = parisMonth(now)
    const level = stopped ? 'stop' : 'warn'
    const { data: agent } = await supabase.from('agents').select('config').eq('slug', 'marco').maybeSingle()
    const config = (agent && agent.config) || {}
    const done = config.budget_alerts || {}
    if (done[month] !== 'stop' && done[month] !== level) {
      await supabase.from('agents').update({ config: { ...config, budget_alerts: { ...done, [month]: level } } }).eq('slug', 'marco')
      const eur = (n) => n.toFixed(2).replace('.', ',')
      await logActivity(supabase, stopped
        ? { agent: 'marco', kind: 'budget_reached', summary: `Marco : ${eur(spent)} € dépensés sur ${eur(cap)} € ce mois (MARCO_MONTHLY_BUDGET_EUR). Plus aucun article préparé jusqu'au 1er du mois ; un brouillon déjà prêt peut encore paraître.`, meta: { spent, cap } }
        : { agent: 'marco', kind: 'budget_warning', summary: `Marco : ${pct} % du budget du mois utilisé (${eur(spent)} € sur ${eur(cap)} €). Arrêt automatique à 100 %.`, meta: { spent, cap, pct } })
    }
  }
  return { spent: +spent.toFixed(2), cap, pct, stopped }
}

module.exports = { check, monthSpentEur, monthlyBudgetEur }
