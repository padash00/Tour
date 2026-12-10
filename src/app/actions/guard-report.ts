"use server";

import { getCurrentPlayer } from "@/lib/auth";
import { guardAlert } from "@/lib/guard";
import { getT } from "@/lib/i18n/server";
import { getLobbyByCode } from "@/lib/lobby";
import { db } from "@/lib/supabase";

/**
 * Жалоба на читера из комнаты лобби: кто, в каком раунде, что видно. Пожаловаться можно на участника той же комнаты,
 * один раз на игрока за лобби и не больше 10 жалоб в сутки. Жалобы разных игроков поднимают его счёт в пульте «Античит».
 */
export async function reportCheaterAction(code: string, playerId: string, round: number | null, note: string): Promise<{ ok?: true; error?: string }> {
  const t = await getT();
  const me = await getCurrentPlayer();
  if (!me) return { error: t("Войдите, чтобы пожаловаться") };
  if (!/^[0-9a-f-]{36}$/.test(playerId) || playerId === me.id) return { error: t("Выберите игрока") };
  const lobby = await getLobbyByCode(code);
  if (!lobby) return { error: t("Лобби не найдено или закрыто") };
  const { data: members } = await db().from("lobby_members").select("player_id").eq("lobby_id", lobby.id).in("player_id", [me.id, playerId]);
  const ids = new Set((members ?? []).map((m) => m.player_id));
  if (!ids.has(me.id)) return { error: t("Пожаловаться могут только участники этой комнаты") };
  if (!ids.has(playerId)) return { error: t("Этого игрока нет в комнате") };
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count } = await db().from("guard_reports").select("id", { count: "exact", head: true }).eq("reporter_id", me.id).gte("created_at", since);
  if ((count ?? 0) >= 10) return { error: t("Не больше 10 жалоб в сутки") };
  const r = round != null && Number.isInteger(round) && round > 0 && round < 100 ? round : null;
  const text = note.trim().slice(0, 300) || null;
  const { error } = await db().from("guard_reports").insert({ reporter_id: me.id, player_id: playerId, lobby_code: lobby.code, round: r, note: text });
  if (error) return { error: error.code === "23505" ? t("Вы уже жаловались на этого игрока в этой комнате") : t("Не сохранилось") };
  const { data: p } = await db().from("players").select("steam_id").eq("id", playerId).maybeSingle();
  void guardAlert(playerId, p?.steam_id ?? null, "report", `Жалоба от ${me.nickname}: лобби ${lobby.code}${r ? `, раунд ${r}` : ""}${text ? ` — ${text}` : ""}`);
  return { ok: true };
}
