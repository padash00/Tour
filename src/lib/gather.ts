import "server-only";
import { randomBytes } from "node:crypto";
import { audit } from "./audit";
import { isAdmin } from "./admin";
import { LEVELS, entryName, isLevel, layoutOf, levelTitle, placeOf, promoted, renderPost, type Entry, type GatherInfo, type Layout, type Level } from "./gather-core";
import { db } from "./supabase";
import { SITE_URL, telegramConfig, telegramGroup, tgCall, tgEscape, tgSend } from "./telegram";
import type { TgCallback, TgMessage, TgUser } from "./tg-moderation";
import type { Player } from "./types";

/*
 * «Сбор»: запись на микс кнопкой в Telegram. Пост со списком ведёт бот: игрок жмёт «Записаться» и встаёт
 * в свой уровень (или в резерв уровня), «Точно буду» ставит ☑️, чек об оплате уходит организатору — он ставит ✅.
 * Правит список организатор сбора и администратор сайта (страница /sbor). Куда публиковать — app_settings
 * TELEGRAM_GATHER_CHAT / TELEGRAM_GATHER_THREAD (команда /sborhere в нужном чате), иначе общий чат игроков.
 */

export type GatherRow = {
  id: number;
  title: string;
  starts_text: string;
  organizer_id: string;
  fee: number;
  pay_note: string;
  per_level: number;
  status: "open" | "locked" | "closed";
  chat_id: number | null;
  thread_id: number | null;
  message_id: number | null;
  created_at: string;
};

export type Loaded = { row: GatherRow; info: GatherInfo; entries: Entry[]; layout: Layout };

