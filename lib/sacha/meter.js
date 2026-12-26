// Sacha — cost meter and hard monthly cap (SACHA_MONTHLY_BUDGET_EUR, 10 € by
// default). Every paid call goes through guard() first; tokens are priced per
// model, web searches at 10 $ per 1 000.
const { priceOf, SEARCH_PRICE, usdEur, monthlyBudgetEur } = require('./config')

class BudgetReached extends Error { constructor(spent, cap) { super(`Budget mensuel de Sacha atteint : ${spent.toFixed(2)} € dépensés sur ${cap} €`); this.name = 'BudgetReached'; this.spent = spent; this.cap = cap } }

class Meter {
  constructor({ spentBeforeEur = 0, capEur = monthlyBudgetEur() } = {}) {
    this.spentBefore = spentBeforeEur; this.cap = capEur
    this.input = 0; this.output = 0; this.searches = 0; this.usd = 0; this.byModel = {}
  }
  add(usage, searches = 0, model = null) {
    const i = usage?.input_tokens || 0, o = usage?.output_tokens || 0, p = priceOf(model)
    this.input += i; this.output += o; this.searches += searches
    this.usd += i * p.input + o * p.output + searches * SEARCH_PRICE
    const m = this.byModel[model || 'claude-sonnet-5-5'] ||= { input: 0, output: 0, calls: 0, searches: 0 }
    m.input += i; m.output += o; m.calls++; m.searches += searches
  }
  get runEur() { return this.usd * usdEur() }
  get totalEur() { return this.spentBefore + this.runEur }
  guard(nextEur = 0.03) { if (this.totalEur + nextEur > this.cap) throw new BudgetReached(this.totalEur, this.cap) }
}

const parisDay = (d = new Date()) => new Date(d).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' })

// Spend of the current Paris month (sacha_runs, migration 021).
async function monthSpentEur(supabase, now = new Date()) {
  const month = parisDay(now).slice(0, 7)
  const { data, error } = await supabase.from('sacha_runs').select('cost_eur').gte('started_at', `${month}-01T00:00:00+01:00`).limit(5000)
  if (error) throw new Error(`sacha_runs : ${error.message}`)
  return (data || []).reduce((s, r) => s + Number(r.cost_eur || 0), 0)
}

module.exports = { Meter, BudgetReached, monthSpentEur, parisDay }
