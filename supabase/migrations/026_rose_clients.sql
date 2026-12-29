-- À exécuter une fois dans Supabase (SQL Editor → New query), après 024, par Nordine.
-- Indépendante de 025 (Paul) : les deux peuvent être exécutées dans n'importe quel ordre.
-- Additif : 4 tables pour Rose, une ligne « rose » dans agents, et les canaux
-- « paul » / « rose » ajoutés au pipeline de Margaux.
-- Rose — clients existants : avis Google et contrats d'entretien. Ce sont les
-- clients de Nordine : rien ne part sans sa validation (pas de mode automatique).
-- Règles Google : demander à TOUS les clients (aucune colonne « satisfait »),
-- rien en échange, jamais de texte d'avis suggéré.
-- Lu et écrit seulement par le serveur (clé de service) : sécurité au niveau
-- des lignes activée sans aucune règle, la clé publique (anon) ne voit rien.

-- ── 1. Clients ────────────────────────────────────────────────────────────────
create table if not exists rose_clients (
  id                      uuid primary key default gen_random_uuid(),
  source                  text not null default 'manuel' check (source in ('pipeline','manuel')),
  deal_id                 uuid,                          -- affaire « Signé » du pipeline de Margaux
  name                    text,                          -- nom du contact
  greeting_name           text,                          -- formule d'appel saisie par Nordine (« Madame Martin »), sinon « Bonjour, »
  company                 text,
  email                   text,
  phone                   text,
  city                    text,
  service                 text,                          -- toiture, facade, bardage, solaire, vitrage, inspection, cartographie, autre
  signed_at               timestamptz,
  job_done_at             date,                          -- « Chantier terminé » (clic de Nordine) : déclenche la demande d'avis
  review_requested_at     timestamptz,
  review_reminded_at      timestamptz,
  review_received_at      timestamptz,                   -- bouton « Avis reçu »
  maintenance_offered_at  timestamptz,
  maintenance_replied_at  timestamptz,
  status                  text not null default 'actif' check (status in ('actif','désinscrit','rebond')),
  notes                   text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create unique index if not exists idx_rose_clients_deal on rose_clients(deal_id) where deal_id is not null;
create index if not exists idx_rose_clients_job on rose_clients(job_done_at);

-- ── 2. Emails (demande d'avis, relance unique à J+5, offre d'entretien à 10-11 mois) ──
create table if not exists rose_emails (
  id             uuid primary key default gen_random_uuid(),
  client_id      uuid not null references rose_clients(id) on delete cascade,
  kind           text not null check (kind in ('avis','avis_relance','entretien')),
  job_ref        date,                                   -- chantier concerné (date de fin)
  to_email       text not null,
  subject        text not null,
  body_text      text not null,
  draft_check    text,
  edited         boolean not null default false,
  referral       boolean not null default false,         -- phrase de recommandation (sans récompense)
  status         text not null default 'à valider' check (status in ('à valider','envoi','envoyé','rejeté','annulé','échec','rebond','plainte')),
  reject_reason  text,                                   -- motif obligatoire d'un rejet (traçabilité : pas de tri des clients)
  resend_id      text,
  redirected     boolean,                                -- mode test : envoyé vers Nordine
  sent_at        timestamptz,
  replied_at     timestamptz,
  last_event     text,
  error          text,
  model          text,
  approved_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists idx_rose_emails_once on rose_emails(client_id, kind, job_ref) where status not in ('rejeté','annulé','échec') and redirected is not true;
create index if not exists idx_rose_emails_status on rose_emails(status, created_at);
create index if not exists idx_rose_emails_resend on rose_emails(resend_id);

-- ── 3. Avis Google signalés (bouton « Avis reçu ») ────────────────────────────
create table if not exists rose_reviews (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid references rose_clients(id) on delete set null,
  note         text,
  reported_at  timestamptz not null default now()
);

-- ── 4. Passages (coût, budget ROSE_MONTHLY_BUDGET_EUR) ────────────────────────
create table if not exists rose_runs (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null,
  trigger        text,
  started_at     timestamptz not null default now(),
  finished_at    timestamptz,
  input_tokens   bigint not null default 0,
  output_tokens  bigint not null default 0,
  cost_eur       numeric(10,4) not null default 0,
  summary        jsonb not null default '{}'::jsonb,
  error          text
);
create index if not exists idx_rose_runs_started on rose_runs(started_at desc);

alter table rose_clients enable row level security;
alter table rose_emails enable row level security;
alter table rose_reviews enable row level security;
alter table rose_runs enable row level security;

-- ── 5. Pipeline de Margaux : sources et canaux (liste complète, identique dans 025) ──
alter table deals drop constraint if exists deals_source_check;
alter table deals add constraint deals_source_check check (source in ('lead','custom_quote','email_reply','tender','manual','sacha','paul','rose'));
alter table deals drop constraint if exists deals_channel_check;
alter table deals add constraint deals_channel_check check (channel in (
  'site_formulaire','devis_instantane','victoria','devis_admin','chloe_hugo','alice',
  'telephone','google_business','bouche_a_oreille','autre','sacha','paul','rose'));

-- ── 6. Rose dans la liste des agents (active : elle prépare, n'envoie jamais seule) ──
insert into agents (slug, name, role, config) values
  ('rose', 'Rose', 'Clients existants, avis Google et entretien', '{}'::jsonb)
on conflict (slug) do nothing;
