// Single entry point for every Claude API call of the site (Victoria, Marco,
// Chloé, Hugo, the dashboard consoles, the AI quote, the Toitures tab).
//
// - One model ID for everybody: CLAUDE_MODEL (env) or claude-sonnet-5-5. A
//   retired ID set by mistake in the environment is ignored, loudly, instead
//   of taking every agent down (claude-sonnet-4-5 was retired on 2026-11-30
//   and its requests failed with a 404 while nobody was warned).
// - Timeout, limited retries (the SDK retries 408/409/429/5xx/529 and
//   connection errors, honouring retry-after), one structured log line per
//   call (agent, model, tokens, duration, stop reason, error).
// - stop_reason "refusal" and "max_tokens" raise typed errors: nothing
//   half-written can be sent or published by mistake.
// - Text is read by block type, never as content[0].
// - Last success / last error per agent are kept in Supabase (agent_health,
//   migration 014) for the « État des agents » panel, and the agents that work
//   alone (Marco, Chloé, Hugo, Alice) email Nordine at most once per day each
//   when they fail.
const Anthropic = require('@anthropic-ai/sdk')

const DEFAULT_MODEL = 'claude-sonnet-5-5'

// Retired or about to be: never sent, whatever the environment says.
const RETIRED_MODEL = /^claude-(2|instant|3|3-5|3-7|sonnet-4-5|sonnet-4-2|sonnet-4$|opus-4-1|opus-4-2|opus-4$)/

function resolveModel() {
  const fromEnv = String(process.env.CLAUDE_MODEL || '').trim()
  if (!fromEnv) return DEFAULT_MODEL
  if (RETIRED_MODEL.test(fromEnv)) {
    console.error(JSON.stringify({ evt: 'claude_config', level: 'error', msg: `CLAUDE_MODEL=${fromEnv} est un modèle retiré : ignoré, ${DEFAULT_MODEL} utilisé à la place` }))
    return DEFAULT_MODEL
  }
  return fromEnv
}

const MODEL = resolveModel()

// Effort per agent (Nordine's brief): fast chat, writing, long articles.
const EFFORT = {
  victoria: 'low',
  chloe: 'medium',
  hugo: 'medium',
  marco: 'high',
  alice: 'medium',
  margaux: 'medium',
  sacha: 'low',
  console: 'medium',
  devis: 'medium',
  toitures: 'medium',
  max: 'low',
  paul: 'low',
  rose: 'low'
}

// Agents that run alone (cron): a failure must reach Nordine's inbox.
const ALERTED_AGENTS = new Set(['marco', 'chloe', 'hugo', 'alice', 'margaux', 'paul', 'rose', 'sacha'])
const AGENT_LABELS = { victoria: 'Victoria', marco: 'Marco', chloe: 'Chloé', hugo: 'Hugo', alice: 'Alice', margaux: 'Margaux', console: 'Console admin', devis: 'Devis IA', toitures: 'Toitures', oscar: 'Oscar', sacha: 'Sacha', max: 'Max', paul: 'Paul', rose: 'Rose' }

// Server-side refusal fallback (routes "cyber" / "frontier_llm" declines to
// claude-sonnet-5). OFF unless CLAUDE_FALLBACKS=on is set (Nordine's decision,
// 18/12/2026). Switched off for the instance's life if the account rejects the beta.
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'
let useFallbacks = /^(on|1|true)$/i.test(process.env.CLAUDE_FALLBACKS || '')

class ClaudeCallError extends Error {
  constructor(message, { kind, agent, model, stopReason, status, cause } = {}) {
    super(message)
    this.name = 'ClaudeCallError'
    this.kind = kind // 'refusal' | 'max_tokens' | 'empty' | 'api' | 'timeout' | 'config'
    this.agent = agent
    this.model = model
    this.stopReason = stopReason
    this.status = status
    if (cause) this.cause = cause
  }
}

let client = null
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new ClaudeCallError('ANTHROPIC_API_KEY absente de l\'environnement', { kind: 'config' })
  }
  // Retries: 2 (SDK default) on 408/409/429/5xx/529 and network errors only.
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 })
  return client
}

// Concatenated text of the response, read by block type (a response can begin
// with thinking blocks, and fallback blocks can sit between text blocks).
function textOf(message) {
  return (message?.content || []).filter(b => b && b.type === 'text').map(b => b.text || '').join('')
}

function usageOf(message) {
  const u = message?.usage || {}
  return {
    input_tokens: u.input_tokens || 0,
    output_tokens: u.output_tokens || 0,
    cache_read_input_tokens: u.cache_read_input_tokens || 0,
    cache_creation_input_tokens: u.cache_creation_input_tokens || 0
  }
}

