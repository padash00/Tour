import "server-only";
import { LEVELS, entryName, isLevel, type Entry, type Level } from "./gather-core";
import { parseNewGather, parseManual } from "./gather-parse";
import { audit } from "./audit";
import { isAdmin } from "./admin";
import { playerByNick } from "./gather";
import { addManualEntry, applyEntryOp, canCreate, canManage, createAndPublish, gatherTarget, loadGather, loginLink, placeText, playerByTg, publishGather, setStatus, type Loaded } from "./gather";
import { db } from "./supabase";
import { tgCall, tgEscape, tgSend } from "./telegram";
import type { TgCallback, TgMessage } from "./tg-moderation";
import type { Player } from "./types";

/*
 * Пульт организатора прямо в Telegram: сбор создаётся одним сообщением боту (/sbor …), список правится кнопками
 * в личке с ботом. Сайт для этого не нужен — страница /sbor остаётся запасным пультом с теми же действиями.
 */

type Btn = { text: string; callback_data?: string; url?: string };
type View = { text: string; keyboard: Btn[][] };

const LV: Record<Level, string> = { C: "C", B: "B", A: "A", S: "S", cap: "Кап" };
const STATUS = { open: "запись открыта", locked: "запись закрыта", closed: "завершён" } as const;
const marker = (id: number) => `#сбор${id}`;

const HOWTO = [
  "<b>Как создать сбор</b>",
  "Напишите мне одним сообщением — как пишете шапку списка:",
  "",
  "<code>/sbor Свободная 40ка четверг",
  "19:00",
  "5000",
  "Каспи 8 7xx xxx xx xx, в комментарии ник</code>",
  "",
  "Первая строка — название, дальше время, взнос и куда платить. Нужно только название, остальное можно не писать.",
  "Администратору: право организатора — командой <code>/org Ник</code>.",
  "По умолчанию 40 мест: по 8 в каждой группе (капитаны, S, A, B, C). Другой размер — добавьте строку <code>по 4</code> (это 20 игроков).",
].join("\n");

const mark = (e: Entry) => (e.paid ? " ✅" : e.confirmed ? " ☑️" : "");

function panel(g: Loaded): View {
  const { row, info, layout } = g;
  const text = [
    `<b>${tgEscape(info.title)}</b>${info.starts_text ? ` · ${tgEscape(info.starts_text)}` : ""}`,
    `Записано ${layout.filled} из ${layout.total}, ${STATUS[row.status]}.`,
    layout.unsorted.length ? `Без уровня: ${layout.unsorted.length} — откройте список и поставьте уровень.` : "",
    !row.message_id ? "⚠️ Пост со списком не опубликован." : "",
  ]
    .filter(Boolean)
    .join("\n");
  const k: Btn[][] = [];
  if (!row.message_id && row.status !== "closed") k.push([{ text: "📣 Опубликовать пост", callback_data: `gm:${row.id}:pub` }]);
  k.push([{ text: "👥 Править список", callback_data: `gm:${row.id}:list` }]);
  if (row.status !== "closed") {
    k.push([{ text: "➕ Вписать игрока", callback_data: `gm:${row.id}:add` }]);
    k.push([row.status === "open" ? { text: "🔒 Закрыть запись", callback_data: `gm:${row.id}:lock` } : { text: "🔓 Открыть запись", callback_data: `gm:${row.id}:open` }, { text: "🏁 Завершить", callback_data: `gm:${row.id}:askclose` }]);
  } else k.push([{ text: "🔁 Создать такой же", callback_data: `gm:${row.id}:again` }]);
  return { text, keyboard: k };
}

/** Список кнопками: нажал на игрока — открылись действия с ним */
function listView(g: Loaded): View {
  const k: Btn[][] = [];
  const row2 = (items: Btn[]) => {
    for (let i = 0; i < items.length; i += 2) k.push(items.slice(i, i + 2));
  };
  const btn = (e: Entry, prefix: string): Btn => ({ text: `${prefix} ${entryName(e)}${mark(e)}`.slice(0, 40), callback_data: `ge:${e.id}:menu` });
  row2(g.layout.unsorted.map((e) => btn(e, "❔")));
  for (const l of LEVELS) {
    row2(g.layout.main[l].filter((e): e is Entry => !!e).map((e) => btn(e, `[${LV[l]}]`)));
    row2(g.layout.reserve[l].map((e) => btn(e, `рез.[${LV[l]}]`)));
  }
  k.push([{ text: "← Назад", callback_data: `gm:${g.row.id}:panel` }]);
  const empty = g.entries.length === 0;
  return { text: `<b>${tgEscape(g.info.title)}</b> — ${empty ? "в списке пока никого." : "нажмите на игрока, чтобы поправить его строку."}`, keyboard: k };
}

