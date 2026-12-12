import { wakeAgent } from "@/lib/server/agent-wake";
import "server-only";
import { recentlyFreed } from "./server/freeing";
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db } from "./supabase";
import { AGENT_OFFLINE_AFTER_MS } from "./server/state";
import { modeOf } from "./modes";
import { makeT, tr, type T } from "./i18n/core";
import { getSetting } from "./settings";
import type { Json } from "./database.types";
import { vetoState, type VetoAction } from "./veto";
import { BOT_NAMES, lobbyCvars, mapsProblem, normalizeSettings, potBank, sideMode, type LobbySettings } from "./lobby-settings";
import { tierOf, tierRange, TIER_MIN_ELO } from "./tiers";
import { cupTeams, playerOut, snakeTurnN, type Cup } from "./cup-core";
import type { Tables, TablesUpdate } from "./database.types";
import type { Narrow, Player } from "./types";

// ───────────────────────── типы

/** Команды: в обычном лобби — team1 и team2; в лобби на 20–40 игроков — до восьми */
export type TeamSlot = "team1" | "team2" | "team3" | "team4" | "team5" | "team6" | "team7" | "team8";
export type Slot = TeamSlot | "wait" | "spec";
export const isTeamSlot = (s: string): s is TeamSlot => /^team[1-8]$/.test(s);
/** Слоты команд этого лобби: две или столько, на сколько игроков оно создано */
export const teamSlotsOf = (s: Pick<LobbySettings, "players">): TeamSlot[] => Array.from({ length: cupTeams(s.players) || 2 }, (_, i) => `team${i + 1}` as TeamSlot);

export type Lobby = Narrow<
  Tables<"lobbies">,
  {
    visibility: "public" | "closed" | "private";
    status: "waiting" | "playing" | "closed";
    settings: LobbySettings;
    bots: { team1: string[]; team2: string[] };
    /** snake — выбор змейкой 1-2-2-1 («Десятка»); n — сколько игроков уже выбрано */
    /** выбор игроков. free — капитаны назначены, а в команды игроки заходят сами, пока хост не начнёт игру (turn 0: ничьей очереди нет) */
    draft: { captains: string[]; turn: number; deadline: string; snake?: boolean; n?: number; free?: boolean; /** пики по порядку: кто, в какую команду, ход и n до пика — для «отменить последний пик» */ picks?: { p: string; team: number; n?: number }[] } | null;
  }
>;

export type LobbyMember = Narrow<Tables<"lobby_members">, { slot: Slot }>;

export type GamePlayer = { id: string; steam_id: string; nickname: string };
export type GameTeam = { name: string; players: GamePlayer[]; bots: string[] };
/** ct — команда, которая начинает карту за CT (стороны «по пикам»); нет — ножевой раунд или чередование */
export type GameMap = { map: string; team1_score: number; team2_score: number; status: "pending" | "live" | "finished"; winner: 1 | 2 | null; ct?: 1 | 2 | null };
/** side — сторона, которую на пикнутой карте выбрал соперник пикнувшего (стороны «по пикам») */
export type GameVeto = { step: number; team: 1 | 2 | null; action: "ban" | "pick" | "decider"; map: string; auto: boolean; side?: "ct" | "t"; side_auto?: boolean };

export type LobbyGame = Narrow<
  Tables<"lobby_games">,
  {
    status: "veto" | "waiting" | "live" | "finished" | "cancelled";
    settings: LobbySettings;
    team1: GameTeam;
    team2: GameTeam;
    veto: GameVeto[];
    maps: GameMap[];
    winner: 1 | 2 | null;
    server_state: "loading" | "ready" | "error" | null;
  }
>;

export const ONLINE_MS = 45_000; // игрок «в лобби», если страница опрашивала сервер за это время
const HOST_AWAY_MS = 3 * 60_000; // хост пропал — хост переходит к следующему
/** Лобби в ожидании, где ни у кого не открыта страница столько времени, закрывается само */
export const ABANDONED_MS = 2 * 60_000;
export const READY_CHECK_SECONDS = 30;
/** Срок хода капитана. «Без ограничения» — срок через год: авто-выбор не сработает, а метка хода всё равно меняется на каждом шаге */
const draftDeadline = (s: LobbySettings, from = Date.now()) => new Date(from + (s.pick_seconds || 365 * 86400) * 1000).toISOString();
export const LOBBY_VETO_SECONDS = 30;
/** Срок хода в вето карт — по настройкам игры (у старых игр настройки нет — 30 с). «Без ограничения» — срок через год, как в выборе игроков */
const vetoDeadline = (s: Pick<LobbySettings, "veto_seconds">) => new Date(Date.now() + (s.veto_seconds === 0 ? 365 * 86400 : s.veto_seconds || LOBBY_VETO_SECONDS) * 1000).toISOString();
/** Идёт ли вето этой игры без таймера */
export const vetoUntimed = (g: { settings: Pick<LobbySettings, "veto_seconds"> }) => g.settings?.veto_seconds === 0;