const tgName = (u: TgUser) => [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || (u.username ? `@${u.username}` : `id${u.id}`);

export async function loadGather(id: number): Promise<Loaded | null> {
  const { data: row } = await db().from("gathers").select("*").eq("id", id).maybeSingle();
  if (!row) return null;
  const { data: raw } = await db().from("gather_entries").select("*").eq("gather_id", id).order("sort_at", { ascending: true });
  const ids = [...new Set([row.organizer_id, ...(raw ?? []).map((e) => e.player_id).filter((v): v is string => !!v)])];
  const { data: players } = await db().from("players").select("id, nickname").in("id", ids);
  const nick = new Map((players ?? []).map((p) => [p.id, p.nickname]));
  const entries: Entry[] = (raw ?? []).map((e) => ({
    id: e.id,
    tg_user_id: e.tg_user_id,
    tg_name: e.tg_name,
    player_id: e.player_id,
    nickname: e.player_id ? (nick.get(e.player_id) ?? null) : null,
    level: isLevel(e.level) ? e.level : null,
    confirmed: e.confirmed,
    paid: e.paid,
    sort_at: e.sort_at,
  }));
  const g = row as GatherRow;
  const info: GatherInfo = { id: g.id, title: g.title, starts_text: g.starts_text, organizer: nick.get(g.organizer_id) ?? "—", fee: g.fee, pay_note: g.pay_note, per_level: g.per_level, status: g.status };
  return { row: g, info, entries, layout: layoutOf(g.per_level, entries) };
}

/** Куда бот публикует сборы: отдельный чат или канал, иначе общий чат игроков */
export async function gatherTarget(): Promise<{ chat: number | null; thread: number | null; title: string }> {
  const { data } = await db().from("app_settings").select("key, value").in("key", ["TELEGRAM_GATHER_CHAT", "TELEGRAM_GATHER_THREAD", "TELEGRAM_GATHER_TITLE"]);
  const m = new Map((data ?? []).map((r) => [r.key, String(r.value ?? "")]));
  const chat = Number(m.get("TELEGRAM_GATHER_CHAT") || "");
  if (Number.isFinite(chat) && chat !== 0) return { chat, thread: Number(m.get("TELEGRAM_GATHER_THREAD") || "") || null, title: m.get("TELEGRAM_GATHER_TITLE") || "" };
  const group = await telegramGroup();
  return { chat: group.id, thread: null, title: group.title };
}

function keyboard(g: GatherInfo, bot: string) {
  if (g.status === "closed") return { inline_keyboard: [] };
  const rows: { text: string; callback_data?: string; url?: string }[][] = [];
  if (g.status === "open") rows.push([{ text: "✋ Записаться", callback_data: `g:${g.id}:in` }]);
  rows.push([
    { text: "☑️ Точно буду", callback_data: `g:${g.id}:ok` },
    { text: "❌ Не смогу", callback_data: `g:${g.id}:out` },
  ]);
  if (g.fee > 0 && bot) rows.push([{ text: "💸 Оплатил — отправить чек", url: `https://t.me/${bot}?start=gpay_${g.id}` }]);
  return { inline_keyboard: rows };
}

/** Первая публикация поста в чат сборов */
export async function publishGather(id: number): Promise<string | null> {
  const cfg = await telegramConfig();
  if (!cfg.token) return "Бот не подключён";
  const g = await loadGather(id);
  if (!g) return "Сбор не найден";
  const target = await gatherTarget();
  if (!target.chat) return "Не выбран чат для сборов: напишите /sborhere в нужном чате или добавьте бота администратором в канал";
  const r = await tgCall<{ message_id: number }>(cfg.token, "sendMessage", {
    chat_id: target.chat,
    ...(target.thread ? { message_thread_id: target.thread } : {}),
    text: renderPost(g.info, g.entries),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: keyboard(g.info, cfg.username),
  });
  if (!r.ok || !r.result) return `Telegram не принял пост: ${r.description ?? "ошибка"}`;
  await db().from("gathers").update({ chat_id: target.chat, thread_id: target.thread, message_id: r.result.message_id }).eq("id", id);
  return null;
}

/** Обновить пост после любого изменения списка */
export async function refreshPost(id: number) {
  const cfg = await telegramConfig();
  const g = await loadGather(id);
  if (!cfg.token || !g?.row.chat_id || !g.row.message_id) return g;
  const r = await tgCall(cfg.token, "editMessageText", {
    chat_id: g.row.chat_id,
    message_id: g.row.message_id,
    text: renderPost(g.info, g.entries),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: keyboard(g.info, cfg.username),
  });
  if (!r.ok && !/not modified/i.test(r.description ?? "")) console.error("gather refresh", id, r.description);
  return g;
}

/** Личное сообщение по Telegram-id; игрок мог не запускать бота — тогда Telegram откажет, это не ошибка */
async function dm(tgUserId: number | null, html: string, button?: { text: string; url: string }) {
  if (!tgUserId) return false;
  const cfg = await telegramConfig();
  if (!cfg.token) return false;
  return (await tgSend(cfg.token, tgUserId, html, button)).ok;
}

async function organizerChat(playerId: string) {
  const { data } = await db().from("player_profiles").select("telegram_chat_id").eq("player_id", playerId).maybeSingle();
  return data?.telegram_chat_id ?? null;
}

/** После изменения списка: написать тем, кто поднялся из резерва в основу */
export async function afterChange(id: number, before: Layout | null) {
  const g = await refreshPost(id);
  if (!g || !before) return g;
  for (const e of promoted(before, g.layout)) {
    await dm(e.tg_user_id, `🔥 Освободилось место: вы в основном составе «<b>${tgEscape(g.info.title)}</b>»${g.info.starts_text ? ` (${tgEscape(g.info.starts_text)})` : ""}.\n\nЕсли не сможете — нажмите «Не смогу» под списком.`);
  }
  return g;
}

/** Организатору в личку: новичок без уровня — в какой уровень ставить */
async function askLevel(g: Loaded, entryId: number, name: string, username?: string) {
  const chat = await organizerChat(g.row.organizer_id);
  const cfg = await telegramConfig();
  if (!chat || !cfg.token) return;
  await tgCall(cfg.token, "sendMessage", {
    chat_id: chat,
    text: `Новый игрок в «<b>${tgEscape(g.info.title)}</b>»: <b>${tgEscape(name)}</b>${username ? ` (@${tgEscape(username)})` : ""}.\nВ какой уровень поставить?`,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [LEVELS.map((l) => ({ text: l === "cap" ? "Капитан" : l, callback_data: `gl:${entryId}:${l}` })), [{ text: "Убрать из списка", callback_data: `gl:${entryId}:x` }]] },
  });
}

