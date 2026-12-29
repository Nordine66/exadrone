-- À exécuter une fois dans Supabase (SQL Editor → New query), après 024, par Nordine.
-- Additif : 3 tables pour Paul, une ligne « paul » dans agents (EN PAUSE au départ),
-- et les canaux « paul » / « rose » ajoutés au pipeline de Margaux.
-- Paul — partenariats B2B (installateurs solaires RGE, couvreurs, étancheurs,
-- façadiers, nettoyage spécialisé, maintenance). Données publiques uniquement
-- (SIRENE, annuaire RGE de l'ADEME, site de l'entreprise) ; chaque fait garde
-- son URL source et sa date. Jamais de particulier ni d'entrepreneur individuel,
-- jamais d'adresse devinée ou nominative, opposition SIRENE respectée. Les
-- désinscriptions vont dans la table « unsubscribes » existante (définitive).
-- Lu et écrit seulement par le serveur (clé de service) : sécurité au niveau
-- des lignes activée sans aucune règle, la clé publique (anon) ne voit rien.

-- ── 1. Entreprises ciblées ────────────────────────────────────────────────────
create table if not exists paul_targets (
  id                 uuid primary key default gen_random_uuid(),
  activity           text not null check (activity in ('solaire','couverture','etancheite','peinture','nettoyage','maintenance')),
  siren              text not null,
  siret              text,
  name               text not null,                    -- raison sociale (personne morale uniquement)
  naf                text,
  effectif           text,                             -- tranche d'effectif SIRENE
  categorie          text,
  office_commune     text,
  office_address     text,
  office_postcode    text,
  department         text,
  zone               text check (zone is null or zone in ('idf','po','occitanie','villes')),
  lat                double precision,
  lng                double precision,
  nearest_base       text,
  distance_km        integer,
  rge                boolean not null default false,
  rge_solar          boolean not null default false,   -- RGE « Panneaux solaires photovoltaïques »
  rge_website        text,                             -- site déclaré dans l'annuaire RGE
  rge_email          text,                             -- adresse déclarée dans l'annuaire RGE (utilisée seulement si générique et sur le domaine du site)
  rge_source_url     text,
  facts              jsonb not null default '[]'::jsonb, -- [{fact, source, source_url, seen_at}]
  score              integer,
  score_detail       jsonb,
  website            text,
  email              text,                             -- adresse générique publiée par l'entreprise, jamais devinée
  email_source_url   text,
  email_seen_at      timestamptz,
  email_status       text check (email_status is null or email_status in ('vérifié','à vérifier','non trouvé')),
  email_why          text,
  phone              text,                             -- standard publié sur son site (fixe seulement)
  phone_source_url   text,
  contact_checked_at timestamptz,
  status             text not null default 'nouveau' check (status in (
                       'nouveau','à contacter','sans email','brouillon','envoyé','relancé','terminé',
                       'répondu','désinscrit','rebond','plainte','exclu')),
  excluded_reason    text,
  first_sent_at      timestamptz,
  followup_sent_at   timestamptz,
  replied_at         timestamptz,
  deal_id            uuid,                             -- affaire « Partenaire » dans le pipeline de Margaux
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint paul_targets_siren_unique unique (siren)
);
create unique index if not exists idx_paul_targets_email on paul_targets(lower(email)) where email is not null;
create index if not exists idx_paul_targets_status on paul_targets(status, score desc);

-- ── 2. Emails (premier envoi et relance unique à J+7) ─────────────────────────
create table if not exists paul_emails (
  id             uuid primary key default gen_random_uuid(),
  target_id      uuid not null references paul_targets(id) on delete cascade,
  step           smallint not null check (step in (1, 2)),
  to_email       text not null,
  subject        text not null,
  body_text      text not null,
  draft_check    text,                                 -- problème détecté (jamais envoyé automatiquement)
  edited         boolean not null default false,
  status         text not null default 'à valider' check (status in (
                   'à valider','approuvé','programmé','envoyé','rejeté','annulé','rebond','plainte','échec')),
  auto           boolean not null default false,
  scheduled_for  timestamptz,
  resend_id      text,
  redirected     boolean,                              -- mode test : envoyé vers Nordine
  sent_at        timestamptz,
  last_event     text,
  error          text,
  model          text,
  approved_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists idx_paul_emails_step on paul_emails(target_id, step) where status not in ('rejeté','annulé','échec') and redirected is not true;
create index if not exists idx_paul_emails_status on paul_emails(status, scheduled_for);
create index if not exists idx_paul_emails_resend on paul_emails(resend_id);

-- ── 3. Passages (coût, budget PAUL_MONTHLY_BUDGET_EUR) ────────────────────────
create table if not exists paul_runs (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null,                         -- prepare, daily, admin, stop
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
create index if not exists idx_paul_runs_started on paul_runs(started_at desc);

alter table paul_targets enable row level security;
alter table paul_emails enable row level security;
alter table paul_runs enable row level security;

-- ── 4. Pipeline de Margaux : sources et canaux (liste complète, valable que 021 et 026 soient faites ou non) ──
alter table deals drop constraint if exists deals_source_check;
alter table deals add constraint deals_source_check check (source in ('lead','custom_quote','email_reply','tender','manual','sacha','paul','rose'));
alter table deals drop constraint if exists deals_channel_check;
alter table deals add constraint deals_channel_check check (channel in (
  'site_formulaire','devis_instantane','victoria','devis_admin','chloe_hugo','alice',
  'telephone','google_business','bouche_a_oreille','autre','sacha','paul','rose'));

-- ── 5. Paul dans la liste des agents : EN PAUSE (Nordine le réactive lui-même), mode validation ──
insert into agents (slug, name, role, status, config) values
  ('paul', 'Paul', 'Partenaires (solaire, toiture, façade, nettoyage)', 'paused', '{"mode": "validation"}'::jsonb)
on conflict (slug) do nothing;
