// Margaux — KPI per period and per channel, computed from real rows only.
// A metric that cannot be computed is null (shown « — ») with a reason; no
// projection, no extrapolation. Periods are Paris calendar days.
const { CHANNELS, QUOTE_STAGES, CHANNEL_AGENTS, parisDay } = require('./constants')

// Public Claude prices, $ per token: input, output, cache read. Converted at
// MARGAUX_USD_EUR. Sonnet 5.5 is the model of every agent (lib/claude.js);
// Haiku 5.5 is used by Oscar for light tasks. Unknown model = Sonnet price.
const CLAUDE_PRICE = { input: 2 / 1e6, output: 10 / 1e6, cacheRead: 0.1 / 1e6 }
const HAIKU_PRICE = { input: 0.1 / 1e6, output: 0.5 / 1e6, cacheRead: 0.01 / 1e6 }
const priceFor = (model) => /haiku-5-5/.test(model || '') ? HAIKU_PRICE : CLAUDE_PRICE
const usdEur = () => Number(process.env.MARGAUX_USD_EUR) || 0.92

const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

// { start, end } inclusive Paris days. kind = week (Monday → Sunday) | month.
function periodBounds(kind, offset = 0, now = new Date()) {
  const today = parisDay(now)
  if (kind === 'month') {
    const [y, m] = today.split('-').map(Number)
    const first = new Date(Date.UTC(y, m - 1 + offset, 1))
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0))
    return { kind, start: first.toISOString().slice(0, 10), end: last.toISOString().slice(0, 10) }
  }
  const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7 // 0 = lundi
  const start = addDays(today, -dow + 7 * offset)
  return { kind, start, end: addDays(start, 6) }
}

const inPeriod = (ts, p) => { if (!ts) return false; const d = parisDay(ts); return d >= p.start && d <= p.end }
const mean = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null
const round = (n, k = 1) => n == null ? null : Math.round(n * 10 ** k) / 10 ** k
const pct = (num, den) => den ? round(100 * num / den, 1) : null

function claudeCostEur(usageRows, agents, p) {
  const rows = usageRows.filter(u => agents.includes(u.agent_slug) && u.day >= p.start && u.day <= p.end)
  const usd = rows.reduce((s, u) => { const p = priceFor(u.model); return s + Number(u.input_tokens) * p.input + Number(u.output_tokens) * p.output + Number(u.cache_read_tokens || 0) * p.cacheRead }, 0)
  return usd * usdEur()
}

// Cost of a channel over a period, or null with the reason it is unknown.
function channelCost(channel, p, { usage = [], usageSince = null, costs = [] }) {
  const parts = []
  let known = false
  const agents = CHANNEL_AGENTS[channel]
  if (agents) {
    if (usageSince && usageSince <= p.start) { parts.push(claudeCostEur(usage, agents, p)); known = true } else return { value: null, why: usageSince ? `suivi des coûts Claude commencé le ${usageSince}, après le début de la période` : 'suivi des coûts Claude pas encore actif (migration 019)' }
  }
  const manual = costs.filter(c => c.channel === channel)
  if (p.kind === 'month') {
    const m = manual.find(c => String(c.month).slice(0, 7) === p.start.slice(0, 7))
    if (m) { parts.push(Number(m.amount_eur)); known = true }
  } else if (manual.length && !agents) {
    return { value: null, why: 'coûts saisis par mois : voir la vue mensuelle' }
  }
  if (!known) return { value: null, why: 'aucun coût saisi pour ce canal' }
  return { value: round(parts.reduce((a, b) => a + b, 0), 2), why: agents && p.kind === 'week' && manual.length ? 'coût Claude seulement (coûts saisis par mois)' : null }
}

