-- F16 Guard: апелляции на бан. Игрок пишет, почему бан — ошибка; админ снимает бан или оставляет с ответом.
-- Одна открытая апелляция на игрока; после отказа — новая не раньше чем через 7 дней (проверяет сайт).
create table if not exists public.guard_appeals (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  text text not null,
  status text not null default 'open' check (status in ('open', 'accepted', 'rejected')),
  answer text,
  decided_by uuid references public.players(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists guard_appeals_status on public.guard_appeals(status, created_at);
create index if not exists guard_appeals_player on public.guard_appeals(player_id, created_at desc);
alter table public.guard_appeals enable row level security;
