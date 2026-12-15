-- Run this once in the Supabase SQL editor (Project → SQL Editor → New query).
-- « État des agents » panel + one failure alert per agent per day.
-- Written by lib/claude.js after every Claude call (service key only).
-- Additive: no existing table is touched. Until it runs, the agents keep
-- working; only the panel stays empty and the daily alert is skipped.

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
