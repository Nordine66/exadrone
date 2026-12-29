-- À exécuter une fois dans Supabase (SQL Editor → New query), APRÈS 020 et 017,
-- et seulement après relecture par Nordine. Additif : deux tables, deux colonnes
-- facultatives sur blog_topics ; rien n'est modifié ni supprimé.
-- Oscar — analyse des blogs concurrents → plan de Marco (brief du 29/12/2026).
-- On garde des SUJETS et des MOTS-CLÉS, jamais le texte des concurrents :
-- URL, titre, date, H1/H2, nombre de mots, mot-clé principal et secondaires,
-- intention, thème. Chaque ligne garde son URL source et sa date de lecture.
-- Lecture et écriture par le serveur seulement (clé de service) : RLS activée
-- sans aucune règle, la clé publique ne voit rien.

-- ── 1. Articles (concurrents) et pages (Exadrone) analysés ──────────────────────
create table if not exists content_pages (
  id                  uuid primary key default gen_random_uuid(),
  owner               text not null check (owner in ('concurrent', 'exadrone')),
  competitor_id       uuid references competitors(id) on delete cascade,   -- null pour nos pages
  url                 text not null,                      -- URL source
  title               text,
  h1                  text,
  h2                  jsonb not null default '[]'::jsonb, -- intertitres (structure seulement)
  published_on        date,
  modified_on         date,                               -- date de modification ou lastmod du sitemap
  word_count          integer,
  main_keyword        text,
  secondary_keywords  jsonb not null default '[]'::jsonb,
  intent              text check (intent is null or intent in ('informationnelle', 'commerciale', 'locale')),
  cluster             text,                               -- toiture, demoussage, facade, panneaux_solaires… (lib/oscar/content.js)
  is_article          boolean not null default true,      -- false : liste, catégorie, fiche service
  city_page           boolean not null default false,     -- page de ville : comptée, jamais lue une à une
  gsc                 jsonb,                              -- nos pages : impressions, clics, position (Search Console)
  seen_at             timestamptz not null default now(), -- date de lecture (source datée)
  first_seen_at       timestamptz not null default now(),
  analyzed_model      text,
  constraint content_pages_url_unique unique (url)
);
create index if not exists idx_content_pages_owner on content_pages(owner, competitor_id);
create index if not exists idx_content_pages_cluster on content_pages(cluster);

-- ── 2. Suggestions d'Oscar (onglet Blog), approuvées ou rejetées une à une ────
create table if not exists oscar_content_suggestions (
  id                  uuid primary key default gen_random_uuid(),
  list                text not null check (list in ('manquant', 'renforcer', 'avantage')),
  kind                text not null check (kind in ('new', 'improve', 'advantage')),
  topic               text not null,                      -- en nos mots (jamais un titre concurrent)
  target_keyword      text,
  secondary_keywords  jsonb not null default '[]'::jsonb,
  intent              text,
  cluster             text,
  link_page           text,                               -- page de service à mettre en lien
  existing_path       text,                               -- notre page à renforcer (kind improve)
  effort              text,
  reason              text,
  weakness            text,                               -- ce qui rend notre page plus faible
  competitor_refs     jsonb not null default '[]'::jsonb, -- [{url, domain, title, published_on, word_count}] : référence pour Nordine seulement
  competitors_count   integer not null default 0,
  our_position        numeric,                            -- Search Console
  our_word_count      integer,
  score               integer,
  score_detail        jsonb,
  status              text not null default 'proposé' check (status in ('proposé', 'approuvé', 'rejeté', 'info')),
  blog_topic_id       uuid,                               -- sujet créé dans le plan de Marco à l'approbation
  analysis_at         timestamptz not null,               -- analyse qui l'a produit
  decided_at          timestamptz,
  created_at          timestamptz not null default now()
);
-- Un mot-clé déjà proposé (même rejeté) n'est jamais reproposé.
create unique index if not exists oscar_content_suggestions_kw on oscar_content_suggestions(list, lower(coalesce(target_keyword, topic)), coalesce(existing_path, ''));
create index if not exists idx_oscar_content_suggestions_status on oscar_content_suggestions(status, score desc);

alter table content_pages enable row level security;
alter table oscar_content_suggestions enable row level security;

-- ── 3. Plan de Marco : origine Oscar et URL de référence ────────────────────────
-- Les URL concurrentes restent une référence pour Nordine : Marco ne les lit pas
-- et écrit un article original avec nos faits (company-facts.js, pricing.js).
alter table blog_topics add column if not exists oscar_suggestion_id uuid;
alter table blog_topics add column if not exists reference_urls jsonb;
