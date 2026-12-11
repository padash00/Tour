-- «Быстрая игра»: свой рейтинг F16 Points, очередь поиска, окно «Принять», запреты на поиск, история FP.
-- Пишет только сайт (service role); RLS включён без политик.

-- рейтинг игрока: FP и сколько игр сыграно (первые 10 — калибровка, FP скрыты)
create table if not exists public.quick_ratings (
  player_id uuid primary key references public.players(id) on delete cascade,
  fp integer not null,
  games integer not null default 0,
  wins integer not null default 0,
  losses integer not null default 0,
  leaves integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.quick_ratings enable row level security;

-- каждое изменение FP: для графика в профиле и разбора споров
create table if not exists public.quick_history (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  game_id uuid references public.lobby_games(id) on delete set null,
  fp_before integer not null,
  fp_after integer not null,
  delta integer not null,
  reason text not null check (reason in ('win', 'loss', 'leave', 'season')),
  created_at timestamptz not null default now()
);
create index if not exists quick_history_player on public.quick_history(player_id, created_at desc);
create unique index if not exists quick_history_once on public.quick_history(game_id, player_id) where game_id is not null;
alter table public.quick_history enable row level security;

-- кто сейчас ищет игру
create table if not exists public.quick_queue (
  player_id uuid primary key references public.players(id) on delete cascade,
  fp integer not null,
  newbie boolean not null default false,
  since timestamptz not null default now()
);
alter table public.quick_queue enable row level security;

-- найденная десятка: окно «Принять», потом лобби матча
create table if not exists public.quick_matches (
  id uuid primary key default gen_random_uuid(),
  players uuid[] not null,
  accepted uuid[] not null default '{}',
  deadline timestamptz not null,
  status text not null default 'accept' check (status in ('accept', 'started', 'cancelled')),
  lobby_id uuid references public.lobbies(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists quick_matches_open on public.quick_matches(status) where status = 'accept';
create index if not exists quick_matches_lobby on public.quick_matches(lobby_id);
create index if not exists quick_matches_players on public.quick_matches using gin(players);
alter table public.quick_matches enable row level security;

-- запрет на поиск: не принял игру или ушёл из матча
create table if not exists public.quick_bans (
  player_id uuid primary key references public.players(id) on delete cascade,
  until timestamptz not null,
  reason text not null
);
alter table public.quick_bans enable row level security;

-- PostgREST сразу видит новые таблицы
notify pgrst, 'reload schema';
