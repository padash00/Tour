import "server-only";
import { unbanHardware } from "./guard-admin";
import { forgetDevice } from "./guard";
import { db } from "./supabase";

/**
 * Апелляции на бан F16 Guard. Игрок с баном (аккаунт заблокирован вердиктом «Бан» или ПК заблокирован) пишет, почему это
 * ошибка. Одна открытая апелляция; после отказа — новая не раньше чем через APPEAL_COOLDOWN_DAYS. Решает человек:
 * «Снять бан» снимает блокировку аккаунта и ПК игрока (только его, не общие ПК клуба), «Оставить бан» — с ответом.
 */
export const APPEAL_MIN = 20;
export const APPEAL_MAX = 1500;
export const APPEAL_COOLDOWN_DAYS = 7;

export type Appeal = { id: number; player_id: string; text: string; status: "open" | "accepted" | "rejected"; answer: string | null; decided_at: string | null; created_at: string };

/** Почему игрок в бане: вердикт разбора или бан ПК. null — бана нет */
export async function banInfo(playerId: string): Promise<{ account: boolean; devices: number; reason: string | null } | null> {
  const [{ data: p }, { data: devs }, { data: review }] = await Promise.all([
    db().from("players").select("is_banned").eq("id", playerId).maybeSingle(),
    db().from("guard_devices").select("id, ban_reason").eq("player_id", playerId).eq("banned", true),
    db().from("guard_reviews").select("verdict, note").eq("player_id", playerId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const account = !!p?.is_banned;
  const devices = devs?.length ?? 0;
  if (!account && !devices) return null;
  const reason = (review?.verdict === "ban" ? review.note : null) ?? devs?.[0]?.ban_reason ?? null;
  return { account, devices, reason };
}

export async function myAppeals(playerId: string): Promise<Appeal[]> {
  const { data } = await db().from("guard_appeals").select("id, player_id, text, status, answer, decided_at, created_at").eq("player_id", playerId).order("created_at", { ascending: false }).limit(10);
  return (data ?? []) as Appeal[];
}

/** Можно ли подать сейчас: нет открытой и после отказа прошло APPEAL_COOLDOWN_DAYS */
export function canAppeal(list: Appeal[]): { ok: true } | { ok: false; why: string } {
  if (list.some((a) => a.status === "open")) return { ok: false, why: "Апелляция уже на рассмотрении" };
  const last = list.find((a) => a.status === "rejected");
  if (last?.decided_at) {
    const next = Date.parse(last.decided_at) + APPEAL_COOLDOWN_DAYS * 86_400_000;
    if (next > Date.now()) return { ok: false, why: `Новую апелляцию можно подать после ${new Date(next).toLocaleDateString("ru-RU")}` };
  }
  return { ok: true };
}

export async function createAppeal(playerId: string, raw: string): Promise<{ id: number } | { error: string }> {
  const text = raw.trim().replace(/\s+\n/g, "\n").slice(0, APPEAL_MAX);
  if (text.length < APPEAL_MIN) return { error: `Опишите подробнее — хотя бы ${APPEAL_MIN} символов` };
  if (!(await banInfo(playerId))) return { error: "У вас нет бана" };
  const can = canAppeal(await myAppeals(playerId));
  if (!can.ok) return { error: can.why };
  const { data, error } = await db().from("guard_appeals").insert({ player_id: playerId, text }).select("id").single();
  if (error || !data) return { error: "Не сохранилось, попробуйте ещё раз" };
  return { id: data.id };
}

/** Решение по апелляции. accept — снять бан аккаунта и ПК игрока; ответ игроку обязателен при отказе */
export async function decideAppeal(id: number, admin: { id: string; nickname: string }, accept: boolean, answerRaw: string): Promise<{ player: string } | { error: string }> {
  const answer = answerRaw.trim().slice(0, 1000);
  if (!accept && answer.length < 5) return { error: "Напишите игроку, почему бан остаётся" };
  const { data: a } = await db().from("guard_appeals").select("id, player_id, status").eq("id", id).maybeSingle();
  if (!a) return { error: "Нет такой апелляции" };
  if (a.status !== "open") return { error: "Уже решена" };
  const { data: upd } = await db()
    .from("guard_appeals")
    .update({ status: accept ? "accepted" : "rejected", answer: answer || null, decided_by: admin.id, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "open")
    .select("id");
  if (!upd?.length) return { error: "Уже решена" };
  if (accept) {
    await db().from("players").update({ is_banned: false }).eq("id", a.player_id);
    // ПК игрока: снимаем бан по железу только с его устройств (бан общего ПК клуба снимается отдельно в карточке)
    const { data: devs } = await db().from("guard_devices").select("id, fingerprint").eq("player_id", a.player_id).eq("banned", true);
    for (const fp of new Set((devs ?? []).map((d) => d.fingerprint).filter((x): x is string => !!x))) await unbanHardware(fp, `${admin.nickname} (апелляция)`);
    for (const d of devs ?? []) forgetDevice(d.id);
    // аккаунт перечитается при следующей отметке Guard (кэш аккаунтов — 2 минуты)
    const g = (globalThis as { __f16Guard?: { accounts: Map<string, unknown> } }).__f16Guard;
    g?.accounts.delete(a.player_id);
    await db().from("guard_reviews").insert({ player_id: a.player_id, verdict: "clean", note: `апелляция принята${answer ? `: ${answer}` : ""}`.slice(0, 300), by_id: admin.id });
  }
  return { player: a.player_id };
}

export async function appealsForAdmin(limit = 60) {
  const { data } = await db().from("guard_appeals").select("id, player_id, text, status, answer, decided_by, decided_at, created_at").order("created_at", { ascending: false }).limit(limit);
  const rows = (data ?? []) as (Appeal & { decided_by: string | null })[];
  const ids = [...new Set(rows.flatMap((r) => [r.player_id, r.decided_by]).filter((x): x is string => !!x))];
  const { data: pl } = ids.length ? await db().from("players").select("id, nickname, avatar_url").in("id", ids) : { data: [] };
  const by = new Map((pl ?? []).map((p) => [p.id, p]));
  const infos = new Map<string, Awaited<ReturnType<typeof banInfo>>>();
  for (const pid of new Set(rows.filter((r) => r.status === "open").map((r) => r.player_id))) infos.set(pid, await banInfo(pid));
  // открытые — первыми, по очереди подачи
  const open = rows.filter((r) => r.status === "open").sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at));
  const done = rows.filter((r) => r.status !== "open");
  return [...open, ...done].map((r) => ({ ...r, player: by.get(r.player_id) ?? null, judge: r.decided_by ? (by.get(r.decided_by) ?? null) : null, ban: infos.get(r.player_id) ?? null }));
}

export async function openAppealsCount() {
  const { count } = await db().from("guard_appeals").select("id", { count: "exact", head: true }).eq("status", "open");
  return count ?? 0;
}
