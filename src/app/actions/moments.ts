"use server";

import { isAdmin, requirePlayer } from "@/lib/auth";
import { isRateLimited } from "@/lib/data";
import { getT } from "@/lib/i18n/server";
import { momentSession, startMoment, type MomentSession, type MomentWish } from "@/lib/moments";

export async function playMoment(wish: MomentWish): Promise<{ ok?: true; error?: string }> {
  const t = await getT();
  const player = await requirePlayer("/moments");
  const clean: MomentWish | null = !wish || typeof wish !== "object" ? null : "train" in wish ? (/^[a-z0-9_]{1,40}$/.test(String(wish.train)) ? { train: String(wish.train) } : null) : "warmup" in wish ? (/^[a-z0-9_]{1,40}$/.test(String(wish.warmup)) ? { warmup: String(wish.warmup) } : null) : /^[0-9a-f-]{36}$/i.test(String(wish.analysis)) && Number.isInteger(wish.round) ? { analysis: wish.analysis, round: wish.round, ...(wish.fork === true && { fork: true as const }) } : null;
  if (!clean) return { error: t("Момент не найден — обновите страницу") };
  // тренировка пока на доработке: запускает только администратор (решение владельца 09.12.2026)
  if ("train" in clean && !isAdmin(player)) return { error: t("Момент не найден — обновите страницу") };
  if (await isRateLimited(player.id, "moment.play", 10)) return { error: t("Слишком часто — попробуйте через пару секунд") };
  const why = await startMoment(player, clean);
  if (!why) return { ok: true };
  return {
    error: {
      missing: t("Момент не найден — обновите страницу"),
      offline: t("Серверы сейчас недоступны — попробуйте позже"),
      busy: t("Все серверы для моментов заняты — попробуйте через несколько минут"),
      games: t("Сейчас идёт много матчей — моменты откроются, когда они закончатся"),
    }[why],
  };
}

export async function myMomentSession(): Promise<MomentSession | null> {
  const player = await requirePlayer("/moments");
  return momentSession(player.id);
}
