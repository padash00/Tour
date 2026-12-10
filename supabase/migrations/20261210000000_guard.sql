-- F16 Guard: античит на ПК игрока. Каждая установка — устройство со своим ключом (ECDSA P-256, закрытая часть
-- остаётся на ПК под DPAPI). В Guard входят аккаунтом сайта, как в клиент FACEIT: Guard открывает сайт с кодом входа,
-- игрок подтверждает «Продолжить как …» — устройство привязано к нему. «Выйти из аккаунта» отвязывает.
-- Сервер матча пускает игрока, если его аккаунт вошёл в живой Guard на том же компьютере.
create table if not exists public.guard_devices (
  id uuid primary key default gen_random_uuid(),
  public_key text not null unique,           -- SPKI в base64
  player_id uuid references public.players(id) on delete set null,
  login_code text unique,                    -- код входа, пока игрок подтверждает его на сайте
  login_expires timestamptz,
  linked_at timestamptz,
  fingerprint text,                          -- хэш железа, для банов по железу
  version text,
  banned boolean not null default false,
  ban_reason text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  last_steam_id text                         -- Steam, запущенный на ПК при последней отметке
);
create index if not exists guard_devices_player on public.guard_devices(player_id);
create index if not exists guard_devices_fingerprint on public.guard_devices(fingerprint);
alter table public.guard_devices enable row level security;

-- Журнал античита для пульта: что происходило с Guard каждого игрока. Пишется только при изменениях
-- (вход, выход, смена Steam, находка проверки, кик сервером, бан), не на каждую отметку.
create table if not exists public.guard_events (
  id bigint generated always as identity primary key,
  device_id uuid references public.guard_devices(id) on delete cascade,
  player_id uuid references public.players(id) on delete set null,
  steam_id text,                             -- Steam, запущенный на ПК в этот момент
  kind text not null,                        -- register, login, logout, status, flag, kick, ban, unban, ip
  detail jsonb not null default '{}'::jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists guard_events_player on public.guard_events(player_id, created_at desc);
create index if not exists guard_events_device on public.guard_events(device_id, created_at desc);
alter table public.guard_events enable row level security;

-- Списки поиска для Guard, правятся из пульта: сайты продавцов читов и загрузчиков (кэш DNS на ПК), имена и
-- SHA-256 файлов (Загрузки, Рабочий стол, Документы, AppData). Встроенный стартовый список — в src/lib/guard-rules.ts.
create table if not exists public.guard_rules (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('domain', 'file', 'hash')),
  value text not null,
  note text,
  created_at timestamptz not null default now(),
  unique (kind, value)
);
alter table public.guard_rules enable row level security;
