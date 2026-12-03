import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { db } from "./supabase";
import { isAdmin } from "./admin";
import { readSession } from "./session";
import type { Player } from "./types";

export const getCurrentPlayer = cache(async (): Promise<Player | null> => {
  const session = await readSession();
  if (!session) return null;
  const { data } = await db().from("players").select("*").eq("id", session.playerId).maybeSingle();
  return (data as Player | null) ?? null;
});

export { isAdmin };

export async function requirePlayer(next = "/me"): Promise<Player> {
  const player = await getCurrentPlayer();
  if (!player) redirect(`/login?next=${encodeURIComponent(next)}`);
  // новый игрок сначала придумывает ник — до этого разделы для вошедших закрыты
  if (player.nick_pending) redirect(`/welcome?next=${encodeURIComponent(next)}`);
  return player;
}

export async function requireAdmin(next = "/admin"): Promise<Player> {
  const player = await requirePlayer(next.startsWith("/admin") ? next : "/admin");
  if (!isAdmin(player)) redirect("/");
  return player;
}
