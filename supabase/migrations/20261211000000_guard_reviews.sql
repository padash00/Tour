-- F16 Guard, разбор подозрительных: вердикт администратора по игроку (как Overwatch). Очередь «на разбор» в пульте —
-- игроки с высоким счётом подозрительности без вердикта после последней находки.
create table if not exists public.guard_reviews (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  verdict text not null check (verdict in ('clean', 'watch', 'ban')),
  note text,
  by_id uuid references public.players(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists guard_reviews_player on public.guard_reviews(player_id, created_at desc);
alter table public.guard_reviews enable row level security;

-- Суммы файлов CS2 с ПК игроков: подменённая игра видна по редкой сумме среди игроков той же сборки игры (buildid)
create table if not exists public.guard_game_files (
  build text not null,
  name text not null,
  sha256 text not null,
  devices int not null default 0,
  first_seen timestamptz not null default now(),
  primary key (build, name, sha256)
);
alter table public.guard_game_files enable row level security;

-- Турнир «Только с F16 Guard»: сервер матча пускает только игроков с работающим Guard (matchzy_f16_guard 1)
alter table public.tournaments add column if not exists guard boolean not null default false;
