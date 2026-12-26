-- Run this once in the Supabase SQL editor (Project → SQL Editor → New query),
-- AFTER Nordine has reviewed it, and AFTER 019 (Margaux). Additive: new
-- tables, one agent row, and the « sacha » source/channel added to the deals
-- of Margaux's pipeline. Nothing else touched.
-- Sacha — prospection B2B des syndics de copropriété, gestionnaires et
-- bailleurs (gré à gré). Données publiques uniquement (registre RNIC, SIRENE,
-- site de la société) ; chaque fait garde son URL source et sa date. Jamais de
-- particulier, jamais d'adresse devinée. Les désinscriptions vont dans la
-- table « unsubscribes » existante (permanente, commune à tous les agents).
-- Read and written only by the server with the service key: Row Level
-- Security is on with no policy, so the public (anon) key sees nothing.

-- ── 1. Cibles ─────────────────────────────────────────────────────────────────
create table if not exists sacha_targets (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null default 'syndic' check (kind in ('syndic','gestionnaire','bailleur')),
  siren            text not null,
  siret            text,
  name             text not null,                     -- raison sociale (personne morale uniquement)
  office_commune   text,                              -- commune du cabinet (RNIC / SIRENE)
  office_address   text,
  office_postcode  text,
  department       text,
  zone             text check (zone is null or zone in ('idf','po','occitanie')),
  lat              double precision,
  lng              double precision,
  nearest_base     text,
  distance_km      integer,
  copros           integer,                           -- copropriétés avec mandat en cours (RNIC), dans la zone
  lots             integer,
  by_department    jsonb not null default '{}'::jsonb,
  network          text,                              -- grand réseau national reconnu (sinon null = indépendant)
  categorie        text,                              -- PME, ETI, GE (SIRENE)
  facts            jsonb not null default '[]'::jsonb, -- [{fact, source, source_url, seen_at}]
  score            integer,
  score_detail     jsonb,
  website          text,
  email            text,                              -- adresse générique publiée sur leur site, jamais devinée
  email_source_url text,
  email_seen_at    timestamptz,
  email_status     text check (email_status is null or email_status in ('vérifié','à vérifier','non trouvé')),
  email_why        text,
  contact_checked_at timestamptz,
  phone            text,                              -- standard publié sur leur site (fixe seulement, jamais un mobile)
  phone_source_url text,
  phone_seen_at    timestamptz,
  phone_why        text,
  call_pushed_at   timestamptz,                       -- envoyé dans le pipeline de Margaux avec l'action « Appeler »
  status           text not null default 'nouveau' check (status in (
                     'nouveau','à contacter','sans email','brouillon','envoyé','relancé','terminé',
                     'répondu','désinscrit','rebond','plainte','exclu')),
  excluded_reason  text,
  first_sent_at    timestamptz,
  followup_sent_at timestamptz,
  replied_at       timestamptz,
  deal_id          uuid,                              -- affaire créée dans le pipeline de Margaux
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint sacha_targets_siren_unique unique (siren)
);
create unique index if not exists idx_sacha_targets_email on sacha_targets(lower(email)) where email is not null;
create index if not exists idx_sacha_targets_status on sacha_targets(status, score desc);

-- ── 2. Emails (premier envoi et relance unique) ────────────────────────────────
create table if not exists sacha_emails (
  id             uuid primary key default gen_random_uuid(),
  target_id      uuid not null references sacha_targets(id) on delete cascade,
  step           smallint not null check (step in (1, 2)),   -- 1 = premier email, 2 = relance
  to_email       text not null,
  subject        text not null,
  body_text      text not null,
  draft_check    text,                                -- problème détecté (jamais envoyé automatiquement)
  edited         boolean not null default false,
  status         text not null default 'à valider' check (status in (
                   'à valider','approuvé','programmé','envoyé','rejeté','annulé','rebond','plainte','échec')),
  auto           boolean not null default false,      -- approuvé par le mode automatique
  scheduled_for  timestamptz,
  resend_id      text,
  redirected     boolean,                             -- envoyé en mode test vers Nordine
  sent_at        timestamptz,
  last_event     text,
  error          text,
  model          text,
  approved_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- Un seul premier email et une seule relance réels par cible (les envois du mode test, redirigés vers Nordine, ne comptent pas).
create unique index if not exists idx_sacha_emails_step on sacha_emails(target_id, step) where status not in ('rejeté','annulé','échec') and redirected is not true;
create index if not exists idx_sacha_emails_status on sacha_emails(status, scheduled_for);

-- ── 3. Passages (coût, budget, délivrabilité) ─────────────────────────────────
create table if not exists sacha_runs (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null,                        -- prepare, daily, admin, dns, stop
  trigger        text,
  started_at     timestamptz not null default now(),
  finished_at    timestamptz,
  input_tokens   bigint not null default 0,
  output_tokens  bigint not null default 0,
  searches       integer not null default 0,
  cost_eur       numeric(10,4) not null default 0,
  summary        jsonb not null default '{}'::jsonb,
  error          text
);
create index if not exists idx_sacha_runs_started on sacha_runs(started_at desc);

alter table sacha_targets enable row level security;
alter table sacha_emails enable row level security;
alter table sacha_runs enable row level security;

-- ── 4. Pipeline de Margaux : source et canal « sacha » ───────────────────────────
alter table deals drop constraint if exists deals_source_check;
alter table deals add constraint deals_source_check check (source in ('lead','custom_quote','email_reply','tender','manual','sacha'));
alter table deals drop constraint if exists deals_channel_check;
alter table deals add constraint deals_channel_check check (channel in (
  'site_formulaire','devis_instantane','victoria','devis_admin','chloe_hugo','alice',
  'telephone','google_business','bouche_a_oreille','autre','sacha'));

-- ── 5. Sacha dans la liste des agents (mode validation au départ) ───────────────
insert into agents (slug, name, role, config) values
  ('sacha', 'Sacha', 'Prospection syndics et bailleurs', '{"mode": "validation"}'::jsonb)
on conflict (slug) do nothing;
