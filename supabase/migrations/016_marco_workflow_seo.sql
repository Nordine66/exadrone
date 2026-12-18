-- 016 — Workflow d'approbation de Marco + imports Search Console (section SEO)
-- À exécuter à la main dans Supabase (SQL Editor), après relecture.
-- Additive : crée deux tables, ne modifie ni ne supprime aucune donnée existante.

-- 1) Brouillons de Marco : un sujet suit les étapes
--    sujet proposé → sujet approuvé → questions terrain → réponses données
--    → brouillon prêt (ou bloqué) → approuvé et publié (ou rejeté).
create table if not exists marco_drafts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  kind text not null check (kind in ('nouvel', 'amelioration')),
  topic text not null,
  target_keyword text,
  rationale text,                       -- pourquoi ce sujet (données Search Console, pages existantes)
  blog_topic_id text,                   -- id du sujet d'origine dans blog_topics (texte : marche avec uuid ou entier)
  existing_slug text,                   -- article amélioré (si amélioration)
  service_page text,                    -- page de service vers laquelle l'article doit pointer
  status text not null default 'sujet_propose' check (status in (
    'sujet_propose', 'sujet_approuve', 'questions_posees', 'reponses_donnees',
    'brouillon_pret', 'bloque', 'publie', 'rejete')),
  sources jsonb not null default '[]'::jsonb,          -- [{titre, url, officielle}]
  field_questions jsonb not null default '[]'::jsonb,  -- [{question, reponse}]
  draft_title text,
  draft_meta text,
  draft_slug text,
  draft_html text,
  fact_check jsonb,                     -- affirmations relevées et leur justification
  duplicate_check jsonb,                -- pages existantes trop proches
  blockers jsonb not null default '[]'::jsonb,         -- raisons qui empêchent la publication
  topic_approved_at timestamptz,
  published_at timestamptz,
  published_slug text,
  last_error text
);
create index if not exists marco_drafts_status_idx on marco_drafts (status, created_at);
alter table marco_drafts enable row level security;
-- Aucune policy : seule la clé service (fonctions Vercel) lit et écrit.

-- 2) Imports des exports CSV de Search Console (section SEO de l'admin)
create table if not exists seo_imports (
  id uuid primary key default gen_random_uuid(),
  imported_at timestamptz not null default now(),
  kind text not null check (kind in ('requetes', 'pages')),
  period_label text,                    -- ex. « 6 mois au 13/12/2026 »
  file_name text,
  row_count integer not null default 0,
  rows jsonb not null default '[]'::jsonb   -- [{cle, clics, impressions, ctr, position}]
);
create index if not exists seo_imports_kind_idx on seo_imports (kind, imported_at desc);
alter table seo_imports enable row level security;

-- 3) Marco en pause jusqu'à l'approbation de son premier sujet (décision du
--    18/12/2026). L'approbation du premier sujet dans /admin/ le réactive.
update agents set status = 'paused', updated_at = now() where slug = 'marco';