export const placeText = (g: Loaded, entryId: number) => {
  const p = placeOf(g.layout, entryId);
  if (!p) return "";
  if (p.kind === "main") return `уровень ${p.level === "cap" ? "капитан" : p.level}, место ${p.n}`;
  if (p.kind === "reserve") return `резерв уровня ${p.level === "cap" ? "капитан" : p.level}, очередь ${p.n}`;
  return "уровень определит организатор";
};

export async function playerByTg(tgUserId: number) {
  const { data } = await db().from("player_profiles").select("player_id").eq("telegram_chat_id", tgUserId).maybeSingle();
  if (!data) return null;
  const { data: p } = await db().from("players").select("*").eq("id", data.player_id).maybeSingle();
  return (p as Player | null) ?? null;
}

/** Запись: возвращает текст для всплывающего ответа и признак «нужна привязка» */
export async function signUp(gatherId: number, user: TgUser): Promise<{ text: string; needLink?: boolean }> {
  const g = await loadGather(gatherId);
  if (!g || g.row.status === "closed") return { text: "Этот сбор уже завершён" };
  const mine = g.entries.find((e) => e.tg_user_id === user.id);
  if (mine) return { text: `Вы уже в списке: ${placeText(g, mine.id)}`, needLink: !mine.player_id };
  if (g.row.status !== "open") return { text: "Запись закрыта — напишите организатору" };
  const player = await playerByTg(user.id);
  if (player?.is_banned) return { text: "Аккаунт заблокирован на платформе" };
  // организатор уже вписал этого игрока вручную — строка становится его
  const manual = player ? g.entries.find((e) => e.player_id === player.id) : null;
  let entryId: number;
  if (manual) {
    await db().from("gather_entries").update({ tg_user_id: user.id, tg_name: tgName(user) }).eq("id", manual.id);
    entryId = manual.id;
  } else {
    const level = player && isLevel(player.mix_level) ? player.mix_level : null;
    const { data, error } = await db()
      .from("gather_entries")
      .insert({ gather_id: gatherId, tg_user_id: user.id, tg_name: tgName(user), player_id: player?.id ?? null, level })
      .select("id")
      .single();
    if (error || !data) return { text: error?.code === "23505" ? "Вы уже в списке" : "Не получилось записать — нажмите ещё раз" };
    entryId = data.id;
    if (!level) await askLevel(g, entryId, player?.nickname ?? tgName(user), user.username);
  }
  const after = await refreshPost(gatherId);
  const where = after ? placeText(after, entryId) : "";
  return { text: `Вы записаны${where ? `: ${where}` : ""}${player ? "" : ". Привяжите профиль платформы — бот пришлёт кнопку"}`, needLink: !player };
}

/** Одноразовая ссылка «войти и привязать Telegram» (30 минут) */
export async function loginLink(user: TgUser) {
  const token = randomBytes(18).toString("base64url");
  await db().from("telegram_login_tokens").delete().eq("tg_user_id", user.id);
  await db().from("telegram_login_tokens").insert({ token, tg_user_id: user.id, tg_username: user.username ?? null });
  return `${SITE_URL}/tg/link?t=${token}`;
}

