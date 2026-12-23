// Oscar — cost meter and hard monthly budget (OSCAR_MONTHLY_BUDGET_EUR, 15 €
// by default). Every paid call goes through `guard()` first: once the month's
// spend (finished runs + this run) would pass the cap, Oscar stops.
const { PRICE, usdEur, monthlyBudgetEur } = require('./config')

class BudgetReached extends Error { constructor(spent, cap) { super(`Budget mensuel d'Oscar atteint : ${spent.toFixed(2)} € dépensés sur ${cap} €`); this.name = 'BudgetReached'; this.spent = spent; this.cap = cap } }

class Meter {
  constructor({ spentBeforeEur = 0, capEur = monthlyBudgetEur() } = {}) {
    this.spentBefore = spentBeforeEur; this.cap = capEur
    this.input = 0; this.output = 0; this.searches = 0
  }
  add(usage, searches = 0) {
    this.input += usage?.input_tokens || 0
    this.output += usage?.output_tokens || 0
    this.searches += searches
  }
  get runEur() { return (this.input * PRICE.input + this.output * PRICE.output + this.searches * PRICE.search) * usdEur() }
  get totalEur() { return this.spentBefore + this.runEur }
  // `nextEur` = rough upper estimate of the call about to be made.
  guard(nextEur = 0.05) { if (this.totalEur + nextEur > this.cap) throw new BudgetReached(this.totalEur, this.cap) }
}

// Spend of the current Paris month (finished and running runs).
async function monthSpentEur(supabase, now = new Date()) {
  const month = now.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 7)
  const { data, error } = await supabase.from('oscar_runs').select('cost_eur, started_at').gte('started_at', `${month}-01T00:00:00+01:00`).limit(2000)
  if (error) throw new Error(`oscar_runs : ${error.message}`)
  return (data || []).reduce((s, r) => s + Number(r.cost_eur || 0), 0)
}

module.exports = { Meter, BudgetReached, monthSpentEur }
