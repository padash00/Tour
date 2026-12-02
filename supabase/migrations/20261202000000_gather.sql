-- «Сбор»: запись на микс (40-ка и т.п.) кнопкой в Telegram. Только добавление.
-- Уровень игрока для сборов (cap / S / A / B / C) ставит администратор; право создавать сборы — is_organizer.
alter table public.players add column if not exists mix_level text check (mix_level in ('cap', 'S', 'A', 'B', 'C'));
alter table public.players add column if not exists is_organizer boolean not null default false;

create table if not exists public.gathers (
  id            bigint generated always as identity primary key,
  title         text not null,
  starts_text   text not null default '',
  organizer_id  uuid not null references public.players(id),
  fee           integer not null default 0,
  pay_note      text not null default '',
  -- сколько мест на каждый уровень (8 → 40 игроков, 5 уровней)
  per_level     integer not null default 8 check (per_level between 1 and 16),
  status        text not null default 'open' check (status in ('open', 'locked', 'closed')),
  chat_id       bigint,
  thread_id     bigint,
  message_id    bigint,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.gather_entries (
  id          bigint generated always as identity primary key,
  gather_id   bigint not null references public.gathers(id) on delete cascade,
  -- кто нажал кнопку в Telegram (нет — вписан организатором вручную)
  tg_user_id  bigint,
  tg_name     text not null default '',
  -- профиль на платформе (нет — ещё не привязан)
  player_id   uuid references public.players(id) on delete set null,
  -- уровень в этом сборе (нет — новичок, ждёт решения организатора)
  level       text check (level in ('cap', 'S', 'A', 'B', 'C')),
  confirmed   boolean not null default false,
  paid        boolean not null default false,
  -- порядок внутри уровня: первые per_level — основа, остальные — резерв
  sort_at     timestamptz not null default now(),
  added_by    uuid references public.players(id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index if not exists gather_entries_tg on public.gather_entries (gather_id, tg_user_id) where tg_user_id is not null;
create unique index if not exists gather_entries_player on public.gather_entries (gather_id, player_id) where player_id is not null;
create index if not exists gather_entries_gather on public.gather_entries (gather_id, sort_at);

-- привязка от бота: кнопка «Войти» ведёт на сайт с одноразовой ссылкой, сайт узнаёт Telegram по ней
create table if not exists public.telegram_login_tokens (
  token       text primary key,
  tg_user_id  bigint not null,
  tg_username text,
  created_at  timestamptz not null default now()
);

alter table public.gathers enable row level security;
alter table public.gather_entries enable row level security;
alter table public.telegram_login_tokens enable row level security;
revoke all on public.gathers from anon, authenticated;
revoke all on public.gather_entries from anon, authenticated;
revoke all on public.telegram_login_tokens from anon, authenticated;
grant all on table public.gathers, public.gather_entries, public.telegram_login_tokens to service_role;
grant usage, select on sequence public.gathers_id_seq, public.gather_entries_id_seq to service_role;
