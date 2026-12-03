"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentPlayer, requireAdmin, requirePlayer } from "@/lib/auth";
import { safeNext } from "@/lib/redirect";
import { uploadAvatar } from "@/lib/avatar";
import { audit } from "@/lib/audit";
import { isAdmin } from "@/lib/admin";
import { isRateLimited } from "@/lib/data";
import { fetchFaceitBySteamId } from "@/lib/faceit";
import { NICK_COOLDOWN_DAYS, checkNick, nickCooldownLeft, nickKey, tempNick } from "@/lib/nick";
import { PREMIUM_MAX_DAYS, extendPremium, isPremium } from "@/lib/premium";
import { fetchSteamProfile } from "@/lib/steam";
import { db } from "@/lib/supabase";
import { markLoginRefreshed } from "@/lib/profile-sync";
import { getT } from "@/lib/i18n/server";
import type { ActionResult } from "@/components/forms";

export async function refreshProfile(): Promise<ActionResult> {
  const t = await getT();
  const player = await requirePlayer();
  // каждый вызов ходит во внешние Steam/FACEIT API — не чаще раза в 15 секунд
  if (!isAdmin(player) && (await isRateLimited(player.id, "profile.refresh", 15))) return { error: t("Профиль только что обновлялся — подождите немного") };
  await audit(player.id, "profile.refresh");
  const [profile, faceit] = await Promise.all([
    fetchSteamProfile(player.steam_id),
    fetchFaceitBySteamId(player.steam_id),
  ]);
  const now = new Date().toISOString();
  await db()
    .from("players")
    .update({
      // ник и аватар на сайте свои — отсюда берём только справку
      ...(profile.ok && { steam_nickname: profile.nickname }),
      ...(faceit && {
        faceit_id: faceit.id,
        faceit_nickname: faceit.nickname,
        faceit_level: faceit.level,
        faceit_elo: faceit.elo,
        faceit_updated_at: now,
      }),
    })
    .eq("id", player.id);
  if (profile.ok || faceit) await markLoginRefreshed(player.id);
  revalidatePath("/me");
  revalidatePath(`/players/${player.steam_id}`);
  if (!profile.ok) return { error: t("Steam не ответил — попробуйте позже") };
  return faceit ? { success: t("Профиль и FACEIT обновлены") } : { success: t("Профиль Steam обновлён. FACEIT-профиль не найден.") };
}

/** Занят ли ник другим игроком: сравниваем «сжатые» ключи с основным ником и ником FACEIT каждого */
async function nickTaken(key: string, exceptId: string): Promise<boolean> {
  const { data } = await db().from("players").select("id, nickname, faceit_nickname").neq("id", exceptId).limit(10000);
  return (data ?? []).some((p) => nickKey(p.nickname) === key || (!!p.faceit_nickname && nickKey(p.faceit_nickname) === key));
}

/** Игрок ставит свой ник: он заменяет ник из FACEIT и Steam везде на сайте */
export async function setNickname(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const t = await getT();
  // не requirePlayer: он отправляет игрока без ника на страницу выбора ника, а это действие с неё и вызывается
  const player = await getCurrentPlayer();
  if (!player) return { error: t("Войдите на сайт") };
  const first = player.nick_pending;
  // администратору сроки и частота не мешают: он проверяет платформу на себе
  const admin = isAdmin(player);
  const check = checkNick(String(formData.get("nickname") ?? ""), { admin });
  if (!check.ok) return { error: t(check.error) };
  if (!first && check.nick === player.nickname && player.custom_nickname) return { error: t("Это и есть ваш ник") };
  const left = admin ? 0 : nickCooldownLeft(player.nickname_changed_at);
  if (left) return { error: t("Ник можно менять раз в {n} дней. Осталось дней: {left}", { n: NICK_COOLDOWN_DAYS, left }) };
  if (!admin && (await isRateLimited(player.id, "nick.change", 5))) return { error: t("Слишком часто — подождите немного") };
  if (await nickTaken(check.key, player.id)) return { error: t("Этот ник уже занят — выберите другой") };
  const { error } = await db()
    .from("players")
    // первый выбор ника срок следующей смены не запускает
    .update({ custom_nickname: check.nick, custom_nickname_key: check.key, nickname: check.nick, nick_pending: false, nickname_changed_at: first || admin ? null : new Date().toISOString() })
    .eq("id", player.id);
  // два игрока одновременно выбрали один ник — второго останавливает уникальный индекс
  if (error) return { error: error.code === "23505" ? t("Этот ник уже занят — выберите другой") : t("Не удалось сохранить ник") };
  await audit(player.id, "nick.change", { type: "player", id: player.id }, { from: player.nickname, to: check.nick });
  revalidatePath("/me");
  revalidatePath("/me/profile");
  revalidatePath(`/players/${player.steam_id}`);
  if (first) redirect(safeNext(String(formData.get("next") ?? "") || null));
  return { success: t("Ник изменён: {name}", { name: check.nick }) };
}

