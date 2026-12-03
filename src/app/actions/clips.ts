"use server";

import { getCurrentPlayer } from "@/lib/auth";
import { markClipsSeen } from "@/lib/allstar";

/** Игрок закрыл плашку «Новый хайлайт» или открыл клип */
export async function clipsSeen() {
  const player = await getCurrentPlayer();
  if (player) await markClipsSeen(player.id).catch(() => {});
}