// Supabase is optional here (tests, scripts): no client, no health row.
async function recordHealth(supabase, agent, fields) {
  if (!supabase) return
  try {
    const { error } = await supabase.from('agent_health').upsert({ agent_slug: agent, updated_at: new Date().toISOString(), ...fields }, { onConflict: 'agent_slug' })
    if (error && !/agent_health/.test(error.message)) console.error('agent_health write failed:', error.message)
  } catch (e) {
    console.error('agent_health write failed:', e.message)
  }
}

// Daily cumulative usage per agent (claude_usage, migration 019) for the cost
// KPIs: agent_health only keeps the last call. Silent until the migration runs.
let usageTableMissing = false
async function recordUsage(supabase, agent, model, usage) {
  if (!supabase || usageTableMissing || !usage) return
  try {
    const day = new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' })
    const { error } = await supabase.rpc('claude_usage_add', { p_day: day, p_agent: agent, p_model: model, p_in: usage.input_tokens || 0, p_out: usage.output_tokens || 0, p_cache: usage.cache_read_input_tokens || 0 })
    if (error && /claude_usage|function|schema cache/i.test(error.message)) usageTableMissing = true
    else if (error) console.error('claude_usage write failed:', error.message)
  } catch (e) {
    console.error('claude_usage write failed:', e.message)
  }
}

// At most one alert per agent per Paris day: the row is claimed with a
// conditional update, so two failing runs on the same day send one email.
async function alertOnce(supabase, agent, err) {
  if (!supabase || !ALERTED_AGENTS.has(agent)) return
  if (process.env.CLAUDE_ALERTS === 'off') return
  const today = new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }) // AAAA-MM-JJ
  try {
    const { data, error } = await supabase.from('agent_health')
      .update({ last_alert_on: today })
      .eq('agent_slug', agent)
      .or(`last_alert_on.is.null,last_alert_on.neq.${today}`)
      .select('agent_slug')
    if (error || !data || !data.length) return
    // Max (Telegram) prévient aussi Nordine, une fois par jour et par agent.
    try { await require('./max/notify').agentError(supabase, agent, err) } catch (e) { /* facultatif */ }
    if (!process.env.RESEND_API_KEY || !process.env.NOTIFICATION_EMAIL) return
    const { Resend } = require('resend')
    const resend = new Resend(process.env.RESEND_API_KEY)
    const label = AGENT_LABELS[agent] || agent
    const esc = (s) => String(s || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
    await resend.emails.send({
      from: 'Exadrone Enterprise <contact@exadrone-enterprise.com>',
      to: process.env.NOTIFICATION_EMAIL,
      subject: `⚠️ ${label} en échec — rien n'a été envoyé ni publié`,
      html: `<p>${esc(label)} n'a pas pu appeler l'IA (${esc(err.model || MODEL)}).</p>
<p><strong>Erreur :</strong> ${esc(err.message)}${err.kind ? ` <em>(${esc(err.kind)})</em>` : ''}</p>
<p>Par sécurité, rien n'a été envoyé ni publié. Les éléments concernés restent en file d'attente.</p>
<p>Détail dans la console admin, panneau « État des agents ». Cette alerte n'est envoyée qu'une fois par jour et par agent.</p>`
    })
  } catch (e) {
    console.error('Agent alert failed:', e.message)
  }
}

/**
 * Calls Claude with the shared model, effort and safety checks.
 *
 * @param {object}   opts
 * @param {string}   opts.agent        victoria | marco | chloe | hugo | alice | margaux | console | devis | toitures
 * @param {object}   opts.params       Messages API body without `model` (system, messages, max_tokens, tools, output_config…)
 * @param {object}   [opts.supabase]   for agent_health and the daily alert
 * @param {boolean}  [opts.stream]     stream the response (long outputs, live chat)
 * @param {function} [opts.onText]     streamed text deltas (requires stream)
 * @param {number}   [opts.timeoutMs]  per attempt; default 60 s, 240 s when streaming
 * @param {boolean}  [opts.allowToolUse] a tool_use stop is a normal end (agent loops)
 * @param {boolean}  [opts.allowPause]   a pause_turn stop is a normal end (server tools)
 * @param {string}   [opts.model]        another current model for this call only
 *                                       (Oscar: claude-haiku-5-5 for light tasks)
 * @returns {Promise<{message, text, model, usage, durationMs}>}
 */