/** Кнопки под постом сбора: «Записаться», «Точно буду», «Не смогу» */
export async function onGatherCallback(token: string, cb: TgCallback, bot: string): Promise<boolean> {
  const m = /^g:(\d+):(in|ok|out)$/.exec(cb.data ?? "");
  if (!m) return false;
  const id = Number(m[1]);
  const answer = (text: string, url?: string) => tgCall(token, "answerCallbackQuery", { callback_query_id: cb.id, ...(url ? { url } : { text, show_alert: true }) });
  if (m[2] === "in") {
    const r = await signUp(id, cb.from);
    // непривязанного ведём в личку с ботом: там кнопка «Войти» — и место за ним уже держится
    if (r.needLink && bot) await answer(r.text, `https://t.me/${bot}?start=g_${id}`);
    else await answer(r.text);
    return true;
  }
  const g = await loadGather(id);
  if (!g || g.row.status === "closed") {
    await answer("Этот сбор уже завершён");
    return true;
  }
  const mine = g.entries.find((e) => e.tg_user_id === cb.from.id);
  if (!mine) {
    await answer(g.row.status === "open" ? "Вас нет в списке — сначала нажмите «Записаться»" : "Вас нет в списке");
    return true;
  }
  if (m[2] === "ok") {
    if (!mine.confirmed) {
      await db().from("gather_entries").update({ confirmed: true }).eq("id", mine.id);
      await refreshPost(id);
    }
    await answer("Отмечено: вы точно играете ☑️");
    return true;
  }
  await db().from("gather_entries").delete().eq("id", mine.id);
  await afterChange(id, g.layout);
  // оплативший отказался — организатор должен узнать: взнос нужно вернуть или перенести
  if (mine.paid) await dm(await organizerChat(g.row.organizer_id), `⚠️ <b>${tgEscape(entryName(mine))}</b> отказался от «<b>${tgEscape(g.info.title)}</b>», а взнос у него был отмечен как оплаченный.`);
  await answer(mine.paid ? "Вы убраны из списка. Про взнос напишите организатору" : "Вы убраны из списка. Передумаете — запишитесь снова");
  return true;
}

/** Кто может править сбор: его организатор и администратор сайта */
export const canManage = (g: Pick<GatherRow, "organizer_id">, p: Player | null) => !!p && (g.organizer_id === p.id || isAdmin(p));
export const canCreate = (p: Player | null) => !!p && (p.is_organizer || isAdmin(p));

/**
 * Уровень игрока в сборе. Если в профиле уровня ещё нет — он запоминается там (чтобы не спрашивать каждый раз);
 * уже стоящий в профиле уровень меняет только администратор.
 */
export async function setEntryLevel(entryId: number, level: Level, by: Player) {
  const { data: e } = await db().from("gather_entries").select("id, gather_id, player_id, level").eq("id", entryId).maybeSingle();
  if (!e) return null;
  const before = await loadGather(e.gather_id);
  await db().from("gather_entries").update({ level, sort_at: new Date().toISOString() }).eq("id", entryId);
  if (e.player_id) {
    const { data: p } = await db().from("players").select("mix_level").eq("id", e.player_id).maybeSingle();
    if (!p?.mix_level || isAdmin(by)) await db().from("players").update({ mix_level: level }).eq("id", e.player_id);
  }
  return afterChange(e.gather_id, before?.layout ?? null);
}

