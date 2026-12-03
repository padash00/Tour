-- Стаж подписки: сколько дней подписки игроку выдано за всё время. Уровень (Subscriber → Legend) считается
-- по прожитым дням: выданные минус ещё не использованные. Только добавление.
alter table public.players add column if not exists premium_days integer not null default 0;
-- у кого подписка уже идёт — в стаж попадает оставшийся срок, чтобы прожитые дни начали считаться с сегодня
update public.players set premium_days = ceil(extract(epoch from (premium_until - now())) / 86400.0)::int
 where premium_until > now() and premium_days = 0;
