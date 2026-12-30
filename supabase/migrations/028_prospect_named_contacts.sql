-- À exécuter une fois dans Supabase (SQL Editor → New query), APRÈS 021 et 025,
-- et seulement après relecture par Nordine. Additif : cinq colonnes facultatives
-- sur les cibles de Sacha et de Paul ; rien n'est modifié ni supprimé.
-- Contacts nominatifs publiés par l'entreprise elle-même (décision du 30/12/2026) :
-- on ne garde que le nom, la fonction, l'adresse (colonne email existante), la
-- page source et la date. Un contact nominatif demande toujours l'accord de Nordine.

alter table sacha_targets add column if not exists contact_kind text check (contact_kind is null or contact_kind in ('générique', 'nominatif'));
alter table sacha_targets add column if not exists contact_name text;
alter table sacha_targets add column if not exists contact_role text;        -- fonction écrite sur le site, ou « à vérifier »
alter table sacha_targets add column if not exists contact_source_url text;  -- page où l'adresse est publiée
alter table sacha_targets add column if not exists contact_seen_at timestamptz;

alter table paul_targets add column if not exists contact_kind text check (contact_kind is null or contact_kind in ('générique', 'nominatif'));
alter table paul_targets add column if not exists contact_name text;
alter table paul_targets add column if not exists contact_role text;
alter table paul_targets add column if not exists contact_source_url text;
alter table paul_targets add column if not exists contact_seen_at timestamptz;