/** Кнопки в личке организатора: уровень новичка (gl:) и подтверждение оплаты (gp:) */
export async function onGatherPrivateCallback(token: string, cb: TgCallback): Promise<boolean> {
  const m = /^g([lp]):(\d+):(\w+)$/.exec(cb.data ?? "");
  if (!m) return false;
  const answer = (text: string) => tgCall(token, "answerCallbackQuery", { callback_query_id: cb.id, text });
  const done = async (text: string) => {
    if (!cb.message) return;
    const body = { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } };
    // чек — это фото с подписью, вопрос об уровне — текст
    if (cb.message.photo || cb.message.document) await tgCall(token, "editMessageCaption", { ...body, caption: text });
    else await tgCall(token, "editMessageText", { ...body, text });
  };
  const by = await playerByTg(cb.from.id);
  const { data: e } = await db().from("gather_entries").select("*").eq("id", Number(m[2])).maybeSingle();
  if (!e) {
    await answer("Игрока уже нет в списке");
    await done("Игрока уже нет в списке");
    return true;
  }
  const g = await loadGather(e.gather_id);
  if (!g || !by || !canManage(g.row, by)) {
    await answer("Это может только организатор сбора");
    return true;
  }
  const entry = g.entries.find((x) => x.id === e.id);
  const name = entry ? entryName(entry) : "игрок";
  if (m[1] === "l") {
    if (m[3] === "x") {
      await db().from("gather_entries").delete().eq("id", e.id);
      await afterChange(g.row.id, g.layout);
      await done(`${name} убран из списка «${g.info.title}»`);
    } else if (isLevel(m[3])) {
      const after = await setEntryLevel(e.id, m[3], by);
      await done(`${name}: ${levelTitle(m[3]).toLowerCase()}${after ? ` — ${placeText(after, e.id)}` : ""}`);
      await dm(e.tg_user_id, `Организатор поставил вас в «<b>${tgEscape(g.info.title)}</b>»: ${after ? placeText(after, e.id) : levelTitle(m[3]).toLowerCase()}.`);
    }
    await answer("Готово");
    return true;
  }
  const yes = m[3] === "yes";
  if (yes) {
    await db().from("gather_entries").update({ paid: true, confirmed: true }).eq("id", e.id);
    await refreshPost(g.row.id);
    await audit(by.id, "gather.paid", { type: "gather", id: String(g.row.id) }, { entry: e.id });
  }
  await done(yes ? `✅ Оплата подтверждена: ${name}` : `Оплата не подтверждена: ${name}`);
  await dm(e.tg_user_id, yes ? `✅ Взнос за «<b>${tgEscape(g.info.title)}</b>» получен — вы отмечены в списке.` : `Организатор не нашёл вашу оплату за «<b>${tgEscape(g.info.title)}</b>». Проверьте перевод и пришлите чек ещё раз.`);
  await answer("Готово");
  return true;
}

/** Последний незавершённый сбор, где этот Telegram в списке */
async function myOpenEntry(tgUserId: number, gatherId?: number) {
  const { data } = await db().from("gather_entries").select("id, gather_id, paid, player_id").eq("tg_user_id", tgUserId).order("created_at", { ascending: false }).limit(20);
  for (const e of data ?? []) {
    if (gatherId && e.gather_id !== gatherId) continue;
    const g = await loadGather(e.gather_id);
    if (g && g.row.status !== "closed") return { entry: e, g };
  }
  return null;
}

/** /start g_<id> и /start gpay_<id> в личке с ботом. true — команда наша */
export async function onGatherStart(token: string, msg: TgMessage, arg: string): Promise<boolean> {
  const m = /^g(pay)?_(\d+)$/.exec(arg);
  if (!m || !msg.from) return false;
  const chat = msg.chat.id;
  const mine = await myOpenEntry(msg.from.id, Number(m[2]));
  if (!mine) {
    await tgSend(token, chat, "Вас нет в списке этого сбора. Нажмите «Записаться» под постом со списком.");
    return true;
  }
  const { g, entry } = mine;
  if (m[1]) {
    if (entry.paid) await tgSend(token, chat, `Взнос за «<b>${tgEscape(g.info.title)}</b>» уже отмечен ✅`);
    else
      await tgSend(
        token,
        chat,
        `Взнос за «<b>${tgEscape(g.info.title)}</b>»${g.info.fee ? ` — ${g.info.fee.toLocaleString("ru-RU")} тг` : ""}.${g.info.pay_note ? `\n${tgEscape(g.info.pay_note)}` : ""}\n\nПришлите сюда <b>чек одним сообщением</b> (скриншот или файл) — я передам его организатору, он поставит ✅.`,
      );
    return true;
  }
  const where = placeText(g, entry.id);
  if (entry.player_id) await tgSend(token, chat, `Вы в списке «<b>${tgEscape(g.info.title)}</b>»: ${where}.`);
  else
    await tgSend(
      token,
      chat,
      `Вы в списке «<b>${tgEscape(g.info.title)}</b>» — место за вами.\n\nОсталось один раз привязать профиль платформы: нажмите кнопку и войдите на сайт. Без этого вас не смогут посадить в команду.`,
      { text: "Войти и привязать профиль", url: await loginLink(msg.from) },
    );
  return true;
}