// ───────────────────────── мелочи

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function newCode(len = 6) {
  return Array.from({ length: len }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}
export const newToken = () => randomBytes(12).toString("base64url");

// scrypt асинхронный: синхронный блокировал event loop функции на каждый ввод пароля
const scryptAsync = promisify(scrypt) as (pw: string, salt: string, len: number) => Promise<Buffer>;

export async function hashPassword(pw: string) {
  const salt = randomBytes(12).toString("hex");
  return `${salt}:${(await scryptAsync(pw, salt, 32)).toString("hex")}`;
}
export async function checkPassword(pw: string, stored: string | null) {
  if (!stored) return true;
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const a = await scryptAsync(pw, salt, 32);
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
export function checkInvite(token: string | null | undefined, lobby: Pick<Lobby, "invite_token">) {
  if (!token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(lobby.invite_token);
  return a.length === b.length && timingSafeEqual(a, b);
}

const touch = (lobbyId: string, patch: TablesUpdate<"lobbies"> = {}) =>
  db().from("lobbies").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", lobbyId);

export async function systemMessage(lobbyId: string, body: string) {
  await db().from("lobby_messages").insert({ lobby_id: lobbyId, player_id: null, body: body.slice(0, 300) });
}

/** Античит лобби — из пульта (Античит → Настройки), не из настроек хоста */
async function withGuard<S extends LobbySettings>(s: S): Promise<S> {
  const { guardSettings } = await import("./guard");
  const g = await guardSettings();
  return { ...s, guard: g.lobby, guard_strict: g.lobbyStrict };
}

/** Строка lobbies → Lobby: jsonb-поля приводятся к доменным типам, настройки нормализуются */
async function parseLobby<R extends Tables<"lobbies">>(row: R | null): Promise<(Omit<R, keyof Lobby> & Lobby) | null> {
  const l = parseRow(row);
  return l && { ...l, settings: await withGuard(l.settings) };
}

/** То же без античита из пульта (для списка лобби: пульт читается один раз на весь список) */
function parseRow<R extends Tables<"lobbies">>(row: R | null): (Omit<R, keyof Lobby> & Lobby) | null {
  if (!row) return null;
  const bots = row.bots as Partial<Lobby["bots"]> | null;
  return {
    ...row,
    visibility: row.visibility as Lobby["visibility"],
    status: row.status as Lobby["status"],
    draft: row.draft as Lobby["draft"],
    settings: normalizeSettings(row.settings),
    bots: { team1: bots?.team1 ?? [], team2: bots?.team2 ?? [] },
  };
}

export async function getLobbyByCode(code: string) {
  const { data } = await db().from("lobbies").select("*").eq("code", code.toUpperCase()).maybeSingle();
  return parseLobby(data);
}

export async function getLobby(id: string) {
  const { data } = await db().from("lobbies").select("*").eq("id", id).maybeSingle();
  return parseLobby(data);
}

export async function getMembers(lobbyId: string) {
  const { data } = await db()
    .from("lobby_members")
    .select("*, player:players(id, steam_id, nickname, avatar_url, faceit_level, faceit_elo, is_banned, premium_until, premium_days, is_admin)")
    .eq("lobby_id", lobbyId)
    .order("joined_at");
  return (data ?? []) as (LobbyMember & { player: Pick<Player, "id" | "steam_id" | "nickname" | "avatar_url" | "faceit_level" | "faceit_elo" | "is_banned" | "premium_until" | "premium_days" | "is_admin"> })[];
}

export async function getGame(id: string) {
  const { data } = await db().from("lobby_games").select("*").eq("id", id).maybeSingle().throwOnError();
  if (!data) return null;
  const g = data as LobbyGame;
  g.settings = await withGuard(normalizeSettings(g.settings));
  return g;
}

export const isOnline = (m: Pick<LobbyMember, "last_seen_at">) => Date.now() - new Date(m.last_seen_at).getTime() < ONLINE_MS;

/** Активная игра игрока в любом лобби — нельзя быть в двух лобби одновременно */
export async function playerLobby(playerId: string) {
  const { data } = await db()
    .from("lobby_members")
    .select("lobby_id, lobby:lobbies!inner(code, status, settings, bracket)")
    .eq("player_id", playerId)
    .neq("lobby.status", "closed");
  // игрок большого лобби во время матча состоит и в комнате матча — ведём его туда, где он сейчас играет
  const rows = data ?? [];
  const row = rows.find((r) => (r.lobby.settings as { cup_of?: unknown } | null)?.cup_of) ?? rows[0];
  if (!row) return null;
  // released — команда игрока выбыла из сетки: лобби ещё открыто (сетка, чат), но открыть или занять другое не мешает
  const released = rows.length === 1 && row.lobby.status === "playing" && playerOut(row.lobby.bracket as Cup | null, playerId);
  return { id: row.lobby_id, code: row.lobby.code, released };
}

/** Игрок выбывшей команды уходит из большого лобби (сам или потому что открыл/занял другое). Сетка и составы в ней не меняются */
export async function leaveReleased(lobbyId: string, player: { id: string; nickname: string }) {
  const lobby = await getLobby(lobbyId);
  if (!lobby) return;
  await db().from("lobby_members").delete().eq("lobby_id", lobby.id).eq("player_id", player.id);
  await systemMessage(lobby.id, `${player.nickname} вышел из лобби`);
  if (lobby.host_id === player.id) await passHost(lobby, player.id);
  else await touch(lobby.id);
}

/** Сколько матчей игрок сыграл на сайте (турниры + лобби) — для фильтра входа */
export async function playedMatches(playerId: string) {
  const [{ data: t }, { data: l }] = await Promise.all([
    db().from("player_map_stats").select("match_id").eq("player_id", playerId).limit(1000),
    db().from("lobby_player_stats").select("game_id").eq("player_id", playerId).limit(1000),
  ]);
  return new Set((t ?? []).map((r) => r.match_id)).size + new Set((l ?? []).map((r) => r.game_id)).size;
}

/** Причина, по которой фильтр лобби не пускает игрока (null — пускает) */
export async function filterProblem(s: LobbySettings, p: Pick<Player, "id" | "faceit_level">, t: T = makeT("ru")) {
  if (!s.filter) return null;
  const lvl = p.faceit_level ?? 0;
  if (s.filter_faceit_min > 0 && lvl < s.filter_faceit_min) return t("Нужен уровень FACEIT от {n}", { n: s.filter_faceit_min });
  if (s.filter_faceit_max < 10 && lvl > s.filter_faceit_max) return t("Лобби для уровня FACEIT до {n}", { n: s.filter_faceit_max });
  if (s.filter_min_matches > 0 && (await playedMatches(p.id)) < s.filter_min_matches) {
    return t("Нужно хотя бы {n} сыгранных матчей на сайте", { n: s.filter_min_matches });
  }
  return null;
}

// ───────────────────────── «Десятка»

/** ELO игрока в «Десятке»: зафиксированное на старте выбора, иначе текущее из профиля */
export const potElo = (s: Pick<LobbySettings, "pot_elo">, p: { id: string; faceit_elo: number | null }) => s.pot_elo[p.id] ?? p.faceit_elo ?? null;

/**
 * Почему игрока не пускает «Десятка» (null — пускает): тир должен быть из допущенных организатором.
 * Игрок без рейтинга FACEIT считается тиром D (с 20.11.2026 — раньше без рейтинга не пускали вовсе).
 */
export function potProblem(s: LobbySettings, p: { faceit_elo: number | null; faceit_level: number | null }, t: T = makeT("ru")) {
  if (!s.pot) return null;
  if (!p.faceit_elo) return s.pot_tiers.includes("D") ? null : t("Эта игра для тиров {tiers} — без рейтинга FACEIT пускают только в игры с тиром D", { tiers: s.pot_tiers.join(", ") });
  const tier = tierOf(p.faceit_elo, p.faceit_level);
  if (!tier) return t("В «Десятку» пускают от {n} ELO FACEIT — у вас {elo} ELO", { n: TIER_MIN_ELO, elo: p.faceit_elo });
  if (!s.pot_tiers.includes(tier)) {
    return t("Эта игра для тиров {tiers} — у вас тир {tier} ({elo} ELO)", { tiers: s.pot_tiers.join(", "), tier, elo: p.faceit_elo });
  }
  return null;
}

/** Подпись тира для сообщений чата: «S (3000+)» */
export const tierText = (elo: number | null, level: number | null) => {
  const tier = tierOf(elo, level);
  return tier ? `${tier} (${tierRange(tier)})` : "—";
};

// ───────────────────────── хост

/** Хост ушёл или пропал → хостом становится следующий игрок (сначала из команд, потом остальные). Нет никого — лобби закрывается. */
export async function passHost(lobby: Lobby, leavingId: string | null) {
  const members = (await getMembers(lobby.id)).filter((m) => m.player_id !== leavingId);
  const online = members.filter(isOnline);
  const order = (list: typeof members) =>
    [...list].sort((a, b) => rankSlot(a.slot) - rankSlot(b.slot) || a.joined_at.localeCompare(b.joined_at));
  const next = order(online)[0] ?? order(members)[0];
  if (!next) {
    await closeLobby(lobby, "Лобби закрыто — в нём никого не осталось");
    return null;
  }
  // условное обновление: несколько одновременных опросов страницы передадут хоста один раз
  const { data } = await db()
    .from("lobbies")
    .update({ host_id: next.player_id, updated_at: new Date().toISOString() })
    .eq("id", lobby.id)
    .eq("host_id", lobby.host_id)
    .select("id");
  if (data?.length) await systemMessage(lobby.id, `Новый хост — ${next.player.nickname}`);
  return next.player_id;
}
const rankSlot = (s: Slot) => (isTeamSlot(s) ? 0 : s === "wait" ? 1 : 2);

export async function closeLobby(lobby: Lobby, reason: string) {
  await touch(lobby.id, { status: "closed", closed_at: new Date().toISOString(), ready_check_until: null, draft: null });
  await systemMessage(lobby.id, reason);
  // игра, которая ещё не на сервере, отменяется; идущую доигрывают
  await db().from("lobby_games").update({ status: "cancelled", note: tr("лобби закрыто") }).eq("lobby_id", lobby.id).in("status", ["veto"]);
  const { data: waiting } = await db()
    .from("lobby_games")
    .select("id, server_instance")
    .eq("lobby_id", lobby.id)
    .eq("status", "waiting");
  for (const g of waiting ?? []) {
    if (g.server_instance) await db().from("agent_commands").insert({ instance: g.server_instance, type: "end_match", payload: {} }).then((r) => (wakeAgent(), r));
    await db().from("lobby_games").update({ status: "cancelled", note: tr("лобби закрыто"), server_instance: null, server_state: null }).eq("id", g.id);
  }
  // комната матча большого лобби закрыта, а матч не сыгран — в сетке он ждёт перезапуска
  if (lobby.settings.cup_of) await (await import("./cup")).cupGameCancelled({ ...lobby, status: "closed" }, "комната закрыта");
}

/** Хост давно не открывал лобби — передаём хоста тому, кто на месте */
/** true — хост передан (лобби нужно перечитать) */
export async function checkHostAway(lobby: Lobby, members: LobbyMember[]) {
  // во время игры хост в CS2, а не на странице — не передаём
  if (lobby.status !== "waiting") return false;
  const host = members.find((m) => m.player_id === lobby.host_id);
  if (host && Date.now() - new Date(host.last_seen_at).getTime() < HOST_AWAY_MS) return false;
  if (!members.some((m) => m.player_id !== lobby.host_id && isOnline(m))) return false;
  await passHost(lobby, host ? null : lobby.host_id);
  return true;
}

// ───────────────────────── состав

export function teamCount(lobby: Lobby, members: LobbyMember[], team: TeamSlot) {
  return members.filter((m) => m.slot === team).length + (team === "team1" || team === "team2" ? lobby.bots[team].length : 0);
}

/** Можно ли поставить игрока в слот (без учёта прав) */
export function slotProblem(lobby: Lobby, members: LobbyMember[], slot: Slot, playerId: string, t: T = makeT("ru")) {
  const s = lobby.settings;
  const others = members.filter((m) => m.player_id !== playerId);
  if (isTeamSlot(slot)) {
    if (!teamSlotsOf(s).includes(slot)) return t("Такой команды в этом лобби нет");
    if (teamCount(lobby, others, slot) >= s.team_size) return t("В команде нет мест");
  } else if (slot === "wait") {
    if (others.filter((m) => m.slot === "wait").length >= s.max_waiting) return t("Список ожидания заполнен");
  } else if (others.filter((m) => m.slot === "spec").length >= s.max_spectators) {
    return t("Мест для наблюдателей нет");
  }
  return null;
}

export async function setSlot(lobbyId: string, playerId: string, slot: Slot) {
  await db().from("lobby_members").update({ slot, ready: false }).eq("lobby_id", lobbyId).eq("player_id", playerId);
  await touch(lobbyId);
}

/** Лишние в командах после уменьшения размера команды → в ожидание (боты убираются первыми) */
export async function fitTeams(lobby: Lobby) {
  const size = lobby.settings.team_size;
  const members = await getMembers(lobby.id);
  const bots = { team1: [...lobby.bots.team1], team2: [...lobby.bots.team2] };
  for (const team of ["team1", "team2"] as const) {
    const humans = members.filter((m) => m.slot === team);
    while (humans.length + bots[team].length > size && bots[team].length) bots[team].pop();
    for (const extra of humans.slice(size)) await setSlot(lobby.id, extra.player_id, "wait");
  }
  await touch(lobby.id, { bots });
}

export function nextBotName(lobby: Lobby) {
  const used = new Set([...lobby.bots.team1, ...lobby.bots.team2]);
  return BOT_NAMES.find((n) => !used.has(n)) ?? `Bot ${used.size + 1}`;
}

/** Капитаны команд: первый (по времени входа) игрок команды */
export function captainsOf(lobby: Lobby, members: (LobbyMember & { player?: { faceit_elo: number | null } })[]): (string | null)[] {
  if (lobby.draft) return lobby.draft.captains;
  // несколько команд: капитаны назначены перед выбором игроков и записаны в сетке (первый в составе)
  const planned = (lobby.bracket as { rosters?: string[][] } | null)?.rosters;
  if (cupTeams(lobby.settings.players) > 0) return teamSlotsOf(lobby.settings).map((slot, i) => (planned?.[i]?.[0] && members.some((m) => m.player_id === planned[i][0] && m.slot === slot) ? planned[i][0] : null));
  if (lobby.settings.pot) {
    // «Десятка»: капитан — самый высокий по ELO в команде (он же действует в вето)
    const elo = (m: (typeof members)[number]) => lobby.settings.pot_elo[m.player_id] ?? m.player?.faceit_elo ?? 0;
    const top = (team: Slot) => members.filter((m) => m.slot === team).sort((a, b) => elo(b) - elo(a) || a.joined_at.localeCompare(b.joined_at))[0]?.player_id ?? null;
    return [top("team1"), top("team2")];
  }
  const first = (team: Slot) => members.filter((m) => m.slot === team).sort((a, b) => a.joined_at.localeCompare(b.joined_at))[0]?.player_id ?? null;
  return [first("team1"), first("team2")];
}

// ───────────────────────── драфт капитанов

export async function startDraft(lobby: Lobby, captains: string[], opts: { snake?: boolean; free?: boolean; settings?: LobbySettings; teamNames?: string[] } = {}) {
  const members = await getMembers(lobby.id);
  // все, кроме капитанов, из команд — в ожидание
  for (const m of members) {
    const i = captains.indexOf(m.player_id);
    if (i >= 0) await setSlot(lobby.id, m.player_id, `team${i + 1}` as TeamSlot);
    else if (isTeamSlot(m.slot)) await setSlot(lobby.id, m.player_id, "wait");
  }
  // несколько команд: названия и капитаны хранятся в сетке — в лобби поля есть только для двух команд
  const many = captains.length > 2;
  const names = captains.map((_, i) => opts.teamNames?.[i] ?? `Команда ${i + 1}`);
  await touch(lobby.id, {
    ...(many && { bracket: { format: (opts.settings ?? lobby.settings).cup_format, names, rosters: captains.map((id) => [id]), matches: [], state: "done", champion: null, started_at: new Date().toISOString() } }),
    draft: { captains, turn: opts.free ? 0 : 1, deadline: draftDeadline(opts.settings ?? lobby.settings), ...(opts.free ? { free: true } : opts.snake && { snake: true, n: 0 }) },
    bots: { team1: [], team2: [] },
    ready_check_until: null,
    ...(opts.settings && { settings: opts.settings }),
    ...(opts.teamNames && !many && { team1_name: opts.teamNames[0], team2_name: opts.teamNames[1] }),
  });
  const name = (id: string) => members.find((m) => m.player_id === id)?.player.nickname ?? "капитан";
  await systemMessage(
    lobby.id,
    opts.free
      ? `Капитаны: ${captains.map(name).join(", ")}. Каждый игрок сам заходит в команду своего капитана.`
      : opts.snake
      ? `Выбор игроков: капитаны — ${captains.map(name).join(", ")}. Первым выбирает ${name(captains[0])}, дальше змейкой.`
      : `Драфт: капитаны ${name(captains[0])} и ${name(captains[1])}. Первым выбирает ${name(captains[0])}.`,
  );
}

// ───────────────────────── рычаги организатора во время выбора игроков (хост или администратор)

const teamNameOf = (nick: string) => `team_${nick}`.replace(/[\u0000-\u001f";#|]/g, "").slice(0, 24);

/**
 * Сменить капитана: новый — из ожидания (старый уходит в ожидание) или из той же команды (старый остаётся игроком).
 * Название «team_<ник старого>» меняется на «team_<ник нового>»; своё название команды не трогаем.
 */
export async function replaceCaptain(lobby: Lobby, oldId: string, newId: string, by: string): Promise<string | null> {
  const draft = lobby.draft;
  if (!draft || draft.free) return "Выбор игроков не идёт";
  const i = draft.captains.indexOf(oldId);
  if (i < 0) return "Этот игрок не капитан";
  if (draft.captains.includes(newId)) return "Он уже капитан";
  const members = await getMembers(lobby.id);
  const oldM = members.find((m) => m.player_id === oldId), newM = members.find((m) => m.player_id === newId);
  if (!newM || (newM.slot !== "wait" && newM.slot !== `team${i + 1}`)) return "Капитаном можно сделать игрока из ожидания или из этой же команды";
  const captains = draft.captains.map((id, k) => (k === i ? newId : id));
  const many = captains.length > 2;
  const cup = (lobby.bracket as { names?: string[]; rosters?: string[][] } | null) ?? null;
  const oldName = oldM ? teamNameOf(oldM.player.nickname) : "";
  const rename = (n: string | null | undefined) => (n === oldName ? teamNameOf(newM.player.nickname) : n);
  await touch(lobby.id, {
    draft: { ...draft, captains },
    ...(many && cup?.names && { bracket: { ...cup, names: cup.names.map((n, k) => (k === i ? rename(n) : n)), rosters: (cup.rosters ?? []).map((r, k) => (k === i ? [newId] : r)) } as unknown as Json }),
    ...(!many && i === 0 && { team1_name: rename(lobby.team1_name) ?? lobby.team1_name }),
    ...(!many && i === 1 && { team2_name: rename(lobby.team2_name) ?? lobby.team2_name }),
  });
  if (newM.slot === "wait") {
    await setSlot(lobby.id, oldId, "wait");
    await setSlot(lobby.id, newId, `team${i + 1}` as TeamSlot);
  }
  await systemMessage(lobby.id, `${by}: капитан команды ${i + 1} — ${newM.player.nickname} вместо ${oldM?.player.nickname ?? "прежнего"}.${newM.slot === "wait" ? ` ${oldM?.player.nickname ?? "Прежний капитан"} снова в списке, его можно выбрать.` : ""}`);
  return null;
}

/** Отменить последний пик: игрок возвращается в ожидание, ход — снова у той команды */
export async function undoLastPick(lobby: Lobby, by: string): Promise<string | null> {
  const draft = lobby.draft;
  if (!draft || draft.free) return "Выбор игроков не идёт";
  const last = draft.picks?.at(-1);
  if (!last) return "Отменять нечего — пиков ещё не было (или они сделаны до обновления сайта)";
  const members = await getMembers(lobby.id);
  const m = members.find((x) => x.player_id === last.p);
  await setSlot(lobby.id, last.p, "wait");
  await touch(lobby.id, { draft: { ...draft, turn: last.team, ...(draft.snake && { n: last.n ?? Math.max(0, (draft.n ?? 1) - 1) }), picks: draft.picks!.slice(0, -1), deadline: draftDeadline(lobby.settings) } });
  await systemMessage(lobby.id, `${by} отменил пик: ${m?.player.nickname ?? "игрок"} снова в списке, выбирает команда ${last.team}.`);
  return null;
}

/** Начать выбор заново: все, кроме капитанов, — в ожидание; капитаны и названия команд те же */
export async function restartDraft(lobby: Lobby, by: string): Promise<string | null> {
  const draft = lobby.draft;
  if (!draft) return "Выбор игроков не идёт";
  const names = (lobby.bracket as { names?: string[] } | null)?.names ?? (draft.captains.length === 2 ? [lobby.team1_name ?? "", lobby.team2_name ?? ""] : undefined);
  await startDraft(lobby, draft.captains, { snake: draft.snake, free: draft.free, teamNames: names?.filter(Boolean).length === draft.captains.length ? names : undefined });
  await systemMessage(lobby.id, `${by} начал выбор игроков заново.`);
  return null;
}

/** Капитан берёт игрока из ожидания. Драфт заканчивается, когда команды полные или выбирать некого. */
export async function draftPick(lobby: Lobby, pickedId: string, auto = false, t: T = makeT("ru")) {
  if (!lobby.draft || lobby.draft.free) return t("Драфт не идёт");
  const members = await getMembers(lobby.id);
  const picked = members.find((m) => m.player_id === pickedId && m.slot === "wait");
  if (!picked) return t("Этого игрока нельзя выбрать");
  if (!auto) {
    // забираем ход условным обновлением: двойной клик или авто-пик в ту же секунду не возьмут двух игроков
    const { data } = await db()
      .from("lobbies")
      .update({ draft: { ...lobby.draft, deadline: draftDeadline(lobby.settings) } })
      .eq("id", lobby.id)
      .eq("draft->>deadline", lobby.draft.deadline)
      .select("id");
    if (!data?.length) return t("Ход уже сделан — обновите страницу");
  }
  const teams = lobby.draft.captains.length;
  const team = `team${lobby.draft.turn}` as TeamSlot;
  const names = teams > 2 ? ((lobby.bracket as { names?: string[] } | null)?.names ?? []) : [lobby.team1_name, lobby.team2_name];
  await setSlot(lobby.id, pickedId, team);
  await systemMessage(lobby.id, `${auto ? "Время вышло — " : ""}${names[lobby.draft.turn - 1] ?? `Команда ${lobby.draft.turn}`} берёт ${picked.player.nickname}`);
  const after = await getMembers(lobby.id);
  const size = lobby.settings.team_size;
  const full = (turn: number) => after.filter((m) => m.slot === `team${turn}`).length >= size;
  const pool = after.filter((m) => m.slot === "wait").length;
  if (pool === 0 || Array.from({ length: teams }, (_, i) => i + 1).every(full)) {
    await touch(lobby.id, { draft: null });
    await systemMessage(lobby.id, "Драфт окончен");
    return null;
  }
  // обычный драфт — по очереди; «Десятка» — змейкой 1-2-2-1. Полная команда пропускает ход
  let n = (lobby.draft.n ?? 0) + 1;
  let turn = lobby.draft.snake ? snakeTurnN(n, teams) : (lobby.draft.turn % teams) + 1;
  for (let guard = 0; full(turn) && guard < teams * 2; guard++) {
    n++;
    turn = lobby.draft.snake ? snakeTurnN(n, teams) : (turn % teams) + 1;
  }
  const picks = [...(lobby.draft.picks ?? []), { p: pickedId, team: lobby.draft.turn, ...(lobby.draft.snake && { n: lobby.draft.n ?? 0 }) }];
  await touch(lobby.id, { draft: { ...lobby.draft, turn, ...(lobby.draft.snake && { n }), picks, deadline: draftDeadline(lobby.settings) } });
  return null;
}

// ───────────────────────── старт игры

/** Что мешает начать игру (null — можно) */
export function startProblem(lobby: Lobby, members: LobbyMember[], t: T = makeT("ru")) {
  if (lobby.status !== "waiting") return t("Игра уже идёт");
  if (lobby.draft && !lobby.draft.free) return t("Сначала закончите драфт");
  if (cupTeams(lobby.settings.players) > 0) return t("В этом лобби несколько команд — матчи запускаются кнопкой «Начать матчи»");
  const maps = mapsProblem(lobby.settings, t);
  if (maps) return maps;
  const h1 = members.filter((m) => m.slot === "team1").length;
  const h2 = members.filter((m) => m.slot === "team2").length;
  if (h1 + h2 === 0) return t("В командах никого нет");
  if (lobby.settings.pot && (h1 !== lobby.settings.team_size || h2 !== lobby.settings.team_size)) {
    return t("В «Десятке» играют {n} на {n} — соберите составы выбором капитанов", { n: lobby.settings.team_size });
  }
  const c1 = teamCount(lobby, members, "team1");
  const c2 = teamCount(lobby, members, "team2");
  if (c1 === 0 || c2 === 0) return t("В каждой команде должен быть хотя бы один игрок или бот");
  if (c1 !== c2) return t("Команды неравные: {c1} против {c2} — добавьте игрока или бота", { c1, c2 });
  return null;
}

/** Создаёт игру по текущему составу и настройкам: вето или сразу карты, дальше — ожидание сервера */
export async function createGame(lobby: Lobby) {
  const members = await getMembers(lobby.id);
  const s = lobby.settings;
  const captains = captainsOf(lobby, members);
  // капитан — первым в составе: он действует в вето
  const team = (slot: Slot, name: string, bots: string[]): GameTeam => ({
    name,
    players: members
      .filter((m) => m.slot === slot)
      .sort((a, b) => Number(captains.includes(b.player_id)) - Number(captains.includes(a.player_id)))
      .map((m) => ({ id: m.player_id, steam_id: m.player.steam_id, nickname: m.player.nickname })),
    bots,
  });
  let maps: GameMap[] = [];
  let status: LobbyGame["status"] = "waiting";
  const blank = (map: string): GameMap => ({ map, team1_score: 0, team2_score: 0, status: "pending", winner: null });
  if (s.map_choice === "host") maps = s.maps.slice(0, s.best_of).map(blank);
  else if (s.map_choice === "random") {
    const pool = [...s.maps];
    for (let i = 0; i < s.best_of; i++) {
      if (!pool.length) pool.push(...s.maps); // карт меньше, чем BO — повторяем
      maps.push(blank(pool.splice(randomInt(pool.length), 1)[0]));
    }
  } else status = "veto";

  const { data, error } = await db()
    .from("lobby_games")
    .insert({
      lobby_id: lobby.id,
      status,
      best_of: s.best_of,
      settings: s,
      team1: team("team1", lobby.team1_name, lobby.bots.team1),
      team2: team("team2", lobby.team2_name, lobby.bots.team2),
      veto_pool: status === "veto" ? s.maps : [],
      veto_deadline: status === "veto" ? vetoDeadline(s) : null,
      maps,
      note: status === "veto" ? null : tr("ждём свободный сервер"),
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  await touch(lobby.id, { status: "playing", current_game_id: data.id, ready_check_until: null, draft: null });
  await db().from("lobby_members").update({ ready: false }).eq("lobby_id", lobby.id);
  await systemMessage(lobby.id, status === "veto" ? "Игра создана — капитаны выбирают карты" : `Игра создана: ${maps.map((m) => mapTitle(m.map)).join(", ")}. Ищем сервер…`);
  return data as LobbyGame;
}

export const mapTitle = (m: string) => {
  const name = m.split("@")[0].replace(/^(de|cs|aim|awp)_/, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
};

// ───────────────────────── вето лобби

const toVeto = (g: LobbyGame): VetoAction[] =>
  g.veto.map((v) => ({ step: v.step, team_id: v.team ? String(v.team) : null, action: v.action, map_name: v.map }));

export function lobbyVetoState(g: LobbyGame) {
  return vetoState(g.best_of, g.veto_pool, toVeto(g));
}

/** Стороны «по пикам»: на пикнутой карте сторону выбирает соперник пикнувшего, решающая карта — ножевой */
export const sidesByPick = (g: Pick<LobbyGame, "settings" | "best_of">) =>
  !!g.settings && sideMode({ ...g.settings, map_choice: "veto", best_of: g.best_of as 1 | 3 | 5 }) === "pick";

/** Пик, после которого соперник ещё не выбрал сторону (вето ждёт этого выбора); null — такого нет */
export function lobbySidePending(g: LobbyGame): GameVeto | null {
  const last = g.veto[g.veto.length - 1];
  return last && last.action === "pick" && !last.side && last.team && sidesByPick(g) ? last : null;
}

/** Чей сейчас ход в выборе карт: бан, пик или выбор стороны на только что пикнутой карте */
export function lobbyTurn(g: LobbyGame): { team: 1 | 2; action: "ban" | "pick" | "side"; map: string | null } | null {
  const pending = lobbySidePending(g);
  if (pending) return { team: pending.team === 1 ? 2 : 1, action: "side", map: pending.map };
  const cur = lobbyVetoState(g).current;
  return cur && cur.team && cur.action !== "decider" ? { team: cur.team, action: cur.action, map: null } : null;
}

/** Кто начинает карту за CT: сторону выбирал соперник пикнувшего */
const ctTeam = (v: GameVeto): 1 | 2 | null => (v.action === "pick" && v.team && v.side ? (v.side === "ct" ? (v.team === 1 ? 2 : 1) : v.team) : null);

/** Сохраняет шаги; если карт для выбора не осталось — дописывает decider, карты серии, и игра ждёт сервер */
async function saveVeto(g: LobbyGame, veto: GameVeto[], t: T) {
  const next = vetoState(g.best_of, g.veto_pool, toVeto({ ...g, veto }));
  const patch: TablesUpdate<"lobby_games"> = { veto, veto_deadline: vetoDeadline(g.settings ?? { veto_seconds: 30 }) };
  if (next.current?.action === "decider" && !lobbySidePending({ ...g, veto })) {
    veto.push({ step: next.current.step, team: null, action: "decider", map: next.remaining[0], auto: true });
    const maps = veto
      .filter((v) => v.action === "pick" || v.action === "decider")
      .map((v) => ({ map: v.map, team1_score: 0, team2_score: 0, status: "pending" as const, winner: null, ...(ctTeam(v) && { ct: ctTeam(v) }) }));
    Object.assign(patch, { veto, maps, status: "waiting", veto_deadline: null, note: tr("ждём свободный сервер") });
  }
  // защита от двойного шага: дедлайн меняется на каждом шаге — обновляем, только если он тот же, что мы прочитали
  let q = db().from("lobby_games").update(patch).eq("id", g.id).eq("status", "veto");
  q = g.veto_deadline ? q.eq("veto_deadline", g.veto_deadline) : q.is("veto_deadline", null);
  const { data } = await q.select("id");
  if (!data?.length) return t("Не удалось — обновите страницу");
  return null;
}

/** Шаг вето (капитан или авто по таймеру). Последняя карта — decider, дальше ждём сервер. */
export async function lobbyVetoAct(g: LobbyGame, map: string, auto: boolean, t: T = makeT("ru")) {
  if (lobbySidePending(g)) return t("Сначала соперник выбирает сторону на пикнутой карте");
  const state = lobbyVetoState(g);
  if (!state.current || state.current.action === "decider") return t("Вето завершено");
  if (!state.remaining.includes(map)) return t("Эта карта уже выбрана");
  return saveVeto(g, [...g.veto, { step: state.current.step, team: state.current.team, action: state.current.action, map, auto }], t);
}

/** Выбор стороны на только что пикнутой карте (капитан соперника или авто по таймеру — тогда CT) */
export async function lobbySideAct(g: LobbyGame, side: "ct" | "t", auto: boolean, t: T = makeT("ru")) {
  const pending = lobbySidePending(g);
  if (!pending) return t("Сейчас выбирать сторону не нужно");
  return saveVeto(g, g.veto.map((v) => (v === pending ? { ...v, side, ...(auto && { side_auto: true }) } : v)), t);
}

/** Время хода вышло: сторона — CT, карта — случайная */
async function vetoTimeout(g: LobbyGame) {
  if (lobbySidePending(g)) return lobbySideAct(g, "ct", true);
  const st = lobbyVetoState(g);
  if (st.remaining.length) return lobbyVetoAct(g, st.remaining[randomInt(st.remaining.length)], true);
  return null;
}

/**
 * Выбор карт заново: шаги стираются, пул карт тот же. Только пока игре не назначен сервер — условие стоит
 * в самом запросе, поэтому с назначением сервера (assign_game_server) не пересекается.
 * untimed — дальше без ограничения времени на ход.
 */
export async function restartVeto(g: LobbyGame, untimed: boolean, t: T = makeT("ru")) {
  if (!g.veto_pool.length) return t("В этой игре карты задаёт хост — выбора капитанов нет");
  const settings: LobbySettings = untimed ? { ...g.settings, veto_seconds: 0 } : g.settings;
  const { data } = await db()
    .from("lobby_games")
    .update({ status: "veto", veto: [], maps: [], note: null, settings, veto_deadline: vetoDeadline(settings ?? { veto_seconds: LOBBY_VETO_SECONDS }) })
    .eq("id", g.id)
    .in("status", ["veto", "waiting"])
    .is("server_instance", null)
    .select("id");
  if (!data?.length) return t("Сервер уже назначен — карты не перевыбрать. Отмените игру и начните заново");
  return null;
}

// ───────────────────────── фоновые задачи (на каждой синхронизации агента)

export async function lobbyTick() {
  const now = Date.now();
  // вето: время хода вышло → случайная карта
  const { data: vetoGames } = await db().from("lobby_games").select("*").eq("status", "veto").lt("veto_deadline", new Date(now).toISOString());
  for (const row of vetoGames ?? []) await vetoTimeout(row as LobbyGame);
  // драфт и проверка готовности
  const { data: due } = await db()
    .from("lobbies")
    .select("*")
    .neq("status", "closed")
    .or(`draft.not.is.null,ready_check_until.lt.${new Date(now).toISOString()}`);
  for (const row of due ?? []) await lobbyTimeouts((await parseLobby(row))!);
  await lobbyGameWatchdog();
  await closeAbandonedLobbies(now);
}

/**
 * Брошенные лобби: игроки ушли со страницы или закрыли вкладку, не нажав «Выйти».
 * Закрываются только ожидающие лобби (идущую игру не трогаем), когда ни один участник
 * не открывал страницу дольше ABANDONED_MS, и само лобби не менялось столько же.
 */
async function closeAbandonedLobbies(now: number) {
  const cutoff = new Date(now - ABANDONED_MS).toISOString();
  const { data: stale } = await db().from("lobbies").select("*").eq("status", "waiting").lt("updated_at", cutoff).limit(50);
  for (const row of stale ?? []) {
    const lobby = (await parseLobby(row))!;
    const { data: fresh } = await db().from("lobby_members").select("player_id").eq("lobby_id", lobby.id).gte("last_seen_at", cutoff).limit(1);
    if (fresh?.length) continue;
    await closeLobby(lobby, "Лобби закрыто — все ушли со страницы");
  }
}

/**
 * Истёкшие таймеры одного лобби (вызывается и из тика агента, и при опросе страницы лобби).
 * Каждое действие сначала «забирается» условным обновлением — два одновременных вызова не сделают его дважды.
 */
export async function lobbyTimeouts(lobby: Lobby) {
  const now = Date.now();
  if (lobby.draft && !lobby.draft.free && new Date(lobby.draft.deadline).getTime() <= now) {
    const { data } = await db()
      .from("lobbies")
      .update({ draft: { ...lobby.draft, deadline: draftDeadline(lobby.settings, now) } })
      .eq("id", lobby.id)
      .eq("draft->>deadline", lobby.draft.deadline)
      .select("id");
    if (data?.length) {
      const pool = (await getMembers(lobby.id)).filter((m) => m.slot === "wait");
      if (!pool.length) await touch(lobby.id, { draft: null });
      else await draftPick(lobby, pool[randomInt(pool.length)].player_id, true);
    }
  }
  if (lobby.status === "waiting" && lobby.ready_check_until && new Date(lobby.ready_check_until).getTime() <= now) {
    const { data } = await db()
      .from("lobbies")
      .update({ ready_check_until: null })
      .eq("id", lobby.id)
      .eq("ready_check_until", lobby.ready_check_until)
      .select("id");
    if (data?.length) await expireReadyCheck(lobby);
  }
  if (lobby.status === "playing" && lobby.current_game_id) {
    const g = await getGame(lobby.current_game_id);
    if (g?.status === "veto" && g.veto_deadline && new Date(g.veto_deadline).getTime() <= now) await vetoTimeout(g);
  }
}

/** Есть ли у лобби истёкший таймер (чтобы не дёргать базу на каждом опросе) */
export function lobbyHasDue(lobby: Lobby, game: LobbyGame | null) {
  const now = Date.now();
  const past = (t: string | null | undefined) => !!t && new Date(t).getTime() <= now;
  return (!lobby.draft?.free && past(lobby.draft?.deadline)) || past(lobby.ready_check_until) || (game?.status === "veto" && past(game.veto_deadline));
}

export async function expireReadyCheck(lobby: Lobby) {
  const members = await getMembers(lobby.id);
  const late = members.filter((m) => isTeamSlot(m.slot) && !m.ready);
  for (const m of late) await setSlot(lobby.id, m.player_id, "wait");
  await touch(lobby.id, { ready_check_until: null });
  await db().from("lobby_members").update({ ready: false }).eq("lobby_id", lobby.id);
  await systemMessage(lobby.id, late.length ? `Не подтвердили готовность: ${late.map((m) => m.player.nickname).join(", ")} — переведены в ожидание` : "Проверка готовности отменена");
}

/** Все в командах готовы → старт (проверка готовности хоста или режим «все готовы») */
export async function maybeStartOnReady(lobbyId: string) {
  const lobby = await getLobby(lobbyId);
  if (!lobby || lobby.status !== "waiting") return false;
  const members = await getMembers(lobby.id);
  const inTeams = members.filter((m) => isTeamSlot(m.slot));
  if (!inTeams.length || inTeams.some((m) => !m.ready)) return false;
  if (!lobby.ready_check_until) {
    if (lobby.settings.start !== "all_ready") return false;
    // автостарт — только когда команды полные
    const size = lobby.settings.team_size;
    if (teamCount(lobby, members, "team1") < size || teamCount(lobby, members, "team2") < size) return false;
  }
  if (startProblem(lobby, members)) return false;
  // защита от двойного старта
  const { data } = await db().from("lobbies").update({ status: "playing" }).eq("id", lobby.id).eq("status", "waiting").select("id");
  if (!data?.length) return false;
  try {
    await createGame({ ...lobby, status: "waiting" });
  } catch (e) {
    // игра не создалась — лобби не должно зависнуть в «идёт игра»
    await touch(lobby.id, { status: "waiting", ready_check_until: null });
    await systemMessage(lobby.id, "Не удалось создать игру — попробуйте ещё раз");
    throw e;
  }
  return true;
}

// ───────────────────────── сервер

/**
 * Инстанс для игры лобби: помеченные «для лобби» (флаг выставляет server-balance.ts), запущенные, свободные.
 * Если ни один не помечен — любой свободный, пока нет турнира в check-in или «идёт» (серверы нужны турниру).
 */
export async function pickLobbyInstance() {
  const [{ data: all }, { data: host }, { data: m1 }, { data: m2 }, { data: active }] = await Promise.all([
    db().from("server_instances").select("name, running, gamestate, for_lobby").order("name"),
    db().from("server_host").select("last_seen_at, info").eq("id", "main").maybeSingle(),
    db().from("matches").select("server_instance").not("server_instance", "is", null).in("status", ["ready", "live"]),
    db().from("lobby_games").select("server_instance").not("server_instance", "is", null).in("status", ["waiting", "live"]),
    db().from("tournaments").select("id, is_private").in("status", ["checkin", "live"]),
  ]);
  const activeTournaments = active?.length ?? 0;
  const online = !!host?.last_seen_at && Date.now() - new Date(host.last_seen_at).getTime() < AGENT_OFFLINE_AFTER_MS;
  if (!online) return { inst: null, stopped: [] as string[], reason: tr("агент серверного ПК не на связи") };
  if ((host?.info as { busy?: string | null } | null)?.busy) return { inst: null, stopped: [] as string[], reason: tr("идёт обслуживание серверов") };
  const marked = (all ?? []).filter((i) => i.for_lobby);
  if (!marked.length && activeTournaments > 0) {
    // закрытый турнир не называем: просто «серверы заняты»
    const reason = active!.every((t) => t.is_private) ? tr("серверы сейчас заняты — лобби запустится позже") : tr("идёт турнир — серверы отданы турниру, лобби запустится после него");
    return { inst: null, stopped: [] as string[], reason };
  }
  const insts = marked.length ? marked : (all ?? []);
  const taken = new Set([...(m1 ?? []), ...(m2 ?? [])].map((r) => r.server_instance));
  const list = insts.filter((i) => !taken.has(i.name));
  // свободен только сервер, который сам ответил «матча нет». Пустое состояние у запущенного — он не отвечает
  // на команды (завис или ещё поднимается): 05.12.2026 игру лобби три минуты слали на зависший CS2-01
  const free = list.find((i) => i.running && i.gamestate === "none") ?? null;
  // сервер с меньшим номером только что отпустили (лобби закрыли — команда «закончить матч» ещё выполняется):
  // ждём его до 90 секунд, а не занимаем следующий — лобби остаются на первых серверах
  const busyRunning = list.filter((i) => i.running && (i.gamestate ?? "none") !== "none" && (!free || i.name < free.name));
  if (busyRunning.length && (await recentlyFreed(busyRunning.map((i) => i.name))).size) {
    return { inst: null, stopped: [] as string[], reason: tr("сервер освобождается — несколько секунд…") };
  }
  return { inst: free?.name ?? null, stopped: list.filter((i) => !i.running).map((i) => i.name), reason: null };
}

/** Игры, которые ждут сервер, → на свободный инстанс лобби. Выключенный инстанс лобби агент запускает сам. */
export async function assignLobbyServers(opts: { workshopBusy: (maps: string[], gameId: string) => Promise<boolean> }) {
  const { data } = await db()
    .from("lobby_games")
    .select("*")
    .eq("status", "waiting")
    .or("server_instance.is.null,server_state.eq.error")
    .order("created_at");
  for (const row of data ?? []) {
    const g = row as LobbyGame;
    if (g.server_instance && g.server_state === "error") {
      // прошлый сервер не справился — снимаем матч с него (иначе он так и останется занят) и ищем другой
      await db().from("agent_commands").insert({ instance: g.server_instance, type: "end_match", payload: {} }).then((r) => (wakeAgent(), r));
      await db()
        .from("lobby_games")
        .update({ server_instance: null, server_state: null, server_address: null, note: g.note ?? tr("ищем другой сервер") })
        .eq("id", g.id)
        .eq("server_state", "error");
      return; // новый сервер — на следующем тике, когда старый освободится
    }
    if (await opts.workshopBusy(g.maps.map((m) => m.map), g.id)) {
      await setNote(g, tr("карта из мастерской прогревается на сервере…"));
      continue;
    }
    const { inst, stopped, reason } = await pickLobbyInstance();
    if (!inst) {
      if (stopped.length) {
        // свободный инстанс выключен — запускаем (не чаще раза в 3 минуты)
        const since = new Date(Date.now() - 3 * 60_000).toISOString();
        const { count } = await db()
          .from("agent_commands")
          .select("id", { count: "exact", head: true })
          .eq("type", "start")
          .eq("instance", stopped[0])
          .gte("created_at", since);
        if (!count) await db().from("agent_commands").insert({ instance: stopped[0], type: "start", payload: { lobby: true } }).then((r) => (wakeAgent(), r));
        await setNote(g, `запускаем сервер ${stopped[0]}…`);
      } else {
        await setNote(g, reason ?? tr("все серверы для лобби заняты — ждём, когда освободится"));
      }
      return; // по одному за тик
    }
    const { error } = await db().rpc("assign_game_server", { p_game: g.id, p_instance: inst, p_lobby: true });
    if (error) throw new Error("Не удалось назначить сервер лобби", { cause: error });
    return;
  }
}

/**
 * Тёплый запасной: вне турниров один свободный сервер лобби держим запущенным, чтобы новая игра получала сервер сразу,
 * а не ждала холодный старт CS2 (замер 09.12.2026: ~8 с до готовности MatchZy, плюс круг назначения).
 * Заняли его — поднимаем следующий. Цена: ~1,3 ГБ памяти и 0,3% одного ядра на сервер в простое.
 * Проверяем не чаще раза в 30 с; серверы не гасим — как и раньше.
 */
const WARM_EVERY_MS = 30_000;
let warmCheckedAt = 0;
export async function keepWarmLobbyServer() {
  if (Date.now() - warmCheckedAt < WARM_EVERY_MS) return;
  warmCheckedAt = Date.now();
  const [{ isTournamentTime }, { hostBusy }] = await Promise.all([import("./server/server-balance"), import("./server/state")]);
  if (await isTournamentTime()) return; // в турнирное время серверы раздаёт server-balance
  const { data: host } = await db().from("server_host").select("info").eq("id", "main").maybeSingle();
  if (hostBusy(host as Parameters<typeof hostBusy>[0]).host) return; // обновление или обслуживание ПК
  const { inst, stopped, reason } = await pickLobbyInstance();
  if (inst || reason || !stopped.length) return; // свободный уже есть, агент не на связи или запускать нечего
  const since = new Date(Date.now() - 3 * 60_000).toISOString();
  const { count } = await db()
    .from("agent_commands")
    .select("id", { count: "exact", head: true })
    .eq("type", "start")
    .eq("instance", stopped[0])
    .gte("created_at", since);
  if (count) return;
  await db().from("agent_commands").insert({ instance: stopped[0], type: "start", payload: { lobby: true, warm: true } });
  wakeAgent();
}

async function setNote(g: LobbyGame, note: string) {
  if (g.note !== note) await db().from("lobby_games").update({ note }).eq("id", g.id);
}

/**
 * Адрес игры лобби. Сеть «Интернет» — адрес пересылки через VPS (INTERNET_IP), если задан:
 * игроки из дома заходят на VPS, тот передаёт их в клуб по туннелю. Иначе явно заданный адрес
 * игрокам (PLAYER_IP) важнее сети лобби; без него LAN — адрес агента, интернет — UPnP.
 */
export async function lobbyAddress(g: LobbyGame, lanIp: string | null, upnpIp: string | null) {
  if (g.settings.network === "internet") {
    const internet = ((await getSetting("INTERNET_IP")) ?? "").trim();
    if (internet) return internet;
  }
  const configured = ((await getSetting("PLAYER_IP")) ?? "").trim();
  if (configured) return configured;
  return g.settings.network === "lan" ? lanIp || upnpIp : upnpIp || lanIp;
}

/** Конфиг MatchZy для игры лобби */
export async function buildLobbyConfig(gameId: string, observers: [string, string][]) {
  const g = await getGame(gameId);
  if (!g || g.maps.length === 0 || g.status === "cancelled" || g.status === "finished") return null;
  const s = g.settings;
  const players = (t: GameTeam) => Object.fromEntries(t.players.map((p) => [p.steam_id, p.nickname]));
  const humans = g.team1.players.length + g.team2.players.length;
  const bots = g.team1.bots.length + g.team2.bots.length;
  const inGame = new Set([...g.team1.players, ...g.team2.players].map((p) => p.steam_id));
  const { data: specs } = await db()
    .from("lobby_members")
    .select("player:players(steam_id, nickname)")
    .eq("lobby_id", g.lobby_id)
    .eq("slot", "spec");
  const spectators = [
    ...(specs ?? []).map((r) => [r.player.steam_id, r.player.nickname] as [string, string]),
    ...observers,
  ].filter(([id]) => !inGame.has(id));
  const perTeam = Math.max(g.team1.players.length + g.team1.bots.length, g.team2.players.length + g.team2.bots.length, 1);
  return {
    matchid: g.matchzy_id,
    team1: { name: g.team1.name, tag: "A", players: players(g.team1) },
    team2: { name: g.team2.name, tag: "B", players: players(g.team2) },
    num_maps: g.best_of,
    maplist: g.maps.map((m) => (m.map.includes("@") ? m.map.split("@")[1] : m.map)),
    // по пикам: сторону на карте выбрал соперник пикнувшего, на решающей (и без выбора) — ножевой
    map_sides: g.maps.map((m, i) => {
      const mode = sideMode({ ...s, best_of: g.best_of as 1 | 3 | 5 });
      if (mode === "pick" && g.veto_pool.length) return m.ct ? `team${m.ct}_ct` : "knife";
      return mode === "swap" ? (i % 2 === 0 ? "team1_ct" : "team2_ct") : "knife";
    }),
    skip_veto: true,
    clinch_series: true,
    players_per_team: perTeam,
    // боты MatchZy не считает — готовыми должны быть люди
    min_players_to_ready: Math.max(1, humans),
    wingman: modeOf(s.mode).wingman,
    min_spectators_to_ready: 0,
    spectators: { players: Object.fromEntries(spectators) },
    cvars: lobbyCvars(s, bots, humans),
  };
}

/** cvars, которые агент держит весь матч: числа и однословные строки (bot_quota_mode — MatchZy сбрасывает его в competitive) */
export async function lobbyEnforce(gameId: string) {
  const g = await getGame(gameId);
  if (!g) return null;
  const humans = g.team1.players.length + g.team2.players.length;
  const bots = g.team1.bots.length + g.team2.bots.length;
  const all = lobbyCvars(g.settings, bots, humans);
  const keep = [
    "mp_maxrounds", "mp_freezetime", "mp_startmoney", "mp_maxmoney", "mp_damage_headshot_only",
    "sv_gravity", "sv_infinite_ammo", "bot_quota", "bot_quota_mode", "bot_join_after_player", "bot_difficulty", "tv_delay", "mp_match_restart_delay",
    // MatchZy загружает warmup/live.cfg после конфига матча и сбрасывает голосовые cvars.
    "sv_voiceenable", "sv_alltalk", "sv_deadtalk", "sv_full_alltalk",
    "sv_talk_enemy_living", "sv_talk_enemy_dead",
  ];
  const cvars = Object.fromEntries(
    keep.filter((k) => typeof all[k] === "number" || (typeof all[k] === "string" && /^[a-z_]+$/i.test(String(all[k])))).map((k) => [k, all[k] as number | string]),
  );
  return { matchid: g.matchzy_id, cvars };
}

/** Какую карту должен показать сервер (стандартная — id; workshop — по библиотеке прогрева) */
export function currentLobbyMap(g: LobbyGame) {
  return (g.maps.find((m) => m.status !== "finished") ?? g.maps[0])?.map ?? null;
}

// ───────────────────────── события MatchZy для игр лобби

type StatsPlayer = { steamid: string; name: string; stats: Record<string, number> };
type StatsTeam = { name?: string; score?: number; series_score?: number; players?: StatsPlayer[] };
export type LobbyEvent = {
  event: string;
  matchid?: number;
  map_number?: number;
  winner?: { side?: string; team?: string };
  team1?: StatsTeam;
  team2?: StatsTeam;
  team1_series_score?: number;
  team2_series_score?: number;
};

async function upsertLobbyStats(g: LobbyGame, mapNumber: number, ev: LobbyEvent) {
  const sides: [StatsTeam | undefined, 1 | 2][] = [
    [ev.team1, 1],
    [ev.team2, 2],
  ];
  // у ботов SteamID 0 — их не считаем
  const all = sides.flatMap(([t]) => t?.players ?? []).filter((p) => /^\d{17}$/.test(String(p.steamid)));
  if (!all.length) return;
  const { data: known } = await db().from("players").select("id, steam_id").in("steam_id", all.map((p) => String(p.steamid)));
  const ids = new Map((known ?? []).map((p) => [p.steam_id, p.id]));
  const rows = sides.flatMap(([t, team]) =>
    (t?.players ?? [])
      .filter((p) => /^\d{17}$/.test(String(p.steamid)))
      .map((p) => {
        const n = (k: string) => Number(p.stats?.[k] ?? 0) || 0;
        return {
          game_id: g.id,
          map_number: mapNumber,
          steam_id: String(p.steamid),
          player_id: ids.get(String(p.steamid)) ?? null,
          team,
          name: p.name,
          kills: n("kills"),
          deaths: n("deaths"),
          assists: n("assists"),
          damage: n("damage"),
          headshot_kills: n("headshot_kills"),
          rounds_played: n("rounds_played"),
          kast: n("kast"),
          first_kills: n("first_kills_t") + n("first_kills_ct"),
          clutch_wins: n("1v1") + n("1v2") + n("1v3") + n("1v4") + n("1v5"),
          mvp: n("mvp"),
          raw: p.stats ?? {},
          updated_at: new Date().toISOString(),
        };
      }),
  );
  await db().from("lobby_player_stats").upsert(rows, { onConflict: "game_id,map_number,steam_id" }).throwOnError();
}

/** Возвращает строки для чата игры (итог карты / матча) или null */
export async function handleLobbyEvent(ev: LobbyEvent): Promise<{ instance: string; lines: string[] } | null> {
  if (ev.matchid == null) return null;
  const { data } = await db().from("lobby_games").select("*").eq("matchzy_id", ev.matchid).maybeSingle().throwOnError();
  if (!data) return null;
  const g = data as LobbyGame;
  const idx = ev.map_number ?? 0;
  if (["going_live", "round_end"].includes(ev.event) && (g.status === "finished" || g.status === "cancelled" || g.maps[idx]?.status === "finished")) return null;
  const maps = [...g.maps];
  const setMap = (patch: Partial<GameMap>) => {
    if (maps[idx]) maps[idx] = { ...maps[idx], ...patch };
  };

  switch (ev.event) {
    case "going_live": {
      // series_start приходит сразу при загрузке конфига, ещё до игроков — «идёт» только с началом карты
      setMap({ status: "live" });
      await db()
        .from("lobby_games")
        .update({ status: g.status === "waiting" ? "live" : g.status, started_at: g.started_at ?? new Date().toISOString(), maps, note: null })
        .eq("id", g.id).in("status", ["waiting", "live"]).throwOnError();
      return null;
    }
    case "round_end": {
      setMap({ team1_score: ev.team1?.score ?? 0, team2_score: ev.team2?.score ?? 0, status: "live" });
      await db().from("lobby_games").update({ maps, status: g.status === "waiting" ? "live" : g.status }).eq("id", g.id).in("status", ["waiting", "live"]).throwOnError();
      await upsertLobbyStats(g, idx + 1, ev);
      return null;
    }
    case "map_result": {
      const winner = ev.winner?.team === "team1" ? 1 : ev.winner?.team === "team2" ? 2 : null;
      setMap({ team1_score: ev.team1?.score ?? 0, team2_score: ev.team2?.score ?? 0, status: "finished", winner });
      await upsertLobbyStats(g, idx + 1, ev);
      const s1 = maps.filter((m) => m.winner === 1).length;
      const s2 = maps.filter((m) => m.winner === 2).length;
      const need = Math.floor(g.best_of / 2) + 1;
      const done = s1 >= need || s2 >= need || maps.every((m) => m.status === "finished");
      await db()
        .from("lobby_games")
        .update({ maps, team1_score: s1, team2_score: s2, ...(done && { winner: s1 > s2 ? 1 : s2 > s1 ? 2 : null }) })
        .eq("id", g.id).throwOnError();
      // факты по раундам из лога (первые убийства, KAST, оружие, стороны): только после записи итога карты —
      // пересчёт читает карты из базы и несыгранные пропускает. Ошибка здесь итогу карты не мешает
      await import("./lobby-rounds").then((m) => m.recomputeLobbyFacts(g.id)).catch((e) => console.error("lobby round facts", e));
      if (done) await finishGame(g.id);
      const m = maps[idx];
      const lines = [`Карта ${idx + 1} (${mapTitle(m?.map ?? "")}): ${g.team1.name} ${m?.team1_score ?? 0}:${m?.team2_score ?? 0} ${g.team2.name}`];
      if (done) lines.push(`Матч окончен — ${s1 === s2 ? "ничья" : `победил ${s1 > s2 ? g.team1.name : g.team2.name}`}, ${s1}:${s2}. Спасибо за игру!`);
      else lines.push(`Серия ${g.team1.name} ${s1}:${s2} ${g.team2.name}`);
      return g.server_instance ? { instance: g.server_instance, lines } : null;
    }
    case "series_end": {
      const fresh = await getGame(g.id);
      if (fresh && fresh.status !== "finished") {
        const s1 = ev.team1_series_score ?? fresh.team1_score;
        const s2 = ev.team2_series_score ?? fresh.team2_score;
        await db()
          .from("lobby_games")
          .update({ team1_score: s1, team2_score: s2, winner: s1 > s2 ? 1 : s2 > s1 ? 2 : null })
          .eq("id", g.id).throwOnError();
        await finishGame(g.id);
      }
      return null;
    }
  }
  return null;
}

/** Игра окончена: сервер свободен, лобби — снова собирается (реванш) или закрывается */
export async function finishGame(gameId: string) {
  const { data } = await db()
    .from("lobby_games")
    .update({ status: "finished", finished_at: new Date().toISOString(), server_state: null, note: null })
    .eq("id", gameId)
    .in("status", ["waiting", "live"])
    .select("*")
    .maybeSingle();
  if (!data) return;
  const g = data as LobbyGame;
  // быстрая игра: пересчёт F16 Points — до проверок лобби ниже (они выходят раньше для закрытых лобби)
  if (g.settings?.quick) await (await import("./quick")).settleQuickGame(g).catch((e) => console.error("quick settle", e));
  const lobby = await getLobby(g.lobby_id);
  if (!lobby || lobby.status === "closed") return;
  // комната матча большого лобби: итог уходит в сетку, комната закрывается
  if (lobby.settings.cup_of) return (await import("./cup")).cupGameFinished(lobby, g);
  const score = `${g.team1.name} ${g.team1_score}:${g.team2_score} ${g.team2.name}`;
  if (g.settings.pot) {
    // «Десятка»: итог и банк — в чат; новая игра тем же составом начинается с чистых отметок взносов
    const bank = potBank(g.settings);
    const winner = g.winner === 1 ? g.team1.name : g.winner === 2 ? g.team2.name : null;
    const sum = bank.toLocaleString("ru-RU");
    const money = bank > 0 ? (winner ? ` Банк ${sum} тг — команде ${winner}: взносы победителям передаёт организатор.` : ` Ничья — банк ${sum} тг делит организатор.`) : "";
    await touch(lobby.id, { status: "waiting", settings: { ...lobby.settings, pot_paid: [], pot_elo: {} } });
    await systemMessage(lobby.id, `«Десятка» сыграна: ${score}.${money}`);
    return;
  }
  if (lobby.settings.rematch) {
    await touch(lobby.id, { status: "waiting" });
    await systemMessage(lobby.id, `Матч окончен: ${score}. Можно сыграть ещё раз тем же составом.`);
  } else {
    await closeLobby(lobby, `Матч окончен: ${score}. Лобби закрыто.`);
  }
}

/** Отменить игру (хост, пока она не началась на сервере, или админ) */
const NO_START_MS = 20 * 60_000;
/** «Матча на сервере нет» должно держаться столько подряд: перезапуск сервера и загрузка матча заново — не конец игры */
const GONE_CONFIRM_MS = 2 * 60_000;
/** Лобби закрыто, а на сервере столько времени подряд никого — игру бросили */
const EMPTY_SERVER_MS = 10 * 60_000;
// с какого момента сторож видит «матча нет» / «сервер пуст» (в памяти процесса сайта: после его перезапуска отсчёт заново)
const goneSince = new Map<string, number>();
const emptySince = new Map<string, number>();

/**
 * Сторож игр лобби (на каждой синхронизации агента):
 *  - сервер готов, но за 20 минут матч так и не начался — отменяем, сервер освобождается;
 *  - сервер явно говорит, что этого матча на нём больше нет (сняли из админки, MatchZy закончил без series_end) —
 *    засчитываем сыгранное или отменяем. Пустой ответ сервера (RCON не ответил) за «нет матча» не считаем.
 *    Обслуживание хоста (обновление CS2, перезапуск серверов), подъём сервера после падения и события в буфере
 *    агента тоже не «нет матча»: агент загружает матч заново. Поэтому ждём 2 минуты подряд;
 *  - лобби закрыто, а на сервере 10 минут подряд никого (игроки разошлись посреди серии) — так же засчитываем
 *    сыгранное или отменяем и снимаем матч с сервера. Иначе игра вечно «идёт» и не даёт серверам обновляться.
 */
export async function lobbyGameWatchdog() {
  const { data } = await db()
    .from("lobby_games")
    .select("*")
    .in("status", ["waiting", "live"])
    .eq("server_state", "ready")
    .not("server_instance", "is", null);
  if (!data?.length) return;
  const [{ data: insts }, { data: host }, { data: closed }] = await Promise.all([
    db().from("server_instances").select("name, running, gamestate, players, matchzy_match_id, last_seen_at"),
    db().from("server_host").select("info").eq("id", "main").maybeSingle(),
    db().from("lobbies").select("id").in("id", [...new Set(data.map((r) => r.lobby_id))]).eq("status", "closed"),
  ]);
  const byName = new Map((insts ?? []).map((i) => [i.name, i]));
  const info = (host?.info ?? {}) as { busy?: string | null; recovering?: string[]; relay?: { queued?: number; oldest_age_s?: number } | null };
  const recovering = new Set(info.recovering ?? []);
  // события ещё в буфере агента (обрыв связи) — series_end может быть среди них; ждём до 5 минут
  const relayBacklog = (info.relay?.queued ?? 0) > 0 && (info.relay?.oldest_age_s ?? 0) < 300;
  const closedLobbies = new Set((closed ?? []).map((l) => l.id));
  const now = Date.now();
  const lasted = (since: Map<string, number>, id: string, on: boolean) => {
    if (!on) {
      since.delete(id);
      return 0;
    }
    if (!since.has(id)) since.set(id, now);
    return now - since.get(id)!;
  };
  /** Игра кончилась без series_end: сыграна хоть одна карта — итог по картам, иначе отмена */
  const settle = async (g: LobbyGame, reason: string) => {
    goneSince.delete(g.id);
    emptySince.delete(g.id);
    if (g.maps.some((m) => m.status === "finished")) {
      const s1 = g.maps.filter((m) => m.winner === 1).length;
      const s2 = g.maps.filter((m) => m.winner === 2).length;
      await db().from("lobby_games").update({ team1_score: s1, team2_score: s2, winner: s1 > s2 ? 1 : s2 > s1 ? 2 : null }).eq("id", g.id);
      await finishGame(g.id);
    } else {
      await cancelGame(g, reason);
    }
  };
  for (const row of data) {
    const g = row as LobbyGame;
    const readyFor = g.server_ready_at ? now - new Date(g.server_ready_at).getTime() : 0;
    const inst = byName.get(g.server_instance!);
    const fresh = !!inst?.last_seen_at && now - new Date(inst.last_seen_at).getTime() < AGENT_OFFLINE_AFTER_MS;
    const up = !!inst && fresh && inst.running && readyFor > 60_000 && !info.busy && !recovering.has(inst.name);
    const gone = up && !relayBacklog && (inst.gamestate === "none" || (inst.matchzy_match_id != null && Number(inst.matchzy_match_id) !== Number(g.matchzy_id)));
    // в ответе A2S один «игрок» — бот SourceTV
    const empty = up && !gone && closedLobbies.has(g.lobby_id) && (inst.players ?? 0) <= 1;
    const goneFor = lasted(goneSince, g.id, gone);
    const emptyFor = lasted(emptySince, g.id, empty);
    if (goneFor >= GONE_CONFIRM_MS) {
      await settle(g, tr("матч снят с сервера"));
    } else if (emptyFor >= EMPTY_SERVER_MS) {
      // матч ещё загружен на сервере — снимаем, сервер освобождается
      const played = g.maps.some((m) => m.status === "finished");
      await settle(g, tr("лобби закрыто"));
      if (played) await db().from("agent_commands").insert({ instance: g.server_instance!, type: "end_match", payload: {} }).then((r) => (wakeAgent(), r));
    } else if (g.status === "waiting" && readyFor > NO_START_MS) {
      await cancelGame(g, tr("за 20 минут матч так и не начался"));
    }
  }
}

export async function cancelGame(g: LobbyGame, reason: string) {
  if (g.server_instance) await db().from("agent_commands").insert({ instance: g.server_instance, type: "end_match", payload: {} }).then((r) => (wakeAgent(), r));
  await db().from("lobby_games").update({ status: "cancelled", note: reason, server_instance: null, server_state: null, server_address: null }).eq("id", g.id);
  const lobby = await getLobby(g.lobby_id);
  if (lobby && lobby.status === "playing") await touch(lobby.id, { status: "waiting" });
  await systemMessage(g.lobby_id, `Игра отменена: ${reason}`);
  if (lobby?.settings.cup_of && lobby.status !== "closed") await (await import("./cup")).cupGameCancelled(lobby, reason);
}

// ───────────────────────── списки

/** Карты для выбора в лобби: официальные (кроме скрытых админом) и проверенные карты мастерской из библиотеки */
export async function lobbyMapCatalog() {
  const { CS2_MAPS } = await import("./maps");
  const { getDisabledMaps, getMapImages, getWorkshopMaps } = await import("./settings");
  const [disabled, images, workshop, { data: info }] = await Promise.all([
    getDisabledMaps(),
    getMapImages(),
    getWorkshopMaps(),
    db().from("app_settings").select("value").eq("key", "WORKSHOP_MAP_INFO").maybeSingle(),
  ]);
  let checked: Record<string, { ok?: boolean }> = {};
  try {
    checked = info?.value ? JSON.parse(info.value) : {};
  } catch {}
  const official = CS2_MAPS.filter((m) => !disabled.includes(m.id)).map((m) => ({ id: m.id as string, image: images[m.id] ?? null }));
  const ws = workshop.filter((w) => checked[w.split("@")[1]]?.ok !== false).map((w) => ({ id: w, image: images[w] ?? null }));
  return [...official, ...ws];
}

export type LobbyListItem = {
  code: string;
  visibility: Lobby["visibility"];
  status: Lobby["status"];
  host: { nickname: string; avatar_url: string | null };
  settings: LobbySettings;
  players: number;
  /** все, кто собирается играть: в командах и в ожидании (без наблюдателей) */
  pool: number;
  online: number;
  members: { nickname: string; avatar_url: string | null }[];
  game: { status: string; team1_score: number; team2_score: number; map: string | null } | null;
  created_at: string;
};

/** Открытые лобби для списка: публичные и закрытые, где кто-то есть на месте. Приватные видит только админ */
export async function listOpenLobbies(opts: { admin?: boolean } = {}): Promise<LobbyListItem[]> {
  const { data } = await db()
    .from("lobbies")
    .select("*, host:players!lobbies_host_id_fkey(nickname, avatar_url), members:lobby_members(slot, last_seen_at, player:players(nickname, avatar_url)), game:lobby_games!lobbies_current_game_fkey(status, team1_score, team2_score, maps)")
    .neq("status", "closed")
    .in("visibility", opts.admin ? ["public", "closed", "private"] : ["public", "closed"])
    .order("created_at", { ascending: false })
    .limit(60);
  const g = await withGuard(normalizeSettings({}));
  return (data ?? [])
    .map((r) => {
      const p = parseRow(r)!;
      const l = { ...p, settings: { ...p.settings, guard: g.guard, guard_strict: g.guard_strict } };
      const inTeams = r.members.filter((m) => isTeamSlot(m.slot));
      const maps = (r.game?.maps ?? []) as GameMap[];
      return {
        code: l.code,
        visibility: l.visibility,
        status: l.status,
        host: r.host,
        settings: l.settings,
        players: inTeams.length + l.bots.team1.length + l.bots.team2.length,
        pool: r.members.filter((m) => m.slot !== "spec").length,
        online: r.members.filter(isOnline).length,
        members: r.members.map((m) => m.player).slice(0, 10),
        game:
          r.game && ["veto", "waiting", "live"].includes(r.game.status)
            ? { status: r.game.status, team1_score: r.game.team1_score, team2_score: r.game.team2_score, map: (maps.find((m) => m.status === "live") ?? maps[0])?.map ?? null }
            : null,
        created_at: l.created_at,
      };
    })
    .filter((l) => l.online > 0 || l.status === "playing");
}

/** Карты, которые нельзя поставить в лобби: не официальные CS2 (или скрытые админом) и карты мастерской, которые не загрузились на сервере */
export async function badMaps(maps: string[]) {
  const { CS2_MAPS } = await import("./maps");
  const { getDisabledMaps } = await import("./settings");
  const [disabled, { data: info }] = await Promise.all([getDisabledMaps(), db().from("app_settings").select("value").eq("key", "WORKSHOP_MAP_INFO").maybeSingle()]);
  let checked: Record<string, { ok?: boolean }> = {};
  try {
    checked = info?.value ? JSON.parse(info.value) : {};
  } catch {}
  const official = new Set(CS2_MAPS.map((m) => m.id as string).filter((id) => !disabled.includes(id)));
  return maps.filter((m) => (m.includes("@") ? checked[m.split("@")[1]]?.ok === false : !official.has(m)));
}
