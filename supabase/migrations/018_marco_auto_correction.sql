-- 018 — Correction automatique des brouillons de Marco, email « prêt à publier »,
-- publication automatique facultative et bouton « Dépublier » (décision du 19/12/2026).
-- À exécuter à la main dans Supabase (SQL Editor), après relecture, UNE fois.
-- Additive : 4 colonnes facultatives et un statut de plus. Ne supprime aucune donnée.

-- 1) Colonnes du brouillon
alter table marco_drafts add column if not exists auto_fix jsonb;               -- tentatives de correction automatique (3 au plus) et ce qui reste
alter table marco_drafts add column if not exists previous_version jsonb;       -- version d'avant publication, pour « Dépublier »
alter table marco_drafts add column if not exists ready_notified_at timestamptz; -- email « prêt à publier » déjà envoyé
alter table marco_drafts add column if not exists unpublished_at timestamptz;   -- date de dépublication

-- 2) Nouveau statut « depublie » (les 8 statuts existants sont conservés)
alter table marco_drafts drop constraint if exists marco_drafts_status_check;
alter table marco_drafts add constraint marco_drafts_status_check check (status in (
  'sujet_propose', 'sujet_approuve', 'questions_posees', 'reponses_donnees',
  'brouillon_pret', 'bloque', 'publie', 'rejete', 'depublie'));
