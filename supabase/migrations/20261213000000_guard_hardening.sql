-- F16 Guard, укрепление после первого вечера.
-- Суммы файлов игры — по устройствам (раньше был счётчик, который рос при каждом перезапуске сайта и его можно было
-- накрутить): «большинство» = число разных устройств с такой суммой.
create table if not exists public.guard_game_file_devices (
  build text not null,
  name text not null,
  sha256 text not null,
  device_id uuid not null references public.guard_devices(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (build, name, sha256, device_id)
);
create index if not exists guard_game_file_devices_name on public.guard_game_file_devices(build, name);
alter table public.guard_game_file_devices enable row level security;

-- Журнал античита: выборки пульта идут по времени и по виду
create index if not exists guard_events_created on public.guard_events(created_at desc);
create index if not exists guard_events_kind_created on public.guard_events(kind, created_at desc);
create index if not exists guard_reports_created on public.guard_reports(created_at desc);

-- Турнир со строгим античитом: Guard и защита Windows (как в настройках пульта)
alter table public.tournaments add column if not exists guard_strict boolean not null default false;
