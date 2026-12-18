// Hugo's relance rules shared by the sender (api/agents/tasks.js) and the
// « État des agents » panel (api/admin/dashboard.js), so both count the same way.

// Relances per day when agents.config.daily_limit isn't set for Hugo
// (Nordine's decision, 18/12/2026: 30, still configurable).
const HUGO_DEFAULT_DAILY_LIMIT = 30

// A relance whose scheduled date (last email + followup_delay_days) is more
// than this many days in the past is never sent: it is marked expired instead
// (prospects.followup_expired_at, migration 014) — nothing is deleted.
const FOLLOWUP_EXPIRY_DAYS = 10

const DAY_MS = 24 * 60 * 60 * 1000

// 'not_due' | 'due' | 'expired' for a prospect whose last sent email went out at lastSentMs.
function followupState(lastSentMs, delayDays, nowMs = Date.now()) {
  const scheduled = lastSentMs + delayDays * DAY_MS
  if (scheduled > nowMs) return 'not_due'
  if (scheduled < nowMs - FOLLOWUP_EXPIRY_DAYS * DAY_MS) return 'expired'
  return 'due'
}

module.exports = { HUGO_DEFAULT_DAILY_LIMIT, FOLLOWUP_EXPIRY_DAYS, followupState }
