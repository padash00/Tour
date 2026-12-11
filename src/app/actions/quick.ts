"use server";

import { getCurrentPlayer } from "@/lib/auth";
import { acceptMatch, joinQueue, leaveQueue } from "@/lib/quick";

/** «Быстрая игра»: встать в поиск, выйти, принять или отказаться от найденной игры */
export async function quickJoin(): Promise<{ error?: string }> {
  const p = await getCurrentPlayer();
  if (!p) return { error: "Войдите через Steam" };
  const error = await joinQueue(p);
  return error ? { error } : {};
}

export async function quickLeave(): Promise<{ error?: string }> {
  const p = await getCurrentPlayer();
  if (!p) return { error: "Войдите через Steam" };
  await leaveQueue(p);
  return {};
}

export async function quickAccept(matchId: string, yes: boolean): Promise<{ error?: string }> {
  const p = await getCurrentPlayer();
  if (!p) return { error: "Войдите через Steam" };
  if (typeof matchId !== "string" || !/^[0-9a-f-]{36}$/i.test(matchId)) return { error: "Игра уже недоступна" };
  const error = await acceptMatch(p, matchId, yes === true);
  return error ? { error } : {};
}
