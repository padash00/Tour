-- Жалобы игроков на читы: из комнаты лобби, с номером раунда. Жалобы разных игроков поднимают счёт подозрительности
-- (пульт → «Античит»), очередь «На разбор» показывает их рядом с находками Guard и проверкой демок.
create table if not exists public.guard_reports (
  id bigint generated always as identity primary key,
  reporter_id uuid not null references public.players(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  lobby_code text,
  round int,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists guard_reports_player on public.guard_reports(player_id, created_at desc);
create unique index if not exists guard_reports_once on public.guard_reports(reporter_id, player_id, lobby_code);
alter table public.guard_reports enable row level security;

-- Списки поиска Guard: ещё и устройства (PCI/USB) — платы для читов через вторую машину (DMA) и «аим-приставки»
alter table public.guard_rules drop constraint if exists guard_rules_kind_check;
alter table public.guard_rules add constraint guard_rules_kind_check check (kind in ('domain', 'file', 'hash', 'device'));
