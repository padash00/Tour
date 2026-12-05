import "server-only";
import { db } from "@/lib/supabase";
import { isPremium } from "@/lib/premium";
import { applyOp, parseLoadout, parseOp, type Loadout, type SkinOp } from "@/lib/skins-core";

/** Сколько неприменённых изменений одного игрока держим в очереди (защита от накрутки) */
export const PENDING_LIMIT = 300;
/** Изменение, которое агент не забрал за это время, считается зависшим — на странице показываем предупреждение */
export const STALE_MS = 2 * 60_000;

export type LoadoutView = {
  loadout: Loadout;
  /** изменений ждёт переноса на сервер */
  pending: number;
  /** самое старое ждёт дольше STALE_MS — серверный ПК не на связи */
  stale: boolean;
  /** когда набор последний раз пришёл с сервера; null — на сервере набора ещё нет */
  syncedAt: string | null;
};

/** Набор игрока: зеркало с сервера + изменения с сайта, которые агент ещё не перенёс */
export async function getLoadout(steamId: string): Promise<LoadoutView> {
  const [mirror, ops] = await Promise.all([
    db().from("player_skins").select("data, synced_at").eq("steam_id", steamId).maybeSingle(),
    db().from("skin_ops").select("op, created_at").eq("steam_id", steamId).is("applied_at", null).order("id").limit(PENDING_LIMIT),
  ]);
  let loadout = parseLoadout(mirror.data?.data);
  const pending = ops.data ?? [];
  for (const row of pending) {
    const op = parseOp(row.op);
    if (op) loadout = applyOp(loadout, op);
  }
  return {
    loadout,
    pending: pending.length,
    stale: pending.length > 0 && Date.now() - Date.parse(pending[0].created_at) > STALE_MS,
    syncedAt: mirror.data?.synced_at ?? null,
  };
}

/** Ставит изменения в очередь агенту. Возвращает false, если очередь игрока переполнена */
export async function queueOps(steamId: string, ops: SkinOp[]): Promise<boolean> {
  const { count } = await db().from("skin_ops").select("id", { count: "exact", head: true }).eq("steam_id", steamId).is("applied_at", null);
  if ((count ?? 0) + ops.length > PENDING_LIMIT) return false;
  await db().from("skin_ops").insert(ops.map((op) => ({ steam_id: steamId, op }))).throwOnError();
  return true;
}

/** Что снять у игрока без подписки: все раскраски (оружия и ножа) и перчатки. Модель ножа остаётся — она доступна всем */
export function stripOps(loadout: Loadout): SkinOp[] {
  const ops: SkinOp[] = [];
  for (const team of [2, 3] as const) if (loadout.gloves[team]) ops.push({ k: "glove", t: team, d: 0, p: 0, w: 0, s: 0 });
  const gloveIds = new Set(Object.values(loadout.gloves));
  for (const s of loadout.skins) if (!gloveIds.has(s.d)) ops.push({ k: "reset", t: s.t, d: s.d });
  return ops;
}

let lastSweep = 0;
/**
 * Подписка кончилась (или её не было) — раскраски и перчатки снимаются сами.
 * steamIds — проверить этих игроков сейчас; без аргумента — все наборы, не чаще раза в 10 минут.
 * Игроков, у которых уже есть правки в очереди, не трогаем: снимем на следующем проходе.
 */
export async function enforceSkinSubscription(steamIds?: string[]) {
  if (!steamIds) {
    if (Date.now() - lastSweep < 10 * 60_000) return;
    lastSweep = Date.now();
  } else if (!steamIds.length) return;
  // пока идёт игра, базу плагина не трогаем: 05.12.2026 два сервера подряд зависли, когда у игроков на сервере
  // десятками снимались раскраски. Снимем после игры — общий проход раз в 10 минут это подхватит
  const [{ count: games }, { count: matches }] = await Promise.all([
    db().from("lobby_games").select("id", { count: "exact", head: true }).in("status", ["waiting", "live"]),
    db().from("matches").select("id", { count: "exact", head: true }).in("status", ["ready", "live"]),
  ]);
  if ((games ?? 0) + (matches ?? 0) > 0) {
    if (!steamIds) lastSweep = 0;
    return;
  }
  let q = db().from("player_skins").select("steam_id, data").limit(2000);
  if (steamIds) q = q.in("steam_id", steamIds);
  const { data: rows } = await q;
  const painted = (rows ?? []).map((r) => ({ steam_id: r.steam_id, ops: stripOps(parseLoadout(r.data)) })).filter((r) => r.ops.length);
  if (!painted.length) return;
  const ids = painted.map((r) => r.steam_id);
  const [{ data: players }, { data: queued }] = await Promise.all([
    db().from("players").select("steam_id, premium_until").in("steam_id", ids),
    db().from("skin_ops").select("steam_id").in("steam_id", ids).is("applied_at", null),
  ]);
  const paid = new Set((players ?? []).filter((p) => isPremium(p.premium_until)).map((p) => p.steam_id));
  const busy = new Set((queued ?? []).map((r) => r.steam_id));
  const insert = painted.filter((r) => !paid.has(r.steam_id) && !busy.has(r.steam_id)).flatMap((r) => r.ops.map((op) => ({ steam_id: r.steam_id, op })));
  if (insert.length) await db().from("skin_ops").insert(insert);
}

export type AgentSkinState = { steam_id: string; data: unknown };
export type AgentSkinAck = { id: number; error?: string | null };

/**
 * Обмен с агентом: он присылает подтверждения применённых изменений и наборы игроков, которые изменились
 * в базе плагина; получает следующую пачку изменений с сайта.
 * Порядок важен: сначала зеркало, потом подтверждения — иначе на миг показался бы старый набор без правки.
 */
export async function exchangeWithAgent(state: AgentSkinState[], acks: AgentSkinAck[]) {
  const now = new Date().toISOString();
  if (state.length) {
    const rows = state.map((s) => ({ steam_id: s.steam_id, data: parseLoadout(s.data), synced_at: now }));
    await db().from("player_skins").upsert(rows).throwOnError();
  }
  for (const ack of acks) {
    await db().from("skin_ops").update({ applied_at: now, error: ack.error ? String(ack.error).slice(0, 300) : null }).eq("id", ack.id).is("applied_at", null).throwOnError();
  }
  // без подписки раскраски не держатся: сразу у тех, чей набор только что изменился в игре (!skins), и изредка — у всех (подписка истекла)
  await enforceSkinSubscription(state.map((s) => s.steam_id)).catch(() => {});
  await enforceSkinSubscription().catch(() => {});
  // агент опрашивает сайт постоянно — заодно напоминаем тем, у кого подписка заканчивается
  await import("./premium-remind").then((m) => m.remindPremium()).catch((e) => console.error("premium remind", e));
  const { data } = await db().from("skin_ops").select("id, steam_id, op").is("applied_at", null).order("id").limit(200).throwOnError();
  // применённые давно — не нужны: история правок скинов нигде не показывается
  await db().from("skin_ops").delete().not("applied_at", "is", null).lt("applied_at", new Date(Date.now() - 24 * 3600_000).toISOString());
  return (data ?? []).map((r) => ({ id: r.id, steam_id: r.steam_id, op: r.op }));
}
