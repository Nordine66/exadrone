-- Run this once in the Supabase SQL editor (Project → SQL Editor → New query),
-- AFTER Nordine has reviewed it. Additive: three new tables, nothing else touched.
-- Alice — veille des marchés publics (BOAMP).
-- Read and written only by the server with the service key: Row Level
-- Security is on with no policy, so the public (anon) key sees nothing.

-- ── 1. Appels d'offres retenus par Alice ────────────────────────────────────────
create table if not exists tenders (
  id              uuid primary key default gen_random_uuid(),
  idweb           text not null,                    -- identifiant officiel BOAMP (ex. 26-120790)
  nature          text not null,                    -- APPEL_OFFRE
  famille         text,                             -- FNS, MAPA, JOUE…
  objet           text not null,
  buyer           text,
  departments     text[] not null default '{}',
  published_on    date,
  deadline        timestamptz,                      -- champ officiel datelimitereponse (null = non précisé)
  url             text not null,
  cpv             text[] not null default '{}',
  keywords        text[] not null default '{}',
  notice_text     text,                             -- extrait lisible de l'avis (pour la notation et le brouillon)
  -- Notation (Claude, sortie structurée validée)
  score           integer check (score between 0 and 100),
  decision        text check (decision in ('À répondre','À étudier','Sous-traitance','Ignorer')),
  analysis        jsonb,                            -- résumé, lots, certificats, assurances, références, CA, visite…
  scored_at       timestamptz,
  scored_model    text,
  score_error     text,
  -- Suivi par Nordine
  status          text not null default 'Nouveau'
                  check (status in ('Nouveau','À étudier','Dossier en cours','Répondu','Gagné','Perdu','Ignoré')),
  notes           text,                             -- notes privées
  draft           text,                             -- brouillon « Préparer la réponse »
  draft_at        timestamptz,
  -- Rectificatifs / annulations publiés ensuite
  correction_ids  text[] not null default '{}',
  corrected_at    timestamptz,
  cancelled       boolean not null default false,
  digested_at     timestamptz,                      -- déjà présenté dans un récapitulatif
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint tenders_idweb_unique unique (idweb)
);
create index if not exists idx_tenders_deadline on tenders(deadline);
create index if not exists idx_tenders_decision on tenders(decision, score desc);
create index if not exists idx_tenders_status on tenders(status);
create index if not exists idx_tenders_unscored on tenders(created_at) where scored_at is null;

-- ── 2. Avis d'attribution (titulaires, montants, renouvellements) ──────────────
create table if not exists tender_awards (
  id                 uuid primary key default gen_random_uuid(),
  idweb              text not null,
  initial_idweb      text,                          -- avis de marché d'origine, quand BOAMP le donne
  objet              text not null,
  buyer              text,
  departments        text[] not null default '{}',
  winners            text[] not null default '{}',  -- titulaires (champ officiel)
  amount             numeric,                       -- montant attribué (null = non précisé)
  award_date         date,                          -- date de signature / d'attribution
  duration_months    integer,
  renewal_estimate   date,                          -- ESTIMATION : date d'attribution + durée
  renewal_alerted_at timestamptz,                   -- alerte « 6 mois avant » déjà envoyée
  published_on       date,
  url                text not null,
  keywords           text[] not null default '{}',
  created_at         timestamptz not null default now(),
  constraint tender_awards_idweb_unique unique (idweb)
);
create index if not exists idx_tender_awards_renewal on tender_awards(renewal_estimate);

-- ── 3. Journal des passages d'Alice ─────────────────────────────────────────────
create table if not exists alice_runs (
  id               uuid primary key default gen_random_uuid(),
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  trigger          text,                            -- cron | admin | script
  dry_run          boolean not null default false,
  window_from      date,
  window_to        date,
  fetched          integer default 0,
  kept_tenders     integer default 0,
  kept_awards      integer default 0,
  corrections      integer default 0,
  scored           integer default 0,
  pending_scoring  integer default 0,
  input_tokens     integer default 0,
  output_tokens    integer default 0,
  digest_sent      boolean not null default false,
  digest_count     integer default 0,
  rejected_sample  jsonb,                           -- exemples de rejets avec motif
  error            text
);
create index if not exists idx_alice_runs_started on alice_runs(started_at desc);

alter table tenders enable row level security;
alter table tender_awards enable row level security;
alter table alice_runs enable row level security;

-- Alice dans la liste des agents (pause / reprise depuis le tableau de bord)
insert into agents (slug, name, role, config) values
  ('alice', 'Alice', 'Veille des marchés publics (BOAMP)', '{"digest_max": 10}'::jsonb)
on conflict (slug) do nothing;
