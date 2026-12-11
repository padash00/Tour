-- TeamSpeak: у профиля может быть несколько подключений (дом, клуб, ноутбук) — новая привязка не снимает прежнюю.
-- У идентификатора TeamSpeak по-прежнему один профиль: ключ таблицы теперь он.
begin;
alter table public.voice_links drop constraint voice_links_pkey;
alter table public.voice_links drop constraint voice_links_ts_uid_key;
alter table public.voice_links add constraint voice_links_pkey primary key (ts_uid);
create index if not exists voice_links_player_id_idx on public.voice_links (player_id);
commit;
notify pgrst, 'reload schema';