/** Фото или файл в личке — чек об оплате: пересылаем организатору с кнопками. true — это был чек */
export async function onGatherReceipt(token: string, msg: TgMessage): Promise<boolean> {
  if (!msg.from || (!msg.photo && !msg.document)) return false;
  const mine = await myOpenEntry(msg.from.id);
  if (!mine || mine.g.info.fee <= 0) return false;
  const { g, entry } = mine;
  if (entry.paid) {
    await tgSend(token, msg.chat.id, "Ваш взнос уже отмечен ✅");
    return true;
  }
  const chat = await organizerChat(g.row.organizer_id);
  if (!chat) {
    await tgSend(token, msg.chat.id, `Организатор (${tgEscape(g.info.organizer)}) пока не подключил бота — отправьте чек ему лично.`);
    return true;
  }
  const e = g.entries.find((x) => x.id === entry.id);
  const r = await tgCall(token, "copyMessage", {
    chat_id: chat,
    from_chat_id: msg.chat.id,
    message_id: msg.message_id,
    caption: `Чек: ${e ? entryName(e) : tgName(msg.from)}${msg.from.username ? ` (@${msg.from.username})` : ""} — «${g.info.title}»${g.info.fee ? `, ${g.info.fee.toLocaleString("ru-RU")} тг` : ""}`,
    reply_markup: { inline_keyboard: [[{ text: "✅ Оплата есть", callback_data: `gp:${entry.id}:yes` }, { text: "❌ Нет оплаты", callback_data: `gp:${entry.id}:no` }]] },
  });
  await tgSend(token, msg.chat.id, r.ok ? "Чек передан организатору. Как подтвердит — в списке появится ✅, я напишу." : "Не получилось передать чек — отправьте его организатору лично.");
  return true;
}

/**
 * Привязка, начатая из бота: игрок вошёл на сайт по одноразовой ссылке. Telegram закрепляется за профилем,
 * его строки в открытых сборах получают профиль и уровень из профиля.
 */
export async function completeLogin(token: string, player: Player): Promise<{ ok: boolean; error?: string }> {
  const { data: tok } = await db().from("telegram_login_tokens").select("*").eq("token", token).maybeSingle();
  if (!tok || Date.now() - new Date(tok.created_at).getTime() > 30 * 60_000) return { ok: false, error: "expired" };
  const tg = tok.tg_user_id;
  const now = new Date().toISOString();
  // один Telegram — один профиль
  await db().from("player_profiles").update({ telegram_chat_id: null, telegram_verified_at: null }).eq("telegram_chat_id", tg).neq("player_id", player.id);
  const patch = { telegram_chat_id: tg, telegram_verified_at: now, ...(tok.tg_username ? { telegram: tok.tg_username } : {}), updated_at: now };
  const { data: existing } = await db().from("player_profiles").select("player_id").eq("player_id", player.id).maybeSingle();
  if (existing) await db().from("player_profiles").update(patch).eq("player_id", player.id);
  else await db().from("player_profiles").insert({ player_id: player.id, ...patch });
  await db().from("telegram_login_tokens").delete().eq("tg_user_id", tg);
  await audit(player.id, "telegram.link", { type: "player", id: player.id }, { username: tok.tg_username, via: "bot" });
  await attachEntries(tg, player);
  const cfg = await telegramConfig();
  if (cfg.token) {
    await tgSend(cfg.token, tg, `✅ Telegram привязан к профилю <b>${tgEscape(player.nickname)}</b>. Дальше запись на игры — одним нажатием.`);
    const group = await telegramGroup();
    if (group.id) await tgCall(cfg.token, "approveChatJoinRequest", { chat_id: group.id, user_id: tg });
  }
  return { ok: true };
}

