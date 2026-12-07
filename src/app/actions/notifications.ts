"use server";

import { getCurrentPlayer } from "@/lib/auth";
import { db } from "@/lib/supabase";
import type { Notification } from "@/lib/types";

/** Последние уведомления того, кто вошёл, — для панели колокольчика */
export async function myNotifications(): Promise<Notification[]> {
  const player = await getCurrentPlayer();
  if (!player) return [];
  const { data, error } = await db().from("notifications").select("*").eq("player_id", player.id).order("created_at", { ascending: false }).limit(60);
  if (error) throw new Error("Не удалось загрузить уведомления", { cause: error });
  return data ?? [];
}
