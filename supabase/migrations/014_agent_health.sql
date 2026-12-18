-- Run this once in the Supabase SQL editor (Project → SQL Editor → New query),
-- AFTER Nordine has reviewed it.
-- 1. « État des agents » panel + one failure alert per agent per day.
--    Written by lib/claude.js after every Claude call (service key only).
-- 2. Hugo's expired relances (scheduled more than 10 days ago: never sent,
--    marked here, nothing deleted).
-- Additive: one new table and two new nullable columns, nothing else touched.
-- Until it runs, the agents keep working; the panel stays empty, the daily
-- alert is skipped and expired relances are still never sent (just not marked).

create table if not exists agent_health (
  agent_slug          text primary key,           -- victoria, marco, chloe, hugo, alice, console, devis, toitures
  model               text,                       -- model that served the last call
  last_success_at     timestamptz,
  last_error_at       timestamptz,
  last_error          text,
  last_input_tokens   integer,
  last_output_tokens  integer,
  last_duration_ms    integer,
  last_alert_on       date,                       -- Paris day of the last alert email (max 1/day)
  updated_at          timestamptz not null default now()
);

-- Only the server (service key) reads and writes it; anon/public keys see nothing.
alter table agent_health enable row level security;

-- Hugo: relance never sent because it was more than 10 days overdue.
alter table prospects add column if not exists followup_expired_at   timestamptz;
alter table prospects add column if not exists followup_expired_step integer;   -- 1 = relance n°1, 2 = relance n°2
