-- Свой ник игрока (решение владельца 03.12.2026): ник на сайте больше не зависит от Steam и FACEIT. Только добавление.
-- Пока игрок свой ник не задал, всё как раньше: ник с FACEIT, без него — из Steam.

alter table public.players add column if not exists custom_nickname text;
-- ник в «сжатом» виде (без регистра, похожие буквы сведены к одной): по нему проверяется, что ник не занят
alter table public.players add column if not exists custom_nickname_key text;
-- когда игрок последний раз менял ник сам (смена — не чаще раза в 30 дней)
alter table public.players add column if not exists nickname_changed_at timestamptz;

create unique index if not exists players_custom_nickname_key on public.players (custom_nickname_key) where custom_nickname_key is not null;

-- Обновление профиля из Steam и FACEIT пишет в nickname в нескольких местах кода. Чтобы ни одно из них не затёрло
-- свой ник, основной ник при любой записи приводится к своему, если он задан.
create or replace function public.players_keep_custom_nick()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.custom_nickname is not null then
    new.nickname := new.custom_nickname;
  end if;
  return new;
end $$;

drop trigger if exists players_keep_custom_nick on public.players;
create trigger players_keep_custom_nick before insert or update on public.players
  for each row execute function public.players_keep_custom_nick();
