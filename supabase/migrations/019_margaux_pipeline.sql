-- Run this once in the Supabase SQL editor (Project → SQL Editor → New query),
-- AFTER Nordine has reviewed it. Additive: new tables, one function, one agent
-- row. No existing table or row is modified.
-- Margaux — pipeline commercial unifié, KPI, routine quotidienne, analyse hebdo.
-- Read and written only by the server with the service key: Row Level
-- Security is on with no policy, so the public (anon) key sees nothing.
-- Margaux ne contacte jamais un client ou un prospect : ses brouillons restent
-- dans l'admin, son seul email part vers NOTIFICATION_EMAIL.

-- ── 1. Opportunités (une ligne par affaire, toutes sources confondues) ─────────
create table if not exists deals (
  id                uuid primary key default gen_random_uuid(),
  -- Origine : la synchronisation crée au plus une affaire par ligne source.
  source            text not null check (source in ('lead','custom_quote','email_reply','tender','manual')),
  source_id         text,                                -- id de la ligne d'origine (null pour une saisie manuelle)
  channel           text not null check (channel in (
                      'site_formulaire','devis_instantane','victoria','devis_admin','chloe_hugo','alice',
                      'telephone','google_business','bouche_a_oreille','autre')),
  company_type      text check (company_type is null or company_type in ('mairie','syndic','bailleur','entreprise','particulier','partenaire')),
  title             text not null,                       -- ex. « Mairie de X — toiture école »
  contact_name      text,
  contact_email     text,
  contact_phone     text,
  service           text,                                -- toiture, facade, bardage, solaire, vitrage, inspection, cartographie, autre
  city              text,
  department        text,
  amount_ht         numeric(12,2),                       -- montant estimé HT (null = inconnu, affiché « — »)
  stage             text not null default 'Nouveau'
                    check (stage in ('Nouveau','Qualifié','Devis envoyé','Relancé','Négociation','Signé','Perdu')),
  lost_reason       text check (lost_reason is null or lost_reason in ('prix','délai','pas de budget','concurrent','pas de réponse','autre')),
  lost_detail       text,
  -- Dates clés (renseignées automatiquement au changement d'étape, modifiables)
  lead_at           timestamptz not null default now(),  -- arrivée de la demande
  first_reply_at    timestamptz,                         -- première réponse de Nordine
  qualified_at      timestamptz,
  quote_sent_at     timestamptz,
  followed_up_at    timestamptz,
  negotiation_at    timestamptz,
  signed_at         timestamptz,
  lost_at           timestamptz,
  stage_changed_at  timestamptz not null default now(),
  next_action       text,
  next_action_due   date,
  notes             text,
  quote_id          uuid,                                -- devis de l'onglet Devis (custom_quotes), simple lien
  tender_id         uuid,                                -- appel d'offres d'Alice (tenders), simple lien
  merged_into       uuid,                                -- doublon fusionné dans une autre affaire : masqué et hors KPI
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint deals_lost_reason_required check (stage <> 'Perdu' or lost_reason is not null),
  constraint deals_source_unique unique (source, source_id)
);
create index if not exists idx_deals_stage on deals(stage, updated_at desc);
create index if not exists idx_deals_channel on deals(channel, lead_at desc);
create index if not exists idx_deals_lead_at on deals(lead_at desc);

-- ── 2. Historique des changements d'étape ───────────────────────────────────────
create table if not exists deal_events (
  id          uuid primary key default gen_random_uuid(),
  deal_id     uuid not null references deals(id) on delete cascade,
  from_stage  text,
  to_stage    text not null,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists idx_deal_events_deal on deal_events(deal_id, created_at);

-- ── 3. Actions préparées par Margaux (rien n'est envoyé) ────────────────────────
create table if not exists margaux_actions (
  id            uuid primary key default gen_random_uuid(),
  deal_id       uuid not null references deals(id) on delete cascade,
  kind          text not null check (kind in ('lead_sans_reponse_24h','devis_sans_relance_5j','devis_sans_reponse_15j','action_en_retard')),
  reason        text not null,                           -- une ligne lisible (« Demande reçue il y a 3 jours, sans réponse »)
  draft_kind    text check (draft_kind is null or draft_kind in ('email','appel')),
  draft_subject text,
  draft_text    text,                                    -- brouillon d'email ou script d'appel, en français
  draft_check   text,                                    -- remarque du contrôle (chiffre non retrouvé…) ou null
  draft_model   text,
  status        text not null default 'à faire' check (status in ('à faire','fait','ignoré')),
  done_at       timestamptz,
  emailed_on    date,                                    -- jour (Paris) où l'action figurait dans l'email du matin
  created_at    timestamptz not null default now()
);
-- Une seule action ouverte par affaire et par motif.
create unique index if not exists uniq_margaux_actions_open on margaux_actions(deal_id, kind) where status = 'à faire';
create index if not exists idx_margaux_actions_status on margaux_actions(status, created_at desc);

-- ── 4. Analyses hebdomadaires ───────────────────────────────────────────────────
create table if not exists margaux_reports (
  id            uuid primary key default gen_random_uuid(),
  period_start  date not null,
  period_end    date not null,
  kpis          jsonb not null,                          -- chiffres exacts sur lesquels l'analyse s'appuie
  report        text not null,                           -- analyse en français
  report_check  text,                                    -- chiffres de l'analyse non retrouvés dans les KPI (null = tout est retrouvé)
  dry_run       boolean not null default false,
  model         text,
  input_tokens  integer,
  output_tokens integer,
  created_at    timestamptz not null default now()
);
create index if not exists idx_margaux_reports_created on margaux_reports(created_at desc);

-- ── 5. Coûts saisis à la main par canal (publicité, annuaires…) ─────────────────
create table if not exists channel_costs (
  id          uuid primary key default gen_random_uuid(),
  channel     text not null,
  month       date not null,                             -- premier jour du mois
  amount_eur  numeric(12,2) not null check (amount_eur >= 0),
  note        text,
  created_at  timestamptz not null default now(),
  constraint channel_costs_unique unique (channel, month)
);

-- ── 6. Consommation Claude par jour et par agent ────────────────────────────────
-- agent_health ne garde que le dernier appel : ce cumul sert au « coût par
-- lead ». Il commence le jour où cette migration est exécutée (avant : « — »).
create table if not exists claude_usage (
  day            date not null,
  agent_slug     text not null,
  model          text not null,
  calls          integer not null default 0,
  input_tokens   bigint not null default 0,
  output_tokens  bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  primary key (day, agent_slug, model)
);
create or replace function claude_usage_add(p_day date, p_agent text, p_model text, p_in bigint, p_out bigint, p_cache bigint)
returns void language sql security definer set search_path = public as $$
  insert into claude_usage (day, agent_slug, model, calls, input_tokens, output_tokens, cache_read_tokens)
  values (p_day, p_agent, p_model, 1, p_in, p_out, p_cache)
  on conflict (day, agent_slug, model) do update set
    calls = claude_usage.calls + 1,
    input_tokens = claude_usage.input_tokens + excluded.input_tokens,
    output_tokens = claude_usage.output_tokens + excluded.output_tokens,
    cache_read_tokens = claude_usage.cache_read_tokens + excluded.cache_read_tokens;
$$;
revoke all on function claude_usage_add(date, text, text, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function claude_usage_add(date, text, text, bigint, bigint, bigint) to service_role;

-- ── 6 bis. Objectifs mensuels de chiffre d'affaires signé (HT) ─────────────────
-- Décision de Nordine du 24/12/2026, modifiables dans l'onglet KPI.
-- Janvier–mars 2027 : 10 000 €/mois ; avril–septembre : 30 000 € ;
-- octobre–décembre : 50 000 €.
create table if not exists revenue_targets (
  month       date primary key check (extract(day from month) = 1),   -- 1er du mois
  target_ht   numeric(12,2) not null check (target_ht >= 0),
  updated_at  timestamptz not null default now()
);
insert into revenue_targets (month, target_ht) values
  ('2027-01-01', 10000), ('2027-02-01', 10000), ('2027-03-01', 10000),
  ('2027-04-01', 30000), ('2027-05-01', 30000), ('2027-06-01', 30000),
  ('2027-07-01', 30000), ('2027-08-01', 30000), ('2027-09-01', 30000),
  ('2027-10-01', 50000), ('2027-11-01', 50000), ('2027-12-01', 50000)
on conflict (month) do nothing;

alter table deals enable row level security;
alter table deal_events enable row level security;
alter table margaux_actions enable row level security;
alter table margaux_reports enable row level security;
alter table channel_costs enable row level security;
alter table claude_usage enable row level security;
alter table revenue_targets enable row level security;

-- ── 7. Margaux dans la liste des agents (pause / reprise depuis le tableau de bord)
insert into agents (slug, name, role, config) values
  ('margaux', 'Margaux', 'Pipeline commercial et KPI', '{"max_drafts_per_day": 15}'::jsonb)
on conflict (slug) do nothing;
