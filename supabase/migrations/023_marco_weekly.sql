-- À exécuter une fois dans Supabase (SQL Editor → New query), APRÈS 018.
-- Additif : deux colonnes sur marco_drafts, rien d'autre n'est modifié.
-- Marco — publication hebdomadaire automatique (décision du 26/12/2026).
alter table marco_drafts add column if not exists weekly_auto boolean not null default false; -- brouillon du flux hebdomadaire (publié le lundi sans validation manuelle)
alter table marco_drafts add column if not exists weekly_notified_at timestamptz;              -- email du lundi envoyé (publié ou bloqué)
create index if not exists idx_marco_drafts_weekly on marco_drafts(weekly_auto, created_at desc);
