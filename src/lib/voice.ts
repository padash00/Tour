import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "./supabase";
import { env } from "./env";
import { isTeamSlot, type Lobby, type TeamSlot } from "./lobby";
import { cupTeams } from "./cup-core";

/*
 * Голосовая связь: привязка подключения TeamSpeak к профилю и комнаты команд.
 *
 * Бот сервера TeamSpeak (F16 Bot) каждые несколько секунд присылает, кто сейчас на сервере, и получает в ответ:
 * кто из них привязан к профилю и какие комнаты команд должны существовать. Сам бот ничего не решает —
 * он создаёт комнаты и переносит игроков по этому ответу.
 *
 * Привязка: игрок заходит в канал «Привязка», бот просит у сайта одноразовую ссылку и шлёт её игроку в личку.
 * Игрок открывает её в браузере, где он вошёл через Steam, и подтверждает — сайт запоминает пару
 * «идентификатор TeamSpeak — профиль». Привязка постоянная (решение владельца, 25.11.2026): выход с сервера её не снимает.
 * Снять её может сам игрок (команда !отвязать) или следующая привязка того же идентификатора к другому профилю —
 * на ПК клуба идентификатор общий для всех, кто садится за компьютер.
 * У игрока может быть несколько подключений (дом, клуб): новая привязка прежние не снимает.
 *
 * Быстрый путь — кнопка «Войти в TeamSpeak» на сайте: сайт запоминает нажатие и адрес игрока, программа заходит
 * на сервер под его ником сайта. Бот присылает ники и адреса — совпали оба, значит, это он: привязываем без ссылки.
 */

/** Ссылка привязки действует столько (мс) */
const TOKEN_MS = 10 * 60_000;
/** Как часто обновлять «видели на сервере» (бот опрашивает чаще) */
const SEEN_WRITE_MS = 20_000;
/** «В голосе» в лобби: бот видел игрока на сервере за это время */
export const VOICE_ONLINE_MS = 60_000;

/** Идентификатор клиента TeamSpeak — base64 от хеша ключа, до 28 знаков; с запасом */
const UID = /^[A-Za-z0-9+/=]{20,64}$/;
export const isTsUid = (v: unknown): v is string => typeof v === "string" && UID.test(v);
const cleanNick = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40) : "");

/*
 * Ссылка привязки. Бот шлёт её игроку всплывающим предупреждением TeamSpeak, а туда помещается 100 знаков,
 * поэтому ссылка короткая: 20 байт идентификатора (он — base64 от SHA-1) + срок (4 байта, секунды) + 10 байт подписи.
 */
const UID_BYTES = 20;
const MAC_BYTES = 10;
const sign = (body: Buffer) => createHmac("sha256", env.sessionSecret).update("voice-link.").update(body).digest().subarray(0, MAC_BYTES);

/** Ссылка привязки для идентификатора TeamSpeak; null — идентификатор не того вида (у клиентов TeamSpeak он всегда 20 байт) */
export function voiceToken(uid: string): string | null {
  const raw = Buffer.from(uid, "base64");
  if (raw.length !== UID_BYTES || raw.toString("base64") !== uid) return null;
  const exp = Buffer.alloc(4);
  exp.writeUInt32BE(Math.floor((Date.now() + TOKEN_MS) / 1000));
  const body = Buffer.concat([raw, exp]);
  return Buffer.concat([body, sign(body)]).toString("base64url");
}

export function readVoiceToken(token: string | null | undefined): { uid: string } | null {
  if (!token || !/^[A-Za-z0-9_-]{46}$/.test(token)) return null;
  const buf = Buffer.from(token, "base64url");
  if (buf.length !== UID_BYTES + 4 + MAC_BYTES) return null;
  const body = buf.subarray(0, UID_BYTES + 4);
  if (!timingSafeEqual(sign(body), buf.subarray(UID_BYTES + 4))) return null;
  if (body.readUInt32BE(UID_BYTES) * 1000 < Date.now()) return null;
  return { uid: body.subarray(0, UID_BYTES).toString("base64") };
}

export type VoiceLink = { ts_uid: string; ts_nick: string; seen_at: string };

/** Привязка игрока — последнее подключение (null — не привязан или таблицы ещё нет) */
export async function getVoiceLink(playerId: string): Promise<VoiceLink | null> {
  const { data } = await db().from("voice_links").select("ts_uid, ts_nick, seen_at").eq("player_id", playerId).order("seen_at", { ascending: false }).limit(1).maybeSingle();
  return data ?? null;
}

/** Именно это подключение уже привязано к игроку */
export async function isVoiceLinked(playerId: string, uid: string): Promise<boolean> {
  const { data } = await db().from("voice_links").select("ts_uid").eq("player_id", playerId).eq("ts_uid", uid).maybeSingle();
  return !!data;
}

/** Сколько подключений помним за игроком: на ПК клуба идентификатор бывает новым после каждой загрузки */
const MAX_LINKS = 10;