/** Строки этого Telegram в незавершённых сборах получают профиль (и уровень из профиля, если своего нет) */
export async function attachEntries(tgUserId: number, player: Pick<Player, "id" | "mix_level">) {
  const { data } = await db().from("gather_entries").select("id, gather_id, level, player_id").eq("tg_user_id", tgUserId).is("player_id", null);
  for (const e of data ?? []) {
    const g = await loadGather(e.gather_id);
    if (!g || g.row.status === "closed") continue;
    const dup = g.entries.find((x) => x.player_id === player.id);
    if (dup) {
      // организатор уже вписал этот профиль вручную — оставляем его строку, свою убираем
      await db().from("gather_entries").delete().eq("id", e.id);
      await db().from("gather_entries").update({ tg_user_id: tgUserId }).eq("id", dup.id);
    } else {
      const level = e.level ?? (isLevel(player.mix_level) ? player.mix_level : null);
      await db().from("gather_entries").update({ player_id: player.id, level }).eq("id", e.id);
    }
    await afterChange(e.gather_id, g.layout);
  }
}

/** /sborhere в чате: сюда бот будет публиковать сборы (только администратор сайта) */
export async function onGatherHere(token: string, msg: TgMessage): Promise<boolean> {
  if (!/^\/sborhere(@\w+)?$/i.test((msg.text ?? "").trim()) || !msg.from) return false;
  const by = await playerByTg(msg.from.id);
  if (!isAdmin(by)) return true;
  await db().from("app_settings").upsert([
    { key: "TELEGRAM_GATHER_CHAT", value: String(msg.chat.id) },
    { key: "TELEGRAM_GATHER_THREAD", value: msg.is_topic_message && msg.message_thread_id ? String(msg.message_thread_id) : "" },
    { key: "TELEGRAM_GATHER_TITLE", value: msg.chat.title ?? "" },
  ]);
  await tgCall(token, "sendMessage", { chat_id: msg.chat.id, ...(msg.is_topic_message && msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {}), text: "Готово: списки записи на игры бот будет публиковать здесь." });
  return true;
}

/** Бота сделали администратором канала — если это сделал администратор сайта, канал становится местом сборов */
export async function onGatherChannel(chat: { id: number; type: string; title?: string }, fromId: number, status: string) {
  if (chat.type !== "channel") return false;
  if (status === "left" || status === "kicked") {
    const t = await gatherTarget();
    if (t.chat === chat.id) await db().from("app_settings").upsert([{ key: "TELEGRAM_GATHER_CHAT", value: "" }]);
    return true;
  }
  if (status !== "administrator") return true;
  const by = await playerByTg(fromId);
  if (!isAdmin(by)) return true;
  await db().from("app_settings").upsert([
    { key: "TELEGRAM_GATHER_CHAT", value: String(chat.id) },
    { key: "TELEGRAM_GATHER_THREAD", value: "" },
    { key: "TELEGRAM_GATHER_TITLE", value: chat.title ?? "" },
  ]);
  await dm(fromId, `✅ Канал <b>${tgEscape(chat.title ?? "")}</b> подключён: списки записи на игры бот будет публиковать там.`);
  return true;
}

/** Игрок платформы по нику (точное совпадение без учёта регистра) */
export async function playerByNick(nick: string): Promise<Player | "many" | null> {
  const { data } = await db().from("players").select("*").ilike("nickname", nick.replace(/[%_\\]/g, (c) => `\\${c}`)).limit(3);
  if (!data?.length) return null;
  return data.length > 1 ? "many" : (data[0] as Player);
}

export type NewGather = { title: string; starts_text: string; fee: number; pay_note: string; per_level: number };

