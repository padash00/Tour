"use server";

import { getCurrentPlayer } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";
import { getVoiceLink, linkVoice, readVoiceToken, unlinkVoice } from "@/lib/voice";
import type { ActionResult } from "@/components/forms";
import { revalidatePath } from "next/cache";

/** Подтверждение привязки: подключение TeamSpeak из ссылки бота — к профилю вошедшего игрока */
export async function confirmVoiceLink(token: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const t = await getT();
  const player = await getCurrentPlayer();
  if (!player) return { ok: false, error: t("Сначала войдите через Steam") };
  if (player.is_banned) return { ok: false, error: t("Профиль заблокирован") };
  const link = readVoiceToken(token);
  if (!link) return { ok: false, error: t("Ссылка устарела. Зайдите в канал «Привязка» ещё раз — бот пришлёт новую.") };
  if (!(await linkVoice(player.id, link.uid, ""))) return { ok: false, error: t("Не удалось сохранить привязку. Попробуйте через минуту.") };
  return { ok: true };
}

/** Игрок сам снимает привязку TeamSpeak со своего профиля; после этого можно привязаться заново, в том числе с другого ПК */
export async function removeVoiceLink(): Promise<ActionResult> {
  const t = await getT();
  const player = await getCurrentPlayer();
  if (!player) return { error: t("Сначала войдите через Steam") };
  await unlinkVoice({ playerId: player.id });
  if (await getVoiceLink(player.id)) return { error: t("Не получилось отвязать. Попробуйте через минуту.") };
  revalidatePath("/me/settings/links");
  return { success: t("TeamSpeak отвязан. Чтобы привязать заново, зайдите в канал «Привязка».") };
}
