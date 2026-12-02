import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { isAdmin } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { SITE_URL, setAppSettings, telegramConfig, telegramGroup, tgCall, tgEscape, tgSend } from "@/lib/telegram";
import type { Player } from "@/lib/types";
import { mirrorAnnouncement, mirrorThreads, shouldMirror } from "@/lib/tg-mirror";
import { MODERATION_HELP, captchaSweep, handleFaqCommand, handleTalkCommand, isChatAdmin, moderateGroupMessage, onCallback, type TgCallback, type TgMessage } from "@/lib/tg-moderation";
import { answerQuestion } from "@/lib/tg-faq";
import { onBuddyCallback, onPollAnswer, onTalkMessage, parseTalkThreads } from "@/lib/tg-buddy";
import { after } from "next/server";
import { onGatherAdminCallback, onGatherAdminMessage } from "@/lib/gather-tg";
import { attachEntries, onGatherCallback, onGatherChannel, onGatherHere, onGatherPrivateCallback, onGatherReceipt, onGatherStart } from "@/lib/gather";

export const dynamic = "force-dynamic";

type TgUser = { id: number; username?: string; first_name?: string };
type Update = {
  message?: TgMessage;
  edited_message?: TgMessage;
  callback_query?: TgCallback;
  /** бота добавили в группу / изменили права / удалили */
  my_chat_member?: { chat: { id: number; type: string; title?: string }; from: TgUser; new_chat_member: { status: string } };
  /** заявка на вступление в группу по ссылке «с одобрением» */
  chat_join_request?: { chat: { id: number; title?: string }; from: TgUser; user_chat_id?: number };
  /** голос в неанонимном опросе (прогнозы бота) */
  poll_answer?: { poll_id: string; user?: TgUser; option_ids: number[] };
};

/** Игрок сайта, к которому привязан этот Telegram (id пользователя = id личного чата с ботом) */
async function playerByTelegram(userId: number) {
  const { data } = await db().from("player_profiles").select("player:players!player_profiles_player_id_fkey(*)").eq("telegram_chat_id", userId).maybeSingle();
  return ((data as { player: Player | null } | null)?.player ?? null) as Player | null;
}

/** Бота добавили в группу или убрали. Запоминаем группу, только если добавил админ сайта (с подтверждённым Telegram) */
async function onMyChatMember(token: string, u: NonNullable<Update["my_chat_member"]>) {
  const { chat, from, new_chat_member } = u;
  if (chat.type !== "group" && chat.type !== "supergroup") return;
  const group = await telegramGroup();
  const status = new_chat_member.status;
  if (status === "left" || status === "kicked") {
    if (group.id === chat.id) await setAppSettings({ TELEGRAM_GROUP_ID: "", TELEGRAM_GROUP_INVITE: "" });
    return;
  }
  if (group.id === chat.id) {
    await setAppSettings({ TELEGRAM_GROUP_TITLE: chat.title ?? group.title });
    return;
  }
  const admin = await playerByTelegram(from.id);
  if (!isAdmin(admin)) {
    // добавил не админ сайта — группу не запоминаем и молчим (из группы не выходим: могли ошибиться с аккаунтом)
    console.warn("tg: group add by non-admin", chat.id, from.id);
    return;
  }
  await setAppSettings({ TELEGRAM_GROUP_ID: String(chat.id), TELEGRAM_GROUP_TITLE: chat.title ?? "", TELEGRAM_GROUP_INVITE: "" });
  await audit(admin!.id, "telegram.group", undefined, { chat: chat.id, title: chat.title });
  await tgSend(
    token,
    from.id,
    status === "administrator"
      ? `✅ Группа <b>${tgEscape(chat.title ?? "")}</b> подключена как общий чат игроков. Дальше — F16 Control → Telegram: создать ссылку и пригласить всех.`
      : `Группа <b>${tgEscape(chat.title ?? "")}</b> запомнена, но бот там не администратор. Сделайте его администратором с правом «Приглашать по ссылке» — иначе он не сможет создать ссылку.`,
    { text: "Открыть пульт", url: `${SITE_URL}/admin/telegram` },
  );
}

