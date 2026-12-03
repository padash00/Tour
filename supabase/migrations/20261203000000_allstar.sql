-- Хайлайты Allstar: после карты сайт отдаёт сервису ссылку на демо, сервис присылает готовые клипы. Только добавление.

-- Что уже отправлено: одно демо — один запрос (иначе каждый проход фоновой задачи тратил бы клипы заново).
create table if not exists public.allstar_demos (
  file         text primary key,
  matchzy_id   bigint not null,
  map_number   integer not null,
  -- чья это игра: лобби или турнирный матч
  lobby_game_id uuid references public.lobby_games(id) on delete set null,
  match_id     uuid references public.matches(id) on delete set null,
  mode         text not null check (mode in ('bp', 'potg')),
  -- номер запроса у Allstar; у клипов «каждому игроку» он приходит как parentTrackId
  request_id   text,
  status       text not null default 'sent' check (status in ('sent', 'error', 'skipped')),
  error        text,
  created_at   timestamptz not null default now()
);
create index if not exists allstar_demos_request on public.allstar_demos (request_id);

create table if not exists public.allstar_clips (
  -- номер клипа у Allstar
  id            text primary key,
  request_id    text,
  demo_file     text references public.allstar_demos(file) on delete set null,
  lobby_game_id uuid references public.lobby_games(id) on delete set null,
  match_id      uuid references public.matches(id) on delete set null,
  map_number    integer,
  steam_id      text,
  player_id     uuid references public.players(id) on delete set null,
  -- Submitted · Processed · OnDemand · Error
  status        text not null,
  title         text not null default '',
  clip_url      text not null,
  thumb_url     text,
  snapshot_url  text,
  length_s      numeric,
  round_number  integer,
  -- карта, оружие, число убийств — как прислал сервис
  extra         jsonb not null default '[]'::jsonb,
  -- игроку сообщили о готовом клипе (один раз)
  notified_at   timestamptz,
  -- игрок закрыл плашку или посмотрел клип
  seen_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists allstar_clips_player on public.allstar_clips (player_id, created_at desc);
create index if not exists allstar_clips_game on public.allstar_clips (lobby_game_id);
create index if not exists allstar_clips_match on public.allstar_clips (match_id);

alter table public.allstar_demos enable row level security;
alter table public.allstar_clips enable row level security;
revoke all on public.allstar_demos from anon, authenticated;
revoke all on public.allstar_clips from anon, authenticated;
grant all on table public.allstar_demos, public.allstar_clips to service_role;
