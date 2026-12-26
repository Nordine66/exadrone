-- À exécuter une fois dans Supabase (SQL Editor → New query), APRÈS 015.
-- Additif : quatre colonnes sur « tenders », rien d'autre n'est modifié.
-- Alice — taille des marchés (montant estimé HT lu dans l'avis officiel, lot par lot).
-- Les seuils (10 000 / 30 000 / 100 000 / 120 000 / 150 000 € HT) sont réglés dans
-- l'onglet Alice et stockés dans agents.config.size : pas de table nouvelle.

alter table tenders add column if not exists size_raw     jsonb;   -- montants bruts lus dans l'avis (global, lots, accord-cadre, durée)
alter table tenders add column if not exists size_class   text;    -- cible | gabarit | petit | limite | inconnu | hors_gabarit (seuils par défaut, recalculée à la lecture)
alter table tenders add column if not exists amount_ht    numeric; -- montant comparé (meilleur lot ; par an pour un accord-cadre)
alter table tenders add column if not exists amount_label text;    -- libellé affiché (« 45 000 € HT », « montant non indiqué »…)
create index if not exists idx_tenders_size_class on tenders(size_class);
-- Les avis déjà en base sont complétés automatiquement par Alice (50 par passage, relus sur BOAMP).