/** Заявка в закрытый чат: игроков сайта принимаем, остальным объясняем, как подтвердить Telegram */
async function onJoinRequest(token: string, r: NonNullable<Update["chat_join_request"]>) {
  const group = await telegramGroup();
  if (group.id !== r.chat.id) return;
  const player = await playerByTelegram(r.from.id);
  if (player && !player.is_banned) {
    await tgCall(token, "approveChatJoinRequest", { chat_id: r.chat.id, user_id: r.from.id });
    return;
  }
  // написать в личку тому, кто подал заявку, бот может, даже если тот не запускал бота
  await tgSend(
    token,
    r.user_chat_id ?? r.from.id,
    `Чат <b>${tgEscape(group.title || "игроков F16 Arena")}</b> — для игроков сайта.\n\nВойдите на сайт через Steam → Анкета → «Подтвердить Telegram». После подтверждения бот сам примет вашу заявку.`,
    { text: "Открыть анкету", url: `${SITE_URL}/me/profile` },
  );
}

const LINK_TTL_MS = 30 * 60_000;

/** Вебхук Telegram-бота: /start <токен> привязывает Telegram к аккаунту, /status, /stop, /help */
export async function POST(req: Request) {
  const cfg = await telegramConfig();
  if (!cfg.token || !cfg.secret || req.headers.get("x-telegram-bot-api-secret-token") !== cfg.secret) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const update = (await req.json().catch(() => ({}))) as Update;
  if (update.my_chat_member) {
    // канал для списков записи на игры — отдельно от общего чата игроков
    const mc = update.my_chat_member;
    if (await onGatherChannel(mc.chat, mc.from.id, mc.new_chat_member.status).catch((e) => (console.error("tg gather channel", e), false))) return NextResponse.json({ ok: true });
    await onMyChatMember(cfg.token, update.my_chat_member).catch((e) => console.error("tg my_chat_member", e));
    return NextResponse.json({ ok: true });
  }
  if (update.poll_answer) {
    await onPollAnswer(update.poll_answer).catch((e) => console.error("tg poll answer", e));
    return NextResponse.json({ ok: true });
  }
  if (update.chat_join_request) {
    await onJoinRequest(cfg.token, update.chat_join_request).catch((e) => console.error("tg join request", e));
    return NextResponse.json({ ok: true });
  }
  // запись на игры: кнопки под списком (любой чат или канал) и кнопки организатора в личке
  const cbq = update.callback_query;
  if (cbq?.data?.startsWith("g:")) {
    await onGatherCallback(cfg.token, cbq, cfg.username).catch((e) => console.error("tg gather callback", e));
    return NextResponse.json({ ok: true });
  }
  if (cbq?.data && /^g[me]:/.test(cbq.data)) {
    await onGatherAdminCallback(cfg.token, cbq).catch((e) => console.error("tg gather admin callback", e));
    return NextResponse.json({ ok: true });
  }
  if (cbq?.data && /^g[lp]:/.test(cbq.data)) {
    await onGatherPrivateCallback(cfg.token, cbq).catch((e) => console.error("tg gather private callback", e));
    return NextResponse.json({ ok: true });
  }
  // личка: подтверждение отключения уведомлений
  if (cbq?.data?.startsWith("unlink:") && cbq.message?.chat.type === "private") {
    const chat = cbq.message.chat.id;
    const done = (text: string) => tgCall(cfg.token, "editMessageText", { chat_id: chat, message_id: cbq.message!.message_id, text });
    if (cbq.data === "unlink:yes") {
      const { data: l } = await db().from("player_profiles").select("player_id").eq("telegram_chat_id", chat).maybeSingle();
      if (l) {
        await db().from("player_profiles").update({ telegram_chat_id: null, telegram_verified_at: null }).eq("player_id", l.player_id);
        await audit(l.player_id, "telegram.unlink", { type: "player", id: l.player_id });
      }
      await done("Уведомления отключены. Подключить снова — кнопка «Подтвердить Telegram» в анкете на сайте.");
    } else await done("Хорошо, уведомления остаются включены ✅");
    await tgCall(cfg.token, "answerCallbackQuery", { callback_query_id: cbq.id });
    return NextResponse.json({ ok: true });
  }
  // общий чат игроков — модерация
  const groupMsg = update.message ?? update.edited_message;
  if (update.message && groupMsg && groupMsg.chat.type !== "private" && (await onGatherHere(cfg.token, groupMsg).catch(() => false))) {
    return NextResponse.json({ ok: true });
  }
  // /sbor в чате — то же, что в личке: пульт организатора приходит в личку, команда из чата убирается
  if (update.message && groupMsg && groupMsg.chat.type !== "private" && /^\/sbor(@\w+)?(\s|$)/i.test(groupMsg.text ?? "") && (await onGatherAdminMessage(cfg.token, groupMsg).catch((e) => (console.error("tg gather admin", e), false)))) {
    return NextResponse.json({ ok: true });
  }
  if (update.callback_query || (groupMsg && groupMsg.chat.type !== "private")) {
    const group = await telegramGroup();
    // новички, не нажавшие «Я не бот»: напоминание и выпуск (не чаще раза в минуту)
    if (group.id && group.moderation) {
      const gid = group.id;
      after(() => captchaSweep(cfg.token, gid).catch((e) => console.error("tg captcha sweep", e)));
    }
    if (group.id && update.callback_query) {
      const cb = update.callback_query;
      // кнопки бота-участника (сбор лобби) — его; остальное — модерация
      const mine = await onBuddyCallback(cfg.token, cb).catch((e) => (console.error("tg buddy callback", e), false));
      if (!mine) await onCallback(cfg.token, group.id, cb).catch((e) => console.error("tg callback", e));
    }
    else if (group.id && groupMsg && groupMsg.chat.id === group.id) {
      // дубль «Объявлений» в «Общение» — работает и без модерации; копирование альбома ждёт остальные части, поэтому в after()
      if (update.message) {
        const m = groupMsg;
        const mt = await mirrorThreads().catch(() => ({ from: null, to: null }));
        if (mt.to && shouldMirror(m, mt.from)) {
          const to = mt.to;
          after(() => mirrorAnnouncement(cfg.token, m, to).catch((e) => console.error("tg mirror", e)));
        }
      }
      const faqCmd =
        !!update.message &&
        ((await handleFaqCommand(cfg.token, groupMsg, group.faqThreads).catch(() => false)) || (await handleTalkCommand(cfg.token, groupMsg, group.talkThreadsRaw).catch(() => false)));
      if (!faqCmd) {
        if (group.moderation) await moderateGroupMessage(cfg.token, groupMsg, !update.message, group.marketThread, group.ideasThread).catch((e) => console.error("tg moderation", e));
        // помощник отвечает после ответа Telegram — вызов модели занимает секунды
        // тема с ботом-участником (/talk) — он сам решает, отвечать ли; иначе — помощник по вопросам (/faq)
        const talk = parseTalkThreads(group.talkThreadsRaw).find((t) => t.id === groupMsg.message_thread_id);
        if (update.message && groupMsg.from && talk) {
          const m = groupMsg;
          const from = groupMsg.from;
          after(async () => {
            const admin = await isChatAdmin(cfg.token, m.chat.id, from.id).catch(() => false);
            await onTalkMessage(cfg.token, m, talk, admin, false).catch((e) => console.error("tg talk", e));
          });
        } else if (update.message && group.faqThreads.length && groupMsg.from) {
          const m = groupMsg;
          const from = groupMsg.from;
          after(async () => {
            const admin = await isChatAdmin(cfg.token, m.chat.id, from.id).catch(() => false);
            await answerQuestion(cfg.token, m, group.faqThreads, admin).catch((e) => console.error("tg faq", e));
          });
        }
      }
    }
    return NextResponse.json({ ok: true });
  }
  const msg = update.message;
  // чек об оплате взноса (фото или файл в личке) — организатору сбора
  if (msg && msg.chat.type === "private" && !msg.text && (await onGatherReceipt(cfg.token, msg).catch((e) => (console.error("tg gather receipt", e), false)))) {
    return NextResponse.json({ ok: true });
  }
  if (!msg?.text || msg.chat.type !== "private") return NextResponse.json({ ok: true });
  // пульт организатора сборов: /sbor и ответ на «Вписать игрока»
  if (await onGatherAdminMessage(cfg.token, msg).catch((e) => (console.error("tg gather admin", e), false))) return NextResponse.json({ ok: true });
  const chat = msg.chat.id;
  const [cmd, arg] = msg.text.trim().split(/\s+/, 2);
  const reply = (html: string, button?: { text: string; url: string }) => tgSend(cfg.token, chat, html, button);
  const linked = async () => {
    const { data } = await db().from("player_profiles").select("player_id, player:players!player_profiles_player_id_fkey(nickname)").eq("telegram_chat_id", chat).maybeSingle();
    return data as { player_id: string; player: { nickname: string } | null } | null;
  };

  if (cmd === "/start" && arg && (await onGatherStart(cfg.token, msg, arg).catch((e) => (console.error("tg gather start", e), false)))) {
    return NextResponse.json({ ok: true });
  }
  if (cmd === "/start" && arg) {
    const { data: tok } = await db().from("telegram_link_tokens").select("player_id, created_at").eq("token", arg).maybeSingle();
    if (!tok || Date.now() - new Date(tok.created_at).getTime() > LINK_TTL_MS) {
      await reply("Ссылка устарела. Откройте анкету на сайте и нажмите «Подтвердить Telegram» ещё раз.", { text: "Открыть анкету", url: `${SITE_URL}/me/profile` });
      return NextResponse.json({ ok: true });
    }
    // один Telegram — один аккаунт: снимаем привязку у прежнего владельца этого чата
    await db().from("player_profiles").update({ telegram_chat_id: null, telegram_verified_at: null }).eq("telegram_chat_id", chat).neq("player_id", tok.player_id);
    const now = new Date().toISOString();
    const username = msg.from?.username ?? null;
    const { data: existing } = await db().from("player_profiles").select("player_id").eq("player_id", tok.player_id).maybeSingle();
    const patch = { telegram_chat_id: chat, telegram_verified_at: now, ...(username ? { telegram: username } : {}), updated_at: now };
    if (existing) await db().from("player_profiles").update(patch).eq("player_id", tok.player_id);
    else await db().from("player_profiles").insert({ player_id: tok.player_id, ...patch });
    await db().from("telegram_link_tokens").delete().eq("player_id", tok.player_id);
    const { data: p } = await db().from("players").select("nickname, mix_level").eq("id", tok.player_id).maybeSingle();
    // он мог уже записаться на игру кнопкой, не будучи привязанным — его строки получают профиль
    await attachEntries(chat, { id: tok.player_id, mix_level: p?.mix_level ?? null }).catch((e) => console.error("tg gather attach", e));
    await audit(tok.player_id, "telegram.link", { type: "player", id: tok.player_id }, { username });
    // если игрок уже подал заявку в закрытый чат — принимаем; ошибку «заявки нет» глотаем
    const group = await telegramGroup();
    if (group.id) await tgCall(cfg.token, "approveChatJoinRequest", { chat_id: group.id, user_id: msg.from?.id ?? chat });
    await reply(
      `✅ Telegram подтверждён для <b>${tgEscape(p?.nickname ?? "игрока")}</b>.\n\nСюда будут приходить уведомления F16 Arena: приглашения в команду, решения по заявкам, матчи и объявления турниров.${group.invite ? "\n\nВступайте в общий чат игроков — там новости, поиск тиммейтов и объявления турниров." : ""}\n\nОтключить — /stop (бот переспросит)`,
      group.invite ? { text: "💬 Вступить в чат игроков", url: group.invite } : { text: "Открыть сайт", url: SITE_URL },
    );
    return NextResponse.json({ ok: true });
  }

  if (cmd === "/mod") {
    const l = await linked();
    const { data: me } = l ? await db().from("players").select("*").eq("id", l.player_id).maybeSingle() : { data: null };
    await reply(isAdmin(me as Player | null) ? tgEscape(MODERATION_HELP) : "Команда для администраторов.");
    return NextResponse.json({ ok: true });
  }

  if (cmd === "/status") {
    const l = await linked();
    await reply(l ? `Подключено к аккаунту <b>${tgEscape(l.player?.nickname ?? "?")}</b>. Уведомления приходят сюда.` : "Telegram пока не привязан. Откройте анкету на сайте и нажмите «Подтвердить Telegram».", l ? undefined : { text: "Открыть анкету", url: `${SITE_URL}/me/profile` });
    return NextResponse.json({ ok: true });
  }

  if (cmd === "/stop") {
    // сначала спрашиваем: /stop легко нажать случайно, а без Telegram игрок не получит вызов на матч
    const l = await linked();
    if (!l) {
      await reply("Telegram и так не привязан к аккаунту на сайте.");
      return NextResponse.json({ ok: true });
    }
    await tgCall(cfg.token, "sendMessage", {
      chat_id: chat,
      text: "Точно отключить уведомления?\n\nБез них бот не сможет написать вам в день турнира, за какие ПК садиться и когда ваш матч.",
      reply_markup: { inline_keyboard: [[{ text: "Да, отключить", callback_data: "unlink:yes" }, { text: "Нет, оставить", callback_data: "unlink:no" }]] },
    });
    return NextResponse.json({ ok: true });
  }

  await reply(
    "Это бот турниров <b>F16 Arena</b>.\n\nЧтобы получать уведомления о командах, заявках и матчах, войдите на сайт через Steam → Анкета → «Подтвердить Telegram».\n\n/status — мой аккаунт\n/stop — отключить уведомления",
    { text: "Открыть анкету", url: `${SITE_URL}/me/profile` },
  );
  return NextResponse.json({ ok: true });
}
