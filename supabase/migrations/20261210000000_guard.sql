-- F16 Guard: античит на ПК игрока. Каждая установка — устройство со своим ключом (ECDSA P-256, закрытая часть
-- остаётся на ПК под DPAPI). Привязки к аккаунту нет: Steam Guard берёт из клиента Steam на ПК, сервер матча
-- сверяет адрес игрока с адресом Guard. Здесь — ключ, отпечаток железа (для банов по железу) и бан.
create table if not exists public.guard_devices (
  id uuid primary key default gen_random_uuid(),
  public_key text not null unique,           -- SPKI в base64
  fingerprint text,                          -- хэш железа
  version text,
  banned boolean not null default false,
  ban_reason text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  last_steam_id text                         -- Steam, под которым Guard видел игрока в последний раз
);
create index if not exists guard_devices_fingerprint on public.guard_devices(fingerprint);
create index if not exists guard_devices_steam on public.guard_devices(last_steam_id);
alter table public.guard_devices enable row level security;
