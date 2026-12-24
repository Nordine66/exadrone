// Margaux — monthly revenue targets (signed amount HT), decided by Nordine on
// 24/12/2026 and editable in the KPI tab (table revenue_targets, migration 019).
// Progress, gap and the quote volume needed are computed from real deals only;
// the volume needed is an estimate at the current conversion rate and is
// always labelled as such. A value that cannot be computed is null with a reason.
const { parisDay } = require('./constants')

// Same values as the seed of migration 019 (used only by the demo dry run when
// there is no database).
const DEFAULT_TARGETS = (() => {
  const out = []
  for (let m = 1; m <= 12; m++) out.push({ month: `2027-${String(m).padStart(2, '0')}-01`, target_ht: m <= 3 ? 10000 : m <= 9 ? 30000 : 50000 })
  return out
})()

// Window used for « the current conversion rate » and the average signed deal.
const RATE_WINDOW_DAYS = 90

const round = (n, k = 0) => n == null ? null : Math.round(n * 10 ** k) / 10 ** k
const monthKey = (d) => String(d).slice(0, 7)
const dayDiff = (a, b) => Math.round((new Date(`${a}T12:00:00Z`) - new Date(`${b}T12:00:00Z`)) / 86400000)

function signedIn(deals, month) {
  const s = deals.filter(d => !d.merged_into && d.stage === 'Signé' && d.signed_at && monthKey(parisDay(d.signed_at)) === month)
  const withAmount = s.filter(d => d.amount_ht != null)
  return { count: s.length, amount: round(withAmount.reduce((t, d) => t + Number(d.amount_ht), 0), 2), without_amount: s.length - withAmount.length }
}

/**
 * Progress toward the target of the current Paris month.
 * @returns {object} month, target_ht, signed_ht, progress_pct, gap_ht, rate…,
 *   quotes_needed (estimate), why (reason when a value is null)
 */
function targetProgress(deals, targets, { now = new Date() } = {}) {
  const live = deals.filter(d => !d.merged_into)
  const today = parisDay(now)
  const month = today.slice(0, 7)
  const [y, m] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  const t = (targets || []).find(x => monthKey(x.month) === month)
  const signed = signedIn(live, month)
  const out = {
    month, target_ht: t ? Number(t.target_ht) : null, signed_ht: signed.amount, signed_count: signed.count, signed_without_amount: signed.without_amount,
    days_left: dayDiff(lastDay, today) + 1,
    quotes_sent_this_month: live.filter(d => d.quote_sent_at && monthKey(parisDay(d.quote_sent_at)) === month).length
  }
  if (!t) return { ...out, progress_pct: null, gap_ht: null, quotes_needed: null, why: `aucun objectif saisi pour ${month}` }
  out.progress_pct = out.target_ht ? round(100 * signed.amount / out.target_ht, 1) : null
  out.gap_ht = round(Math.max(0, out.target_ht - signed.amount), 2)

  // Current conversion rate: quotes sent in the last 90 days, and how many of
  // them are signed today. Average signed deal over the same 90 days.
  const since = new Date(now.getTime() - RATE_WINDOW_DAYS * 86400000)
  const quotes = live.filter(d => d.quote_sent_at && new Date(d.quote_sent_at) >= since)
  const quotesSigned = quotes.filter(d => d.stage === 'Signé' && d.signed_at)
  const signedRecent = live.filter(d => d.stage === 'Signé' && d.signed_at && new Date(d.signed_at) >= since && d.amount_ht != null)
  out.rate_window_days = RATE_WINDOW_DAYS
  out.rate_quotes = quotes.length
  out.rate_signed = quotesSigned.length
  out.quote_to_signed_pct = quotes.length ? round(100 * quotesSigned.length / quotes.length, 1) : null
  out.avg_signed_ht = signedRecent.length ? round(signedRecent.reduce((s, d) => s + Number(d.amount_ht), 0) / signedRecent.length, 2) : null

  if (out.gap_ht === 0) return { ...out, quotes_needed: 0, why: 'objectif du mois atteint' }
  if (!quotes.length) return { ...out, quotes_needed: null, why: `aucun devis envoyé sur les ${RATE_WINDOW_DAYS} derniers jours : taux de signature inconnu` }
  if (!quotesSigned.length) return { ...out, quotes_needed: null, why: `aucun des ${quotes.length} devis des ${RATE_WINDOW_DAYS} derniers jours n'est signé : taux de signature nul, volume nécessaire incalculable` }
  if (out.avg_signed_ht == null) return { ...out, quotes_needed: null, why: `aucune affaire signée avec montant sur les ${RATE_WINDOW_DAYS} derniers jours : montant moyen inconnu` }
  // Estimate: gap / (average signed deal × quote → signed rate).
  out.quotes_needed = Math.ceil(out.gap_ht / (out.avg_signed_ht * quotesSigned.length / quotes.length))
  out.why = null
  return out
}

// Targets of a year with the real signed amount of each month (KPI tab table).
function yearView(deals, targets, year) {
  const live = deals.filter(d => !d.merged_into)
  const out = []
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`
    const t = (targets || []).find(x => monthKey(x.month) === month)
    const s = signedIn(live, month)
    out.push({ month, target_ht: t ? Number(t.target_ht) : null, signed_ht: s.amount, signed_count: s.count })
  }
  return out
}

module.exports = { targetProgress, yearView, DEFAULT_TARGETS, RATE_WINDOW_DAYS }
