-- F16 Guard: последнее состояние Guard каждого аккаунта — в базе, а не только в памяти сайта. После выкладки или
-- перезапуска сайт поднимает его отсюда и сразу знает, у кого живой исправный Guard (раньше первую минуту пускали всех).
-- Пишется при смене состояния и не чаще раза в 20 секунд на аккаунт.
create table if not exists public.guard_live (
  steam_id text primary key,
  device_id uuid references public.guard_devices(id) on delete cascade,
  status text not null,
  cs2 boolean not null default false,
  ips text[] not null default '{}',
  missing text[] not null default '{}',
  blind boolean not null default false,
  version text,
  at timestamptz not null default now()
);
create index if not exists guard_live_at on public.guard_live(at desc);
alter table public.guard_live enable row level security;