/** Привязывает подключение TeamSpeak к профилю. Подключений у профиля несколько, у идентификатора профиль один: был за другим (ПК клуба) — переходит */
export async function linkVoice(playerId: string, uid: string, nick: string): Promise<boolean> {
  const now = new Date().toISOString();
  const { error } = await db().from("voice_links").upsert({ player_id: playerId, ts_uid: uid, ts_nick: cleanNick(nick), linked_at: now, seen_at: now }, { onConflict: "ts_uid" });
  if (error) return false;
  const { data: old } = await db().from("voice_links").select("ts_uid").eq("player_id", playerId).order("seen_at", { ascending: false }).range(MAX_LINKS, MAX_LINKS + 50);
  if (old?.length) await db().from("voice_links").delete().in("ts_uid", old.map((r) => r.ts_uid));
  return true;
}

// ───────────────────────── вход по кнопке сайта

/** Нажатие «Войти в TeamSpeak» ждёт подключения столько (мс) */
const JOIN_MS = 3 * 60_000;
export type VoiceJoin = { playerId: string; nick: string; ip: string; at: number };
export type VoiceClient = { uid: string; nick: string; ip?: string | null };

/** Нажатия живут в памяти сайта: одна копия на все обработчики; выкладка посреди входа — игрок привяжется по ссылке */
const joins = ((globalThis as { __voiceJoins?: Map<string, VoiceJoin> }).__voiceJoins ??= new Map<string, VoiceJoin>());

/** Ник для TeamSpeak: 3–30 знаков, без управляющих; слишком короткий — дополняем */
export const tsNick = (nickname: string) => cleanNick(nickname).slice(0, 30).trim().padEnd(3, "_");

/** Запоминает нажатие кнопки; возвращает ник, под которым программа зайдёт на сервер */
export function noteVoiceJoin(player: { id: string; nickname: string }, ip: string | null): string {
  const nick = tsNick(player.nickname);
  if (ip) joins.set(player.id, { playerId: player.id, nick, ip, at: Date.now() });
  return nick;
}

const plainIp = (ip: string) => ip.replace(/^\[|\]$/g, "").replace(/^::ffff:/i, "");

/**
 * Кто из зашедших в TeamSpeak только что нажал кнопку на сайте: совпали адрес и ник (если ник занят, TeamSpeak дописывает цифру).
 * Нет совпадения, их два или один идентификатор сейчас у нескольких подключений — не гадаем: игрок привяжется по ссылке бота.
 */
export function matchJoins(list: VoiceJoin[], clients: VoiceClient[], now: number): { playerId: string; uid: string; nick: string }[] {
  const times = new Map<string, number>();
  for (const c of clients) times.set(c.uid, (times.get(c.uid) ?? 0) + 1);
  const out: { playerId: string; uid: string; nick: string }[] = [];
  const taken = new Set<string>();
  for (const j of list) {
    if (now - j.at > JOIN_MS) continue;
    const want = j.nick.toLowerCase();
    const at = (exact: boolean) =>
      clients.filter((c) => {
        const nick = c.nick.trim().toLowerCase();
        return !!c.ip && plainIp(c.ip) === plainIp(j.ip) && times.get(c.uid) === 1 && (exact ? nick === want : nick.startsWith(want) && /^\d$/.test(nick.slice(want.length)));
      });
    const exact = at(true);
    const found = exact.length ? exact : at(false);
    if (found.length !== 1 || taken.has(found[0].uid)) continue;
    taken.add(found[0].uid);
    out.push({ playerId: j.playerId, uid: found[0].uid, nick: found[0].nick });
  }
  return out;
}

export async function unlinkVoice(by: { playerId: string } | { uid: string }) {
  const q = db().from("voice_links").delete();
  await ("playerId" in by ? q.eq("player_id", by.playerId) : q.eq("ts_uid", by.uid));
}

/** Кто из игроков сейчас на сервере TeamSpeak с привязкой — для отметки «в голосе» в лобби */
export async function voiceOnline(playerIds: string[]): Promise<Set<string>> {
  if (!playerIds.length) return new Set();
  const { data } = await db()
    .from("voice_links")
    .select("player_id")
    .in("player_id", playerIds)
    .gt("seen_at", new Date(Date.now() - VOICE_ONLINE_MS).toISOString());
  return new Set((data ?? []).map((r) => r.player_id));
}

export type VoiceRoom = {
  /** постоянный ключ комнаты: код лобби и слот команды — по нему бот узнаёт свою комнату после перезапуска */
  key: string;
  name: string;
  /** идентификаторы TeamSpeak игроков команды (только привязанные) */
  uids: string[];
};

/** Название канала TeamSpeak — до 40 знаков */
export function roomName(team: string, code: string) {
  const tail = ` · ${code}`;
  return `${team.trim().slice(0, 40 - tail.length) || "Команда"}${tail}`;
}

