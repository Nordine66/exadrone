-- Run this once in the Supabase SQL editor (Project → SQL Editor → New query).
-- Chloé : services techniques des communes (branche feature/chloe-dst-contacts).
-- Additive only: new nullable columns, nothing is deleted or rewritten.
--
-- insee_code         : code INSEE de la commune, pour rapprocher toutes les
--                      adresses d'une même commune (refus, déjà contactée).
-- contact_kind       : a = services techniques (site de la commune),
--                      b = services techniques (avis BOAMP),
--                      c = DST nominatif publié sur le site (accord de Nordine requis),
--                      d = adresse générale « À l'attention du Directeur des services techniques ».
-- contact_role, contact_source_url, contact_seen_at : fonction écrite sur la
--                      page, page où l'adresse a été trouvée, date de lecture.
-- contact_approved_at: accord de Nordine pour un contact nominatif (type c).
alter table prospects add column if not exists insee_code text;
alter table prospects add column if not exists contact_kind text;
alter table prospects add column if not exists contact_role text;
alter table prospects add column if not exists contact_source_url text;
alter table prospects add column if not exists contact_seen_at timestamptz;
alter table prospects add column if not exists contact_approved_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'prospects_contact_kind_check') then
    alter table prospects add constraint prospects_contact_kind_check check (contact_kind is null or contact_kind in ('a', 'b', 'c', 'd'));
  end if;
end $$;

create index if not exists idx_prospects_insee on prospects (insee_code) where insee_code is not null;