async function callClaude({ agent, params, supabase = null, stream = false, onText = null, timeoutMs, allowToolUse = false, allowPause = false, model: modelOverride = null }) {
  const started = Date.now()
  const model = modelOverride && !RETIRED_MODEL.test(modelOverride) ? modelOverride : MODEL
  const effort = params.output_config?.effort || EFFORT[agent] || 'medium'
  const body = { ...params, model, output_config: { ...(params.output_config || {}), effort } }

  // Sonnet 5.5 rejects sampling parameters and forced tool use, and an
  // assistant prefill: fail here with a clear message rather than a 400.
  for (const key of ['temperature', 'top_p', 'top_k']) delete body[key]
  if (body.thinking && body.thinking.type === 'disabled') delete body.thinking
  if (body.tool_choice && ['any', 'tool'].includes(body.tool_choice.type)) body.tool_choice = { type: 'auto' }
  const last = body.messages?.[body.messages.length - 1]
  if (!last || (last.role !== 'user' && !allowPause)) {
    throw new ClaudeCallError('La conversation doit se terminer par un message utilisateur', { kind: 'config', agent, model })
  }

  const timeout = timeoutMs || (stream ? 240000 : 60000)
  let message
  let usedFallbacks = useFallbacks && !/haiku/.test(model) // no server-side fallback for Haiku
  try {
    const anthropic = getClient()
    const run = async (withFallbacks) => {
      const req = withFallbacks ? { ...body, fallbacks: 'default' } : body
      const options = { timeout, ...(withFallbacks ? { headers: { 'anthropic-beta': FALLBACK_BETA } } : {}) }
      if (!stream) return anthropic.messages.create(req, options)
      const s = anthropic.messages.stream(req, options)
      if (onText) s.on('text', (delta) => { try { onText(delta) } catch (e) { /* client gone */ } })
      return s.finalMessage()
    }
    try {
      message = await run(usedFallbacks)
    } catch (e) {
      // Only the fallback beta being refused is retried without it.
      if (usedFallbacks && e instanceof Anthropic.BadRequestError && /fallback/i.test(e.message || '')) {
        console.error('Server-side fallback refused, disabled:', e.message)
        useFallbacks = false
        usedFallbacks = false
        message = await run(false)
      } else throw e
    }
  } catch (e) {
    const err = e instanceof ClaudeCallError ? e : new ClaudeCallError(
      e instanceof Anthropic.APIConnectionTimeoutError ? `Délai dépassé (${Math.round(timeout / 1000)} s)` : (e.message || 'Erreur API Claude'),
      { kind: e instanceof Anthropic.APIConnectionTimeoutError ? 'timeout' : 'api', agent, model, status: e.status, cause: e }
    )
    err.agent = agent
    err.model = model
    await fail(supabase, agent, model, started, err)
    throw err
  }

  const durationMs = Date.now() - started
  const usage = usageOf(message)
  const text = textOf(message)
  const stopReason = message.stop_reason
  const servedBy = message.model || model

  let err = null
  if (stopReason === 'refusal') {
    const cat = message.stop_details?.category
    err = new ClaudeCallError(`Refus du modèle${cat ? ` (catégorie ${cat})` : ''}`, { kind: 'refusal', agent, model: servedBy, stopReason })
  } else if (stopReason === 'max_tokens') {
    err = new ClaudeCallError(`Réponse tronquée : max_tokens (${body.max_tokens}) atteint`, { kind: 'max_tokens', agent, model: servedBy, stopReason })
  } else if (stopReason === 'tool_use' && !allowToolUse) {
    err = new ClaudeCallError('Appel d\'outil inattendu', { kind: 'empty', agent, model: servedBy, stopReason })
  } else if (stopReason === 'pause_turn' && !allowPause) {
    err = new ClaudeCallError('Réponse interrompue (pause_turn)', { kind: 'empty', agent, model: servedBy, stopReason })
  } else if (!text.trim() && !['tool_use', 'pause_turn'].includes(stopReason)) {
    err = new ClaudeCallError('Réponse vide', { kind: 'empty', agent, model: servedBy, stopReason })
  }

  console.log(JSON.stringify({ evt: 'claude_call', agent, model: servedBy, effort, ok: !err, stop_reason: stopReason, ...usage, duration_ms: durationMs, fallback: usedFallbacks, ...(err ? { error: err.message } : {}) }))

  if (err) {
    await recordUsage(supabase, agent, servedBy, usage) // billed even when unusable
    await fail(supabase, agent, servedBy, started, err, { log: false, usage })
    throw err
  }

  await recordUsage(supabase, agent, servedBy, usage)
  await recordHealth(supabase, agent, {
    model: servedBy,
    last_success_at: new Date().toISOString(),
    last_input_tokens: usage.input_tokens,
    last_output_tokens: usage.output_tokens,
    last_duration_ms: durationMs
  })
  return { message, text, model: servedBy, usage, durationMs }
}

async function fail(supabase, agent, model, started, err, { log = true, usage = null } = {}) {
  if (log) console.error(JSON.stringify({ evt: 'claude_call', agent, model, ok: false, kind: err.kind, status: err.status || null, duration_ms: Date.now() - started, error: err.message }))
  await recordHealth(supabase, agent, {
    model,
    last_error_at: new Date().toISOString(),
    last_error: `${err.kind ? `[${err.kind}] ` : ''}${String(err.message).slice(0, 500)}`,
    ...(usage ? { last_input_tokens: usage.input_tokens, last_output_tokens: usage.output_tokens } : {})
  })
}

module.exports = { MODEL, DEFAULT_MODEL, EFFORT, RETIRED_MODEL, ClaudeCallError, callClaude, textOf, alertOnce, recordHealth, recordUsage, resolveModel }
