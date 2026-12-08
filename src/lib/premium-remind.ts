import { notify } from "./audit";
import { db } from "./supabase";

/*
 * Напоминания об окончании подписки: за два дня, за день и сразу после окончания.
 * Отдельного расписания на сайте нет — проход запускается из обмена с агентом скинов (он опрашивает сайт постоянно),
 * не чаще раза в 20 минут. Повтор не уходит: перед отправкой смотрим, было ли уже такое уведомление (по ссылке-метке).
 */

const DAY = 86_400_000;
const LINK = "/me/settings/premium";
let last = 0;

type Stage = { key: "2d" | "1d" | "end"; from: number; to: number; title: string; body: string };

export async function remindPremium(now = Date.now()) {
  if (now - last < 20 * 60_000) return;
  last = now;
  const stages: Stage[] = [
    { key: "2d", from: now + DAY, to: now + 2 * DAY, title: "Подписка F16 заканчивается через 2 дня", body: "Когда она закончится, раскраски оружия, ножа и перчатки снимутся, а разбор ваших игр закроется. Продлить можно у администратора клуба." },
    { key: "1d", from: now, to: now + DAY, title: "Подписка F16 заканчивается завтра", body: "После окончания раскраски оружия, ножа и перчатки снимутся сами, разбор игр закроется. Продлить можно у администратора клуба." },
    { key: "end", from: now - DAY, to: now, title: "Подписка F16 закончилась", body: "Раскраски и перчатки сняты, разбор игр закрыт. Нож без раскраски остаётся. Ваш набор сохранён: он вернётся сам, когда продлите подписку у администратора клуба." },
  ];
  for (const s of stages) {
    const { data: players } = await db().from("players").select("id").gt("premium_until", new Date(s.from).toISOString()).lte("premium_until", new Date(s.to).toISOString()).limit(1000);
    const ids = (players ?? []).map((p) => p.id as string);
    if (!ids.length) continue;
    const link = `${LINK}?r=${s.key}`;
    // уже напоминали на этом этапе (за последние трое суток) — второй раз не шлём
    const { data: sent } = await db().from("notifications").select("player_id").eq("link", link).in("player_id", ids).gt("created_at", new Date(now - 3 * DAY).toISOString());
    const done = new Set((sent ?? []).map((r) => r.player_id as string));
    const todo = ids.filter((id) => !done.has(id));
    // за день уже предупредили — «за два дня» вдогонку не нужно (подписку на сутки выдали только что)
    if (todo.length) await notify(todo, s.title, s.body, link);
  }
}
