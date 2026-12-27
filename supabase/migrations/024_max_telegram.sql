-- À exécuter une fois dans Supabase (SQL Editor → New query), après 023.
-- Additif : 4 tables pour Max, une ligne « max » dans agents, et Sacha mis en pause.
-- Max — chef des agents, sur Telegram (décision de Nordine du 27/12/2026).
-- Lu et écrit seulement par le serveur (clé de service) : sécurité au niveau des
-- lignes activée sans aucune règle, donc la clé publique (anon) ne voit rien.

-- 1. Mémoire de conversation (Max relit les 20 derniers messages).
create table if not exists max_messages (
  id          bigserial primary key,
  chat_id     text not null,
  role        text not null check (role in ('user', 'assistant')),
  content     text not null,
  created_at  timestamptz not null default now()
);
create index if not exists idx_max_messages_chat on max_messages(chat_id, created_at desc);

-- 2. Actions en attente de confirmation (boutons ✅ Confirmer / ❌ Annuler).
create table if not exists max_pending (
  id          uuid primary key default gen_random_uuid(),
  chat_id     text not null,
  tool        text not null,
  args        jsonb not null default '{}'::jsonb,
  summary     text not null,
  status      text not null default 'en attente' check (status in ('en attente', 'confirmée', 'annulée', 'expirée', 'échec')),
  result      text,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz
);
create index if not exists idx_max_pending_status on max_pending(status, created_at desc);

-- 3. Messages gardés pendant les heures calmes (21 h – 7 h 30), envoyés avec le point de 8 h.
create table if not exists max_outbox (
  id          bigserial primary key,
  text        text not null,
  kind        text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create index if not exists idx_max_outbox_unsent on max_outbox(sent_at, created_at);

-- 4. Mises à jour Telegram déjà traitées (Telegram renvoie un message si la réponse tarde).
create table if not exists max_updates (
  update_id   bigint primary key,
  created_at  timestamptz not null default now()
);

alter table max_messages enable row level security;
alter table max_pending enable row level security;
alter table max_outbox enable row level security;
alter table max_updates enable row level security;

-- 5. Max dans la liste des agents (onglet Agents, État des agents).
insert into agents (slug, name, role, config) values
  ('max', 'Max', 'Chef des agents (Telegram)', '{}'::jsonb)
on conflict (slug) do nothing;

-- 6. Sacha en pause tant que le sous-domaine d'envoi n'est pas vérifié.
update agents set status = 'paused', updated_at = now() where slug = 'sacha';