function entryView(g: Loaded, e: Entry): View {
  const reserve = !!e.level && g.layout.reserve[e.level].some((x) => x.id === e.id);
  const k: Btn[][] = [
    [
      { text: e.paid ? "Снять оплату" : "✅ Оплатил", callback_data: `ge:${e.id}:paid` },
      { text: e.confirmed ? "Снять «буду»" : "☑️ Точно будет", callback_data: `ge:${e.id}:confirmed` },
    ],
    LEVELS.map((l) => ({ text: l === e.level ? `· ${LV[l]} ·` : LV[l], callback_data: `ge:${e.id}:lv${l}` })),
  ];
  if (e.level) k.push([reserve ? { text: "⬆️ В основу", callback_data: `ge:${e.id}:main` } : { text: "⬇️ В резерв", callback_data: `ge:${e.id}:reserve` }]);
  k.push([{ text: "🗑 Убрать из списка", callback_data: `ge:${e.id}:remove` }]);
  k.push([{ text: "← К списку", callback_data: `gm:${g.row.id}:list` }]);
  const text = [
    `<b>${tgEscape(entryName(e))}</b>${mark(e)} — «${tgEscape(g.info.title)}»`,
    placeText(g, e.id),
    e.player_id ? "" : e.tg_user_id ? "Профиль платформы не привязан — бот уже прислал игроку кнопку для входа." : "Вписан вручную, без профиля платформы.",
    "Нижний ряд — сменить уровень.",
  ]
    .filter(Boolean)
    .join("\n");
  return { text, keyboard: k };
}

const send = (token: string, chat: number, v: View) => tgCall(token, "sendMessage", { chat_id: chat, text: v.text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: v.keyboard } });

/** Сборы, которыми этот человек управляет и которые ещё идут */
async function activeOf(by: Player) {
  const { data } = await db().from("gathers").select("id, organizer_id").neq("status", "closed").order("created_at", { ascending: false }).limit(10);
  const out: Loaded[] = [];
  for (const r of data ?? []) {
    if (!canManage(r, by)) continue;
    const g = await loadGather(r.id);
    if (g) out.push(g);
  }
  return out;
}

/**
 * Сообщение организатора: /sbor (пульт или новый сбор) и ответ на «Вписать игрока». true — сообщение наше.
 * В группе команда тоже работает, но пульт приходит в личку, а сама команда из чата убирается.
 */
export async function onGatherAdminMessage(token: string, msg: TgMessage): Promise<boolean> {
  const text = (msg.text ?? "").trim();
  if (!msg.from) return false;
  const priv = msg.chat.type === "private";
  const replied = priv ? /#сбор(\d+)/.exec(msg.reply_to_message?.text ?? "") : null;
  const org = priv ? /^\/org(?:@\w+)?(?:\s+(.+))?$/i.exec(text) : null;
  const cmd = /^\/sbor(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text);
  if (!cmd && !replied && !org) return false;
  const to = msg.from.id;
  const say = (html: string, button?: { text: string; url: string }) => tgSend(token, to, html, button);
  if (!priv) await tgCall(token, "deleteMessage", { chat_id: msg.chat.id, message_id: msg.message_id });

  const by = await playerByTg(msg.from.id);
  if (!by) {
    await say("Чтобы вести сборы, привяжите Telegram к профилю платформы — один раз, по кнопке.", { text: "Войти и привязать профиль", url: await loginLink(msg.from) });
    return true;
  }

  if (org) {
    // право «организатор» выдаёт и снимает администратор платформы: /org Ник
    if (!isAdmin(by)) return true;
    const nick = (org[1] ?? "").trim();
    const found = nick ? await playerByNick(nick) : null;
    if (!found || found === "many") {
      await say(nick ? (found === "many" ? "Таких ников на платформе несколько." : "Игрока с таким ником на платформе нет.") : "Напишите ник игрока платформы: <code>/org Ник</code>. Повторная команда снимает право.");
      return true;
    }
    const on = !found.is_organizer;
    await db().from("players").update({ is_organizer: on }).eq("id", found.id);
    await audit(by.id, "gather.organizer", { type: "player", id: found.id }, { on, via: "bot" });
    await say(on ? `✅ <b>${tgEscape(found.nickname)}</b> теперь организатор: может создавать сборы командой /sbor. Telegram у него должен быть привязан к профилю.` : `<b>${tgEscape(found.nickname)}</b> больше не организатор.`);
    return true;
  }

  if (replied) {
    const g = await loadGather(Number(replied[1]));
    if (!g || !canManage(g.row, by)) return true;
    const p = parseManual(text);
    if (!p) {
      await askManual(token, to, g, "Не понял уровень. ");
      return true;
    }
    const r = await addManualEntry(g, p.name, p.level, by);
    await say(tgEscape(r.error ?? r.success ?? "Готово"));
    const after = await loadGather(g.row.id);
    if (after) await send(token, to, panel(after));
    return true;
  }

  const body = (cmd?.[1] ?? "").trim();
  if (!body) {
    const mine = await activeOf(by);
    for (const g of mine) await send(token, to, panel(g));
    if (canCreate(by)) await say(HOWTO);
    else if (mine.length === 0) await say("Создавать сборы могут организаторы — право выдаёт администратор платформы.");
    return true;
  }
  if (!canCreate(by)) {
    await say("Создавать сборы могут организаторы — право выдаёт администратор платформы.");
    return true;
  }
  const target = await gatherTarget();
  if (!target.chat) {
    await say("Не выбран чат для списков. Администратор платформы пишет <code>/sborhere</code> в нужном чате или теме — и можно создавать.");
    return true;
  }
  const r = await createAndPublish(by, parseNewGather(body));
  if (r.error || !r.id) {
    await say(tgEscape(r.error ?? "Не удалось создать сбор"));
    return true;
  }
  const g = await loadGather(r.id);
  if (r.problem) await say(`Сбор создан, но пост не опубликован: ${tgEscape(r.problem)}`);
  else await say(`✅ Список опубликован${target.title ? ` в «${tgEscape(target.title)}»` : ""}. Новичков без уровня и чеки об оплате я буду присылать сюда.`);
  if (g) await send(token, to, panel(g));
  return true;
}

