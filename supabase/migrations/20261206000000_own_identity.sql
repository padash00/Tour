-- Свои ник и аватар (решение владельца 03.12.2026): Steam нужен только для входа, FACEIT — справка в профиле.
-- Ник и аватар из Steam и FACEIT на сайт больше не подтягиваются. Только добавление.

-- новый игрок после первого входа обязан придумать ник; у уже зарегистрированных остаётся нынешний
alter table public.players add column if not exists nick_pending boolean not null default false;

-- аватары игроков: загружаются на сайте
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;
