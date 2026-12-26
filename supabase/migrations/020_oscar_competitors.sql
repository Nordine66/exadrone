-- Run this once in the Supabase SQL editor (Project → SQL Editor → New query),
-- AFTER Nordine has reviewed it. Additive: new tables and one agent row,
-- nothing else touched.
-- Oscar — veille concurrentielle. Informations publiques uniquement (pages
-- publiques des concurrents, résultats de recherche publics, liens vers les
-- bibliothèques publicitaires). Chaque fait garde son URL source et sa date.
-- Oscar n'écrit jamais à un concurrent et ne recopie jamais leurs textes,
-- images ou éléments de marque.
-- Read and written only by the server with the service key: Row Level
-- Security is on with no policy, so the public (anon) key sees nothing.

-- ── 1. Concurrents (candidats, approuvés, rejetés) ──────────────────────────────
create table if not exists competitors (
  id               uuid primary key default gen_random_uuid(),
  domain           text not null,                     -- ex. si-drone.fr (sans www)
  name             text not null,
  website          text not null,                     -- page d'accueil
  category         text check (category is null or category in ('direct','indirect')),  -- direct = nettoyage par drone
  category_reason  text,                              -- une phrase, avec « à vérifier » si incertain
  status           text not null default 'candidat' check (status in ('candidat','approuvé','rejeté')),
  discovery        jsonb not null default '{}'::jsonb,-- requêtes où il apparaît : {query, location, position, url, seen_at}
  first_seen_at    timestamptz not null default now(),
  approved_at      timestamptz,
  rejected_at      timestamptz,                       -- un concurrent rejeté n'est plus jamais proposé
  score            integer check (score between 0 and 100),
  score_detail     jsonb,                             -- valeur de chaque critère, poids, critères inconnus
  scored_at        timestamptz,
  sheet            jsonb,                             -- fiche stratégie (canaux, ce qu'ils font mieux, ce que nous faisons mieux, 3 idées)
  sheet_at         timestamptz,
  ads_seen         boolean,                           -- publicités vues par Nordine dans les bibliothèques publiques (null = pas vérifié)
  ads_checked_at   timestamptz,
  last_seen_in_search date,                           -- dernier passage de recherche (lundi qui ouvre la quinzaine) où il est sorti
  absent_weeks     integer not null default 0,        -- passages de recherche consécutifs (un toutes les 2 semaines) où il est absent
  facts_at         timestamptz,                       -- dernière extraction des faits
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint competitors_domain_unique unique (domain)
);
create index if not exists idx_competitors_status on competitors(status, score desc);

-- ── 2. Faits publics (toujours avec source et date) ─────────────────────────────
create table if not exists competitor_facts (
  id             uuid primary key default gen_random_uuid(),
  competitor_id  uuid not null references competitors(id) on delete cascade,
  kind           text not null check (kind in ('service','zone','prix','avis','contenu','social','argument')),
  value          text not null,                       -- reformulé en nos mots (jamais leur texte recopié en entier)
  evidence       text,                                -- court extrait qui prouve le fait (≤ 200 caractères), pour vérification
  source_url     text not null,
  seen_at        timestamptz not null default now(),
  status         text not null default 'à vérifier' check (status in ('vérifié','à vérifier')),
  meta           jsonb,                               -- valeurs utiles au score (note et nombre d'avis, articles récents)
  superseded_at  timestamptz                          -- remplacé par une extraction plus récente
);
create index if not exists idx_competitor_facts_comp on competitor_facts(competitor_id, kind) where superseded_at is null;

-- ── 3. Pages surveillées (au plus une lecture par page et par jour) ─────────────
create table if not exists competitor_pages (
  id               uuid primary key default gen_random_uuid(),
  competitor_id    uuid not null references competitors(id) on delete cascade,
  url              text not null,
  kind             text not null check (kind in ('accueil','prix','services','blog','sitemap')),
  last_fetched_on  date,                              -- jour (Paris) de la dernière lecture
  last_status      text,                              -- 200, 404, robots, bloqué…
  content_hash     text,
  text_excerpt     text,                              -- texte de la page (tronqué), pour comparer
  url_set          jsonb,                             -- sitemap : liste des URL (pour repérer les nouvelles pages)
  updated_at       timestamptz not null default now(),
  constraint competitor_pages_url_unique unique (url)
);
create index if not exists idx_competitor_pages_comp on competitor_pages(competitor_id);

-- ── 4. Changements détectés ─────────────────────────────────────────────────────
create table if not exists competitor_changes (
  id             uuid primary key default gen_random_uuid(),
  competitor_id  uuid references competitors(id) on delete cascade,   -- null : nouveau concurrent pas encore en base
  kind           text not null check (kind in ('nouveau_service','nouvelle_zone','prix','nouvel_article','avis','publicite','nouveau_concurrent','disparu','autre')),
  summary        text not null,
  source_url     text,
  relevance      text not null check (relevance in ('high','medium','low')),
  reason         text not null,                       -- une ligne : pourquoi c'est important (ou pas) pour Exadrone
  detected_at    timestamptz not null default now(),
  emailed_at     timestamptz,                         -- alerte immédiate (high)
  digested_at    timestamptz                          -- récapitulatif du lundi
);
create index if not exists idx_competitor_changes_detected on competitor_changes(detected_at desc);

-- ── 5. Résultats de recherche (une photo par requête et par quinzaine) ────────────
create table if not exists competitor_serp (
  id          uuid primary key default gen_random_uuid(),
  week        date not null,                          -- lundi qui ouvre la quinzaine (recherches un lundi sur deux)
  query       text not null,
  location    text not null,                          -- France, Paris, Perpignan
  results     jsonb not null,                         -- [{position, url, domain, title}]
  created_at  timestamptz not null default now(),
  constraint competitor_serp_unique unique (week, query, location)
);

-- ── 6. Synthèse « ce que le marché fait que nous ne faisons pas » ───────────────
create table if not exists oscar_reports (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null default 'marché',
  content     jsonb not null,
  created_at  timestamptz not null default now()
);

-- ── 7. Passages d'Oscar et budget ───────────────────────────────────────────────
create table if not exists oscar_runs (
  id                uuid primary key default gen_random_uuid(),
  started_at        timestamptz not null default now(),
  finished_at       timestamptz,
  trigger           text,                             -- cron | admin
  kind              text not null,                    -- daily | digest | analyze
  pages_fetched     integer not null default 0,
  pages_skipped     integer not null default 0,       -- robots.txt, déjà lues aujourd'hui, bloquées
  searches          integer not null default 0,
  input_tokens      integer not null default 0,
  output_tokens     integer not null default 0,
  cost_eur          numeric(10,4) not null default 0, -- estimation au tarif public
  changes_found     integer not null default 0,
  emails_sent       integer not null default 0,
  budget_stopped    boolean not null default false,
  budget_email_sent boolean not null default false,
  summary           jsonb,
  error             text
);
create index if not exists idx_oscar_runs_started on oscar_runs(started_at desc);

alter table competitors enable row level security;
alter table competitor_facts enable row level security;
alter table competitor_pages enable row level security;
alter table competitor_changes enable row level security;
alter table competitor_serp enable row level security;
alter table oscar_reports enable row level security;
alter table oscar_runs enable row level security;

-- Oscar dans la liste des agents. Les poids du score et les réglages d'alerte
-- sont dans config (modifiables depuis l'onglet « Concurrents »).
insert into agents (slug, name, role, config) values
  ('oscar', 'Oscar', 'Veille concurrentielle', '{"max_competitors": 20, "alert_high_email": true, "weekly_digest": true}'::jsonb)
on conflict (slug) do nothing;