async function askManual(token: string, chat: number, g: Loaded, prefix = "") {
  await tgCall(token, "sendMessage", {
    chat_id: chat,
    text: `${prefix}Кого вписать в «${g.info.title}»? Ответьте на это сообщение: ник и уровень (C, B, A, S или кап).\nНапример: Kenesky A\n${marker(g.row.id)}`,
    reply_markup: { force_reply: true, input_field_placeholder: "Ник и уровень" },
  });
}

/** Кнопки пульта (gm:) и строки списка (ge:) в личке организатора */
export async function onGatherAdminCallback(token: string, cb: TgCallback): Promise<boolean> {
  const m = /^g([me]):(\d+):(\w+)$/.exec(cb.data ?? "");
  if (!m) return false;
  const toast = (text?: string) => tgCall(token, "answerCallbackQuery", { callback_query_id: cb.id, ...(text ? { text } : {}) });
  const show = async (v: View) => {
    if (!cb.message) return;
    const r = await tgCall(token, "editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: v.text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: v.keyboard } });
    if (!r.ok && !/not modified/i.test(r.description ?? "")) console.error("gather panel", r.description);
  };
  const by = await playerByTg(cb.from.id);
  let gatherId = Number(m[2]);
  if (m[1] === "e") {
    const { data } = await db().from("gather_entries").select("gather_id").eq("id", Number(m[2])).maybeSingle();
    if (!data) {
      await toast("Игрока уже нет в списке");
      return true;
    }
    gatherId = data.gather_id;
  }
  const g = await loadGather(gatherId);
  if (!g || !by || !canManage(g.row, by)) {
    await toast("Это может только организатор сбора");
    return true;
  }
  const act = m[3];

  if (m[1] === "e") {
    const entry = g.entries.find((e) => e.id === Number(m[2]));
    if (!entry) {
      await toast("Игрока уже нет в списке");
      await show(listView(g));
      return true;
    }
    if (act !== "menu") {
      const lv = act.startsWith("lv") ? act.slice(2) : "";
      const op = lv ? (isLevel(lv) ? `level:${lv}` : "") : act;
      if (g.row.status === "closed" || !op || !(await applyEntryOp(g, entry, op, by))) {
        await toast(g.row.status === "closed" ? "Сбор завершён" : "Неизвестное действие");
        return true;
      }
    }
    const after = await loadGather(g.row.id);
    const fresh = after?.entries.find((e) => e.id === entry.id);
    if (after) await show(fresh ? entryView(after, fresh) : listView(after));
    await toast(act === "menu" ? undefined : "Готово, список обновлён");
    return true;
  }

  if (act === "list") await show(listView(g));
  else if (act === "add") {
    if (cb.message) await askManual(token, cb.message.chat.id, g);
  } else if (act === "askclose") {
    await show({
      text: `Завершить «<b>${tgEscape(g.info.title)}</b>»? Кнопки под списком пропадут, записаться и отказаться будет нельзя.`,
      keyboard: [[{ text: "Да, завершить", callback_data: `gm:${g.row.id}:closed` }, { text: "Нет", callback_data: `gm:${g.row.id}:panel` }]],
    });
  } else if (act === "lock" || act === "open" || act === "closed") {
    const after = await setStatus(g, act === "lock" ? "locked" : act, by);
    await show(panel(after ?? g));
    await toast(act === "open" ? "Запись открыта" : act === "lock" ? "Запись закрыта" : "Сбор завершён");
    return true;
  } else if (act === "pub") {
    const problem = await publishGather(g.row.id);
    const after = await loadGather(g.row.id);
    await show(panel(after ?? g));
    await toast(problem ?? "Пост опубликован");
    return true;
  } else if (act === "again") {
    if (!canCreate(by)) {
      await toast("Создавать сборы могут организаторы");
      return true;
    }
    const r = await createAndPublish(by, { title: g.row.title, starts_text: g.row.starts_text, fee: g.row.fee, pay_note: g.row.pay_note, per_level: g.row.per_level });
    const fresh = r.id ? await loadGather(r.id) : null;
    if (fresh && cb.message) await send(token, cb.message.chat.id, panel(fresh));
    await toast(r.error ?? r.problem ?? "Новый список опубликован");
    return true;
  } else await show(panel(g));
  await toast();
  return true;
}