/** Создать сбор и сразу опубликовать пост. Общая часть для сайта и для команды /sbor в Telegram */
export async function createAndPublish(by: Player, v: NewGather): Promise<{ id?: number; error?: string; problem?: string | null }> {
  const title = v.title.trim().slice(0, 80);
  if (title.length < 3) return { error: "Введите название, например «Свободная 40-ка, четверг»" };
  if (!Number.isInteger(v.per_level) || v.per_level < 1 || v.per_level > 16) return { error: "Мест на уровень — от 1 до 16" };
  if (!Number.isInteger(v.fee) || v.fee < 0 || v.fee > 1_000_000) return { error: "Взнос — целое число тенге" };
  const { data, error } = await db()
    .from("gathers")
    .insert({ title, starts_text: v.starts_text.trim().slice(0, 60), organizer_id: by.id, fee: v.fee, pay_note: v.pay_note.trim().slice(0, 200), per_level: v.per_level })
    .select("id")
    .single();
  if (error || !data) return { error: "Не удалось создать сбор" };
  await audit(by.id, "gather.create", { type: "gather", id: String(data.id) }, { title });
  return { id: data.id, problem: await publishGather(data.id) };
}

export async function setStatus(g: Loaded, status: GatherRow["status"], by: Player) {
  await db().from("gathers").update({ status, updated_at: new Date().toISOString() }).eq("id", g.row.id);
  await audit(by.id, "gather.status", { type: "gather", id: String(g.row.id) }, { status });
  return refreshPost(g.row.id);
}

/** Правка строки списка: level:<L>, main, reserve, paid, confirmed, remove. false — действие неизвестно */
export async function applyEntryOp(g: Loaded, entry: Entry, op: string, by: Player): Promise<boolean> {
  const upd = (patch: { confirmed?: boolean; paid?: boolean; sort_at?: string }) => db().from("gather_entries").update(patch).eq("id", entry.id);
  if (op.startsWith("level:")) {
    const level = op.slice(6);
    if (!isLevel(level)) return false;
    await setEntryLevel(entry.id, level, by);
  } else if (op === "main") {
    // в основу: встаёт первым в своём уровне, последний из основы уходит в резерв
    const first = g.entries.filter((e) => e.level === entry.level).map((e) => e.sort_at).sort()[0];
    await upd({ sort_at: new Date(new Date(first ?? Date.now()).getTime() - 1000).toISOString() });
    await afterChange(g.row.id, g.layout);
  } else if (op === "reserve") {
    await upd({ sort_at: new Date().toISOString() });
    await afterChange(g.row.id, g.layout);
  } else if (op === "paid") {
    await upd(entry.paid ? { paid: false } : { paid: true, confirmed: true });
    await refreshPost(g.row.id);
  } else if (op === "confirmed") {
    await upd({ confirmed: !entry.confirmed });
    await refreshPost(g.row.id);
  } else if (op === "remove") {
    await db().from("gather_entries").delete().eq("id", entry.id);
    await afterChange(g.row.id, g.layout);
  } else return false;
  return true;
}

/** Вписать игрока вручную: по нику платформы, а если такого нет — просто именем */
export async function addManualEntry(g: Loaded, rawName: string, level: Level, by: Player): Promise<{ error?: string; success?: string }> {
  if (g.row.status === "closed") return { error: "Сбор завершён" };
  const name = rawName.trim().slice(0, 40);
  if (name.length < 2) return { error: "Введите ник" };
  const found = await playerByNick(name);
  if (found === "many") return { error: "Таких ников на платформе несколько — уточните" };
  if (found && g.entries.some((e) => e.player_id === found.id)) return { error: `${found.nickname} уже есть в списке` };
  const { error } = await db().from("gather_entries").insert({ gather_id: g.row.id, tg_name: name, player_id: found?.id ?? null, level, added_by: by.id });
  if (error) return { error: "Не удалось добавить" };
  if (found && (!found.mix_level || isAdmin(by))) await db().from("players").update({ mix_level: level }).eq("id", found.id);
  await afterChange(g.row.id, g.layout);
  return { success: found ? `${found.nickname} добавлен` : `${name} добавлен без профиля — привяжите, когда появится на платформе` };
}