function metrics(deals, p, ctx, channel) {
  const leads = deals.filter(d => inPeriod(d.lead_at, p))
  const leadsQuoted = leads.filter(d => d.quote_sent_at)
  const quotes = deals.filter(d => inPeriod(d.quote_sent_at, p))
  const quotesSigned = quotes.filter(d => d.stage === 'Signé' && d.signed_at)
  const signed = deals.filter(d => d.stage === 'Signé' && inPeriod(d.signed_at, p))
  const signedWithAmount = signed.filter(d => d.amount_ht != null)
  const signedAmount = signedWithAmount.reduce((s, d) => s + Number(d.amount_ht), 0)
  const replyHours = leads.filter(d => d.first_reply_at).map(d => (new Date(d.first_reply_at) - new Date(d.lead_at)) / 3600000).filter(h => h >= 0)
  const signDays = signed.filter(d => d.quote_sent_at).map(d => (new Date(d.signed_at) - new Date(d.quote_sent_at)) / 86400000).filter(x => x >= 0)
  const cost = channel ? channelCost(channel, p, ctx) : null
  // Taux de réponse des emails (Paul, Rose) : premiers emails réellement
  // envoyés dans la période et réponses reçues dans la période.
  const out = channel ? ctx.outreach?.[channel] : (ctx.outreach ? { sent: Object.values(ctx.outreach).flatMap(o => o.sent || []), replies: Object.values(ctx.outreach).flatMap(o => o.replies || []) } : null)
  const sentN = out ? (out.sent || []).filter(t => inPeriod(t, p)).length : null
  const repliesN = out ? (out.replies || []).filter(t => inPeriod(t, p)).length : null
  return {
    emails_sent: sentN,
    replies: repliesN,
    reply_rate_pct: sentN ? pct(repliesN, sentN) : null,
    leads: leads.length,
    lead_to_quote_pct: pct(leadsQuoted.length, leads.length),
    quotes_sent: quotes.length,
    quote_to_signed_pct: pct(quotesSigned.length, quotes.length),
    signed: signed.length,
    signed_amount_ht: signed.length ? round(signedAmount, 2) : 0,
    signed_without_amount: signed.length - signedWithAmount.length,
    avg_deal_ht: signedWithAmount.length ? round(signedAmount / signedWithAmount.length, 2) : null,
    avg_first_reply_hours: round(mean(replyHours), 1),
    first_reply_measured: replyHours.length,
    avg_quote_to_sign_days: round(mean(signDays), 1),
    cost_eur: cost ? cost.value : null,
    cost_note: cost ? cost.why : null,
    cost_per_lead_eur: cost && cost.value != null && leads.length ? round(cost.value / leads.length, 2) : null,
    cost_per_signed_eur: cost && cost.value != null && signed.length ? round(cost.value / signed.length, 2) : null
  }
}

// Current open pipeline (snapshot, no history: no trend for it).
function pipelineValue(deals) {
  const open = deals.filter(d => QUOTE_STAGES.includes(d.stage))
  const withAmount = open.filter(d => d.amount_ht != null)
  return { open_quotes: open.length, value_ht: round(withAmount.reduce((s, d) => s + Number(d.amount_ht), 0), 2), without_amount: open.length - withAmount.length }
}

/**
 * @param {object[]} deals  all deals (merged duplicates already removed)
 * @param {object}   ctx    { usage: claude_usage rows, usageSince: first tracked day, costs: channel_costs rows }
 */
function computeKpis(deals, { kind = 'week', offset = 0, now = new Date(), ...ctx } = {}) {
  const live = deals.filter(d => !d.merged_into)
  const cur = periodBounds(kind, offset, now)
  const prev = periodBounds(kind, offset - 1, now)
  const channels = Object.keys(CHANNELS).filter(c => live.some(d => d.channel === c) || (ctx.costs || []).some(x => x.channel === c) || CHANNEL_AGENTS[c])
  const byChannel = channels.map(c => {
    const ds = live.filter(d => d.channel === c)
    return { channel: c, label: CHANNELS[c], current: metrics(ds, cur, ctx, c), previous: metrics(ds, prev, ctx, c), pipeline: pipelineValue(ds) }
  })
  const totalCost = (p) => {
    const vals = byChannel.map(b => (p === cur ? b.current : b.previous).cost_eur).filter(v => v != null)
    return vals.length ? round(vals.reduce((a, b) => a + b, 0), 2) : null
  }
  const total = { current: metrics(live, cur, ctx, null), previous: metrics(live, prev, ctx, null), pipeline: pipelineValue(live) }
  for (const [k, p] of [['current', cur], ['previous', prev]]) {
    total[k].cost_eur = totalCost(p)
    total[k].cost_note = total[k].cost_eur != null ? 'somme des canaux dont le coût est connu' : 'aucun coût connu'
    total[k].cost_per_lead_eur = total[k].cost_eur != null && total[k].leads ? round(total[k].cost_eur / total[k].leads, 2) : null
    total[k].cost_per_signed_eur = total[k].cost_eur != null && total[k].signed ? round(total[k].cost_eur / total[k].signed, 2) : null
  }
  return { period: cur, previousPeriod: prev, total, byChannel, usdEur: usdEur(), usageSince: ctx.usageSince || null }
}

module.exports = { computeKpis, periodBounds, pipelineValue, metrics, channelCost, CLAUDE_PRICE, addDays }