/** Комната на каждую команду лобби, в котором идёт игра. Матч большого лобби играется в своей комнате-лобби, но команды сидят в комнатах общего */
export function roomsOf(
  lobbies: Pick<Lobby, "id" | "code" | "settings" | "team1_name" | "team2_name" | "bracket">[],
  members: { lobby_id: string; player_id: string; slot: string }[],
  uidOf: Map<string, string[]>,
): VoiceRoom[] {
  const rooms: VoiceRoom[] = [];
  for (const lobby of lobbies) {
    if (lobby.settings?.cup_of) continue;
    const many = cupTeams(lobby.settings?.players ?? 0) > 0;
    const names = many ? ((lobby.bracket as { names?: string[] } | null)?.names ?? []) : [lobby.team1_name, lobby.team2_name];
    const bySlot = new Map<TeamSlot, string[]>();
    for (const m of members) {
      if (m.lobby_id !== lobby.id || !isTeamSlot(m.slot)) continue;
      const list = bySlot.get(m.slot) ?? [];
      list.push(...(uidOf.get(m.player_id) ?? []));
      bySlot.set(m.slot, list);
    }
    const used = new Set<string>();
    for (const slot of [...bySlot.keys()].sort()) {
      const i = Number(slot.slice(4)) - 1;
      let name = roomName(names[i] || `Команда ${i + 1}`, lobby.code);
      // две команды с одним названием — каналы TeamSpeak должны различаться
      if (used.has(name)) name = roomName(`${i + 1}. ${names[i] || "Команда"}`, lobby.code);
      used.add(name);
      rooms.push({ key: `${lobby.code}:${slot}`, name, uids: bySlot.get(slot)! });
    }
  }
  return rooms;
}

export type VoiceSync = {
  /** привязанные игроки из присланного списка; player_id — по нему бот считает часы и ранг */
  links: { uid: string; nickname: string; player_id: string }[];
  rooms: VoiceRoom[];
  /** привязаны прямо сейчас — по кнопке сайта */
  joined: string[];
  /** капитаны команд в идущих лобби — метка «Капитан матча» */
  captains: string[];
};

/** Капитаны, назначенные в лобби: выбор игроков или сетка большого лобби */
export function namedCaptains(lobbies: { settings: Lobby["settings"] | null; draft?: unknown; bracket: unknown }[]): string[] {
  const out = new Set<string>();
  for (const l of lobbies) {
    if (l.settings?.cup_of) continue;
    const draft = (l.draft as { captains?: string[] } | null)?.captains;
    const planned = cupTeams(l.settings?.players ?? 0) > 0 ? (l.bracket as { rosters?: string[][] } | null)?.rosters?.map((r) => r[0]) : undefined;
    for (const id of planned ?? draft ?? []) if (id) out.add(id);
  }
  return [...out];
}

/**
 * Опрос бота: отмечает привязанных игроков «на сервере»
 * и отвечает, кто привязан и какие комнаты команд нужны сейчас.
 * Ошибка базы — исключение, а не пустой ответ: по пустому ответу бот распустил бы комнаты посреди матча.
 */
export async function voiceSync(clients: VoiceClient[]): Promise<VoiceSync> {
  const online = [...new Set(clients.map((c) => c.uid))];
  const now = Date.now();
  const joined: string[] = [];
  for (const j of joins.values()) if (now - j.at > JOIN_MS) joins.delete(j.playerId);
  for (const m of matchJoins([...joins.values()], clients, now)) {
    if (!(await linkVoice(m.playerId, m.uid, m.nick))) continue;
    joins.delete(m.playerId);
    joined.push(m.uid);
  }
  if (online.length) {
    await db()
      .from("voice_links")
      .update({ seen_at: new Date(now).toISOString() })
      .in("ts_uid", online)
      .lt("seen_at", new Date(now - SEEN_WRITE_MS).toISOString())
      .throwOnError();
  }

  const { data: rows } = await db().from("voice_links").select("player_id, ts_uid, player:players(nickname)").in("ts_uid", online).throwOnError();
  const linked = rows ?? [];
  const links = linked.map((r) => ({ uid: r.ts_uid, nickname: r.player?.nickname ?? "", player_id: r.player_id }));

  const { data: lobbies } = await db().from("lobbies").select("id, code, settings, team1_name, team2_name, bracket, draft").eq("status", "playing").throwOnError();
  if (!lobbies?.length) return { links, rooms: [], joined, captains: [] };
  const { data: members } = await db()
    .from("lobby_members")
    .select("lobby_id, player_id, slot")
    .in(
      "lobby_id",
      lobbies.map((l) => l.id),
    )
    .like("slot", "team%")
    .throwOnError();
  const uidOf = new Map<string, string[]>();
  for (const r of linked) uidOf.set(r.player_id, [...(uidOf.get(r.player_id) ?? []), r.ts_uid]);
  const captains = namedCaptains(lobbies as unknown as Parameters<typeof namedCaptains>[0]).flatMap((id) => uidOf.get(id) ?? []);
  return { links, rooms: roomsOf(lobbies as unknown as Parameters<typeof roomsOf>[0], members ?? [], uidOf), joined, captains };
}
