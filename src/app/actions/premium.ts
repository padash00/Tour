"use server";

import { revalidatePath } from "next/cache";
import { requirePlayer } from "@/lib/auth";
import { audit, notify } from "@/lib/audit";
import { isRateLimited } from "@/lib/data";
import { getT } from "@/lib/i18n/server";
import { PREMIUM_GIFT_DAYS, extendPremium, isPremium } from "@/lib/premium";
import { db } from "@/lib/supabase";
import type { ActionResult } from "@/components/forms";

const DAY = 86_400_000;

/** Игрок по тому, что ввёл даритель: ссылка на профиль, SteamID или ник. Несколько с одним ником — просим ссылку */
async function findRecipient(raw: string) {
  const steam = raw.match(/\b(\d{17})\b/)?.[1];
  const q = db().from("players").select("id, steam_id, nickname, premium_until, premium_days, is_banned");
  const { data } = steam ? await q.eq("steam_id", steam).limit(2) : await q.ilike("nickname", raw.replace(/[\\%_]/g, (c) => `\\${c}`)).limit(2);
  return data ?? [];
}

/**
 * Подарить дни своей подписки другому игроку: у дарителя срок уменьшается, у получателя — прибавляется.
 * Стаж (уровень) у дарителя не страдает: он считается по прожитым дням, а подаренные дни прожиты не были.
 */
export async function giftPremium(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const t = await getT();
  const me = await requirePlayer("/me/settings/premium");
  const days = Number(formData.get("days"));
  if (!(PREMIUM_GIFT_DAYS as readonly number[]).includes(days)) return { error: t("Выберите, сколько дней подарить") };
  const to = String(formData.get("to") ?? "").trim().slice(0, 120);
  if (!to) return { error: t("Укажите ник игрока или ссылку на его профиль") };

  const found = await findRecipient(to);
  if (found.length === 0) return { error: t("Игрок не найден. Проверьте ник или вставьте ссылку на его профиль") };
  if (found.length > 1) return { error: t("Игроков с таким ником несколько — вставьте ссылку на профиль нужного") };
  const friend = found[0];
  if (friend.id === me.id) return { error: t("Подарить подписку самому себе нельзя") };
  if (friend.is_banned) return { error: t("Этот игрок заблокирован — подарить ему подписку нельзя") };

  // свежие данные дарителя: срок мог измениться с момента входа
  const { data: giver } = await db().from("players").select("premium_until, premium_days").eq("id", me.id).maybeSingle();
  const left = giver && isPremium(giver.premium_until) ? new Date(giver.premium_until!).getTime() - Date.now() : 0;
  if (left < days * DAY) return { error: t("У вас осталось меньше {n} дней подписки — столько подарить не получится", { n: days }) };
  if (await isRateLimited(me.id, "premium.gift", 30)) return { error: t("Подарок только что отправлен — подождите полминуты") };

  // сначала списываем у дарителя — и только если его срок с момента чтения не менялся (два подарка разом не пройдут)
  const giverUntil = new Date(new Date(giver!.premium_until!).getTime() - days * DAY).toISOString();
  const { data: taken } = await db()
    .from("players")
    .update({ premium_until: giverUntil, premium_days: Math.max(0, giver!.premium_days - days) })
    .eq("id", me.id)
    .eq("premium_until", giver!.premium_until!)
    .select("id");
  if (!taken?.length) return { error: t("Не получилось — попробуйте ещё раз") };

  const friendUntil = extendPremium(friend.premium_until, days);
  let q = db().from("players").update({ premium_until: friendUntil, premium_days: friend.premium_days + days }).eq("id", friend.id);
  q = friend.premium_until ? q.eq("premium_until", friend.premium_until) : q.is("premium_until", null);
  const { data: given } = await q.select("id");
  if (!given?.length) {
    // получателю не записалось (его срок как раз менял админ) — возвращаем дни дарителю
    await db().from("players").update({ premium_until: giver!.premium_until, premium_days: giver!.premium_days }).eq("id", me.id).eq("premium_until", giverUntil);
    return { error: t("Не получилось — попробуйте ещё раз") };
  }

  await audit(me.id, "premium.gift", { type: "player", id: friend.id }, { days, giver_from: giver!.premium_until, giver_to: giverUntil, friend_from: friend.premium_until, friend_to: friendUntil });
  await notify([friend.id], `Вам подарили подписку PLUS на ${days} дней`, `${me.nickname} поделился своей подпиской. Она уже действует: хайлайты, разбор игры и раскраски открыты.`, "/me/settings/premium").catch(() => {});
  revalidatePath("/me/settings/premium");
  revalidatePath(`/players/${friend.steam_id}`);
  revalidatePath(`/players/${me.steam_id}`);
  return { success: t("Подарено: {n} дней подписки игроку {name}", { n: days, name: friend.nickname }) };
}
