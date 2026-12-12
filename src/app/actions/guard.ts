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

/** Апелляция на бан F16 Guard: игрок пишет, почему бан — ошибка. Админам — сообщение в Telegram */
export async function guardAppealAction(_prev: { error?: string; success?: string } | null, formData: FormData): Promise<{ error?: string; success?: string }> {
  const player = await getCurrentPlayer();
  if (!player) return { error: "Войдите через Steam" };
  const { createAppeal } = await import("@/lib/guard-appeals");
  const r = await createAppeal(player.id, String(formData.get("text") ?? ""));
  if ("error" in r) return { error: r.error };
  const [{ db }, { notifyTelegram }, { audit }, { revalidatePath }] = await Promise.all([import("@/lib/supabase"), import("@/lib/telegram"), import("@/lib/audit"), import("next/cache")]);
  const { data: admins } = await db().from("players").select("id").eq("is_admin", true);
  await notifyTelegram((admins ?? []).map((a) => a.id), `Апелляция на бан: ${player.nickname}`, "Игрок оспаривает бан F16 Guard", "/admin/guard/appeals").catch(() => {});
  await audit(player.id, "guard.appeal", { type: "guard_appeal", id: String(r.id) });
  revalidatePath("/guard");
  return { success: "Апелляция отправлена. Администратор ответит здесь и в уведомлениях" };
}
