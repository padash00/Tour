"use server";

import { redirect } from "next/navigation";
import { getCurrentPlayer } from "@/lib/auth";
import { confirmLogin } from "@/lib/guard";
import { destroySession } from "@/lib/session";

/** «Продолжить как …»: F16 Guard на ПК игрока входит в его аккаунт */
export async function guardLoginAction(code: string): Promise<{ ok: true } | { error: string }> {
  const player = await getCurrentPlayer();
  if (!player) return { error: "Войдите через Steam" };
  if (player.is_banned) return { error: "Аккаунт заблокирован" };
  const problem = await confirmLogin(code, player.id);
  return problem ? { error: problem } : { ok: true };
}

/** «Войти с другого аккаунта»: выйти на сайте и сразу войти через Steam, вернувшись на эту же страницу входа */
export async function guardOtherAccountAction(code: string) {
  await destroySession();
  const next = `/guard/login?code=${encodeURIComponent(code.replace(/[^A-Za-z0-9]/g, "").slice(0, 8))}`;
  redirect(`/api/auth/steam?next=${encodeURIComponent(next)}`);
}