/** Админ ставит игроку ник без ограничения по сроку; пустое значение — вернуть ник с FACEIT/Steam */
export async function adminSetNickname(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("playerId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Игрок не найден" };
  const { data: target } = await db().from("players").select("id, steam_id, nickname, custom_nickname, steam_nickname, faceit_nickname").eq("id", id).maybeSingle();
  if (!target) return { error: "Игрок не найден" };
  const raw = String(formData.get("nickname") ?? "").trim();
  if (!raw) {
    const back = tempNick(target.steam_id);
    if (target.nickname === back) return { error: "У игрока уже временный ник — сбрасывать нечего" };
    // ник из Steam и FACEIT не подставляем: игрок придумает новый при следующем заходе, срок смены сбрасываем
    await db().from("players").update({ custom_nickname: null, custom_nickname_key: null, nickname: back, nickname_changed_at: null, nick_pending: true }).eq("id", id);
    await audit(admin.id, "nick.reset", { type: "player", id }, { from: target.nickname, to: back });
    revalidatePath(`/players/${target.steam_id}`);
    revalidatePath(`/admin/players/${id}/profile`);
    return { success: `Ник сброшен: ${back}` };
  }
  const check = checkNick(raw, { admin: true });
  if (!check.ok) return { error: check.error };
  if (await nickTaken(check.key, id)) return { error: "Этот ник уже занят другим игроком" };
  const { error } = await db().from("players").update({ custom_nickname: check.nick, custom_nickname_key: check.key, nickname: check.nick }).eq("id", id);
  if (error) return { error: error.code === "23505" ? "Этот ник уже занят другим игроком" : "Не удалось сохранить ник" };
  await audit(admin.id, "nick.set", { type: "player", id }, { from: target.nickname, to: check.nick });
  revalidatePath(`/players/${target.steam_id}`);
  revalidatePath(`/admin/players/${id}/profile`);
  return { success: `Ник изменён: ${check.nick}` };
}

/** Игрок ставит свой аватар: картинка с платформы, из Steam и FACEIT она не берётся */
export async function setAvatar(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const t = await getT();
  const player = await requirePlayer();
  if (player.is_banned) return { error: t("Профиль заблокирован") };
  if (!isAdmin(player) && (await isRateLimited(player.id, "avatar.change", 10))) return { error: t("Слишком часто — подождите немного") };
  const up = await uploadAvatar(player.id, formData.get("avatar") as File | null);
  if ("error" in up) return { error: t(up.error) };
  const { error } = await db().from("players").update({ avatar_url: up.url }).eq("id", player.id);
  if (error) return { error: t("Не удалось сохранить аватар") };
  await audit(player.id, "avatar.change", { type: "player", id: player.id });
  revalidatePath(`/players/${player.steam_id}`);
  return { success: t("Аватар обновлён") };
}

/** Убрать аватар: свой — игрок, чужой — админ (playerId в форме). Останется заглушка с первой буквой ника */
export async function removeAvatar(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const t = await getT();
  const other = String(formData.get("playerId") ?? "");
  const actor = other ? await requireAdmin() : await requirePlayer();
  const id = other || actor.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: t("Игрок не найден") };
  const { data: target } = await db().from("players").select("id, steam_id, avatar_url").eq("id", id).maybeSingle();
  if (!target) return { error: t("Игрок не найден") };
  if (!target.avatar_url) return { error: t("Аватара нет — убирать нечего") };
  await db().from("players").update({ avatar_url: null }).eq("id", id);
  await audit(actor.id, other ? "avatar.reset" : "avatar.remove", { type: "player", id });
  revalidatePath(`/players/${target.steam_id}`);
  revalidatePath(`/admin/players/${id}/profile`);
  return { success: t("Аватар убран") };
}

/** Подписка: админ выдаёт или продлевает на срок, days=0 — снимает. Оплаты на сайте пока нет, деньги принимает клуб. */
export async function adminSetPremium(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("playerId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Игрок не найден" };
  // срок: готовая кнопка, свой в поле «дней» или 0 — снять
  const raw = String(formData.get("days") ?? "");
  const days = Number(raw === "custom" ? formData.get("custom") : raw);
  if (!Number.isInteger(days) || days < 0 || days > PREMIUM_MAX_DAYS || (raw === "custom" && days === 0)) return { error: `Укажите срок от 1 до ${PREMIUM_MAX_DAYS} дней` };
  const { data: target } = await db().from("players").select("id, steam_id, premium_until, premium_days").eq("id", id).maybeSingle();
  if (!target) return { error: "Игрок не найден" };
  if (days === 0 && !isPremium(target.premium_until)) return { error: "Подписки у игрока нет — снимать нечего" };
  const until = days === 0 ? null : extendPremium(target.premium_until, days);
  // стаж: выданные дни прибавляются; при снятии неиспользованный остаток из стажа вычитается
  const left = isPremium(target.premium_until) ? Math.ceil((new Date(target.premium_until!).getTime() - Date.now()) / 86_400_000) : 0;
  const total = days === 0 ? Math.max(0, target.premium_days - left) : target.premium_days + days;
  const { error } = await db().from("players").update({ premium_until: until, premium_days: total }).eq("id", id);
  if (error) return { error: "Не удалось сохранить подписку" };
  await audit(admin.id, days === 0 ? "premium.revoke" : "premium.grant", { type: "player", id }, { days, from: target.premium_until, to: until });
  revalidatePath(`/players/${target.steam_id}`);
  revalidatePath(`/admin/players/${id}/profile`);
  revalidatePath("/admin/premium");
  return { success: until ? `Подписка действует до ${new Date(until).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Almaty" })}` : "Подписка снята" };
}

export async function markNotificationsRead(): Promise<ActionResult> {
  const player = await requirePlayer();
  await db().from("notifications").update({ read_at: new Date().toISOString() }).eq("player_id", player.id).is("read_at", null);
  // только страница уведомлений этого игрока — не сбрасывать кэш всего сайта
  revalidatePath("/notifications");
  return null;
}

/** Отметить прочитанным одно уведомление — только своё (по player_id текущего игрока) */
export async function markNotificationRead(id: string): Promise<ActionResult> {
  const t = await getT();
  const player = await requirePlayer();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: t("Уведомление не найдено") };
  await db().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id).eq("player_id", player.id).is("read_at", null);
  return null;
}
