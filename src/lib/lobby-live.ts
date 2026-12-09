import { createHash } from "node:crypto";
import { checkHostAway, getGame, getLobbyByCode, getMembers, isOnline, lobbyHasDue, lobbyTimeouts } from "./lobby";
import { db } from "./supabase";

/*
 * Живая комната лобби без опроса из каждой вкладки.
 * Раньше каждая открытая вкладка раз в 1,5 с собирала всё состояние комнаты (десяток запросов к базе): 10 зрителей —
 * ~7 полных сборок в секунду, а изменение доходило до 1,5 с. Теперь вкладка держит одно соединение
 * (/api/lobbies/[code]/events), а сайт на всю комнату раз в TICK_MS снимает лёгкий «отпечаток» (5 маленьких запросов).
 * Отпечаток изменился — всем вкладкам «changed», и каждая забирает своё состояние (у каждого свои права и адрес).
 * Заодно отпечаток двигает таймеры комнаты (драфт, проверка готовности, вето, уход хоста) — раньше их двигал опрос.
 * Счёт идёт по комнатам, а не по зрителям: сколько ни смотри, нагрузка одна. Комнату без зрителей не трогаем.
 */
const TICK_MS = 400;

type Hub = { subs: Set<() => void>; timer: ReturnType<typeof setInterval> | null; last: string | null; busy: boolean };
const holder = globalThis as { __f16LobbyHubs?: Map<string, Hub> };
const hubs = (holder.__f16LobbyHubs ??= new Map());

/** Лёгкий отпечаток всего, что видно в комнате. null — лобби нет */
export async function lobbyFingerprint(code: string): Promise<string | null> {
  let lobby = await getLobbyByCode(code);
  if (!lobby) return null;
  let game = lobby.current_game_id ? await getGame(lobby.current_game_id) : null;
  if (lobbyHasDue(lobby, game)) {
    await lobbyTimeouts(lobby);
    lobby = await getLobbyByCode(code);
    if (!lobby) return null;
    game = lobby.current_game_id ? await getGame(lobby.current_game_id) : null;
  }
  let members = await getMembers(lobby.id);
  if (lobby.status !== "closed" && members.length && (await checkHostAway(lobby, members))) {
    lobby = (await getLobbyByCode(code)) ?? lobby;
    members = await getMembers(lobby.id);
  }
  const gameId = game?.id ?? null;
  const [msg, games, stats, rounds] = await Promise.all([
    db().from("lobby_messages").select("id").eq("lobby_id", lobby.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    // большое лобби: матчи идут в своих комнатах — их счёт тоже виден здесь
    db().from("lobby_games").select("id, status, server_state, server_address, maps, note, team1_score, team2_score, veto, winner").eq("lobby_id", lobby.id).neq("status", "cancelled").order("created_at", { ascending: false }).limit(12),
    gameId ? db().from("lobby_player_stats").select("updated_at").eq("game_id", gameId).order("updated_at", { ascending: false }).limit(1).maybeSingle() : null,
    gameId ? db().from("lobby_log_batches").select("id").eq("game_id", gameId).order("id", { ascending: false }).limit(1).maybeSingle() : null,
  ]);
  const shape = {
    lobby,
    game,
    members: members.map((m) => [m.player_id, m.slot, m.ready, isOnline(m)]),
    msg: msg.data?.id ?? null,
    games: games.data ?? [],
    stats: stats?.data?.updated_at ?? null,
    rounds: rounds?.data?.id ?? null,
  };
  return createHash("sha1").update(JSON.stringify(shape)).digest("base64url");
}

async function tick(code: string, hub: Hub) {
  if (hub.busy) return;
  hub.busy = true;
  try {
    const print = await lobbyFingerprint(code);
    if (print !== hub.last) {
      const first = hub.last === null;
      hub.last = print;
      if (!first) for (const notify of hub.subs) notify();
    }
  } catch (e) {
    console.error("lobby live", code, e);
  } finally {
    hub.busy = false;
  }
}

/** Подписаться на изменения комнаты; вернуть — отписаться. Последний ушёл — комнату больше не проверяем */
export function watchLobby(code: string, onChange: () => void): () => void {
  let hub = hubs.get(code);
  if (!hub) {
    hub = { subs: new Set(), timer: null, last: null, busy: false };
    hubs.set(code, hub);
  }
  const h = hub;
  h.subs.add(onChange);
  if (!h.timer) {
    void tick(code, h);
    h.timer = setInterval(() => void tick(code, h), TICK_MS);
  }
  return () => {
    h.subs.delete(onChange);
    if (h.subs.size === 0) {
      if (h.timer) clearInterval(h.timer);
      hubs.delete(code);
    }
  };
}

/** Зритель-участник на странице: «в сети». Пишем не чаще раза в 10 с — как раньше при опросе */
export async function touchLobbyPresence(code: string, playerId: string) {
  const lobby = await getLobbyByCode(code);
  if (!lobby) return;
  await db()
    .from("lobby_members")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("lobby_id", lobby.id)
    .eq("player_id", playerId)
    .lt("last_seen_at", new Date(Date.now() - 10_000).toISOString());
}
