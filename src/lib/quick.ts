import "server-only";
import { db } from "./supabase";
import { guardState, guardWarming, refreshAllow } from "./guard";
import { createGame, getLobby, hashPassword, newCode, newToken, playerLobby, systemMessage, type LobbyGame } from "./lobby";
import { DEFAULT_SETTINGS, normalizeSettings, POT_MAPS } from "./lobby-settings";
import { rating2 } from "./twenty-core";
import {
  ACCEPT_SECONDS,
  CALIBRATION_GAMES,
  DECLINE_BAN_MINUTES,
  LEAVE_BAN_MINUTES,
  pairKey,
  pickTen,
  searchWindow,
  settle,
  splitTeams,
  startFp,
  tierOf,
  type QueueEntry,
  type Tier,
} from "./quick-core";

/*
 * «Быстрая игра» на сайте: очередь, окно «Принять», лобби матча, пересчёт F16 Points после игры.
 * Лобби матча — обычное приватное лобби с расставленными командами (как комната матча большого лобби):
 * вето, сервер через агента, статистика, комнаты TeamSpeak и завершение работают как у любого лобби.
 * Очередь двигает quickTick: агент каждые 5 секунд и страница поиска при опросе. Состояние Guard живёт в памяти этого процесса.
 */

export type QuickRating = { fp: number; games: number; wins: number; losses: number; leaves: number; calibrated: boolean; tier: Tier | null };
export type QuickState = {
  rating: QuickRating;
  /** последние игры калибровки: W/L/leave по порядку */
  calib: ("W" | "L" | "X")[];
  guard: { ok: boolean; reason: string; warming: boolean };
  phase: "idle" | "banned" | "searching" | "accept" | "match";
  ban: { until: string; reason: string } | null;
  search: { since: string } | null;
  /** сколько человек сейчас ищут игру (вместе с самим игроком) */
  searching: number | null;
  accept: { id: string; deadline: string; accepted: number; total: number; mine: boolean } | null;
  match: { code: string } | null;
  /** другое активное лобби мешает поиску */
  busy: { code: string } | null;
};

type Me = { id: string; steam_id: string; faceit_elo: number | null };

const STATE_TICK_MS = 1500;

// ───────────────────────── рейтинг

export async function ratingOf(player: Me): Promise<QuickRating> {
  const { data } = await db().from("quick_ratings").select("*").eq("player_id", player.id).maybeSingle();
  const fp = data?.fp ?? startFp(player.faceit_elo);
  const games = data?.games ?? 0;
  const calibrated = games >= CALIBRATION_GAMES;
  return { fp, games, wins: data?.wins ?? 0, losses: data?.losses ?? 0, leaves: data?.leaves ?? 0, calibrated, tier: calibrated ? tierOf(fp) : null };
}

async function ensureRating(player: Me) {
  const { data } = await db().from("quick_ratings").select("fp").eq("player_id", player.id).maybeSingle();
  if (data) return data.fp;
  const fp = startFp(player.faceit_elo);
  await db().from("quick_ratings").upsert({ player_id: player.id, fp }, { onConflict: "player_id", ignoreDuplicates: true });
  return fp;
}

/** Новичок — ни одной сыгранной игры на сайте: ни в лобби, ни в турнирах */
async function isNewbie(player: Me) {
  const [lobby, cup] = await Promise.all([
    db().from("lobby_player_stats").select("game_id", { count: "exact", head: true }).eq("steam_id", player.steam_id),
    db().from("player_map_stats").select("match_id", { count: "exact", head: true }).eq("steam_id", player.steam_id),
  ]);
  return (lobby.count ?? 0) + (cup.count ?? 0) === 0;
}

/** История FP для графика в профиле: от старых к новым */
export async function fpHistory(playerId: string, limit = 60) {
  const { data } = await db().from("quick_history").select("fp_after, delta, reason, created_at, game_id").eq("player_id", playerId).order("created_at", { ascending: false }).limit(limit);
  return (data ?? []).reverse();
}

/** Найденная игра игрока: ждёт «Принять» или уже идёт (лобби не закрыто) */
async function openMatchOf(playerId: string) {
  const { data } = await db().from("quick_matches").select("id, deadline, players, accepted, status, lobby_id").contains("players", [playerId]).in("status", ["accept", "started"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  if (data.status === "accept") return { ...data, code: null as string | null };
  const lobby = data.lobby_id ? await getLobby(data.lobby_id) : null;
  return lobby && lobby.status !== "closed" ? { ...data, code: lobby.code } : null;
}

// ───────────────────────── состояние для страницы

function guardOf(steamId: string) {
  const warming = guardWarming();
  const g = guardState([steamId])[steamId];
  return { ok: warming || !!g?.ok, reason: g?.reason ?? "offline", warming };
}

async function activeBan(playerId: string) {
  const { data } = await db().from("quick_bans").select("until, reason").eq("player_id", playerId).maybeSingle();
  return data && new Date(data.until).getTime() > Date.now() ? data : null;
}

/** Сколько человек сейчас в поиске; null — база не ответила (не выдаём это за «никого») */
export async function searchingCount(): Promise<number | null> {
  const { count, error } = await db().from("quick_queue").select("player_id", { count: "exact", head: true });
  return error ? null : (count ?? 0);
}

export async function quickState(player: Me): Promise<QuickState> {
  await refreshAllow();
  if (Date.now() - lastTick > STATE_TICK_MS) await quickTick().catch((e) => console.error("quick tick", e));
  const [rating, ban, queued, open, busyLobby, hist, searching] = await Promise.all([
    ratingOf(player),
    activeBan(player.id),
    db().from("quick_queue").select("since").eq("player_id", player.id).maybeSingle(),
    openMatchOf(player.id),
    playerLobby(player.id),
    db().from("quick_history").select("reason").eq("player_id", player.id).not("game_id", "is", null).order("created_at", { ascending: true }).limit(CALIBRATION_GAMES),
    searchingCount(),
  ]);
  const calib = rating.calibrated ? [] : (hist.data ?? []).map((h) => (h.reason === "win" ? "W" : h.reason === "leave" ? "X" : "L") as "W" | "L" | "X");
  const guard = guardOf(player.steam_id);
  let match: QuickState["match"] = null;
  let accept: QuickState["accept"] = null;
  if (open?.status === "accept") accept = { id: open.id, deadline: open.deadline, accepted: open.accepted.length, total: open.players.length, mine: open.accepted.includes(player.id) };
  if (open?.status === "started" && open.code) match = { code: open.code };
  const busy = !match && busyLobby && !busyLobby.released ? { code: busyLobby.code } : null;
  const phase: QuickState["phase"] = match ? "match" : accept ? "accept" : queued.data ? "searching" : ban ? "banned" : "idle";
  return { rating, calib, guard, phase, ban, search: queued.data ? { since: queued.data.since } : null, searching, accept, match, busy };
}

// ───────────────────────── действия игрока

export async function joinQueue(player: Me): Promise<string | null> {
  await refreshAllow();
  if (!guardOf(player.steam_id).ok) return "Запустите F16 Guard — без него поиск недоступен";
  const ban = await activeBan(player.id);
  if (ban) return `Поиск закрыт до ${new Date(ban.until).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Almaty" })}`;
  const other = await playerLobby(player.id);
  if (other && !other.released) return "Вы в другом лобби — сначала выйдите из него";
  if (await openMatchOf(player.id)) return "У вас уже найдена игра";
  const fp = await ensureRating(player);
  const newbie = await isNewbie(player);
  await db().from("quick_queue").upsert({ player_id: player.id, fp, newbie, since: new Date().toISOString() }, { onConflict: "player_id", ignoreDuplicates: true });
  void quickTick().catch((e) => console.error("quick tick", e));
  return null;
}

export async function leaveQueue(player: Me) {
  await db().from("quick_queue").delete().eq("player_id", player.id);
}

export async function acceptMatch(player: Me, matchId: string, yes: boolean): Promise<string | null> {
  const { data: m } = await db().from("quick_matches").select("*").eq("id", matchId).maybeSingle();
  if (!m || m.status !== "accept" || !m.players.includes(player.id)) return "Игра уже недоступна";
  if (!yes) {
    // отказ — как не принял: игра отменяется сразу, остальные возвращаются в поиск
    await cancelAccept(m.id, [player.id]);
    return null;
  }
  if (!guardOf(player.steam_id).ok) return "Запустите F16 Guard — без него игру не принять";
  if (m.accepted.includes(player.id)) return null;
  // добавляем себя, только если список не поменялся с момента чтения (одновременные «Принять»)
  for (let tries = 0; tries < 5; tries++) {
    const { data: cur } = await db().from("quick_matches").select("accepted, status").eq("id", m.id).single();
    if (!cur || cur.status !== "accept") return "Игра уже недоступна";
    if (cur.accepted.includes(player.id)) break;
    const { data: done } = await db()
      .from("quick_matches")
      .update({ accepted: [...cur.accepted, player.id] })
      .eq("id", m.id)
      .eq("status", "accept")
      .filter("accepted", "eq", `{${cur.accepted.join(",")}}`)
      .select("id");
    if (done?.length) break;
  }
  void quickTick().catch((e) => console.error("quick tick", e));
  return null;
}

// ───────────────────────── тик очереди

let lastTick = 0;
let running: Promise<void> | null = null;

/** Одна обработка за раз в процессе: истёкшие «Принять», запуск принятых игр, новые десятки */
export function quickTick(): Promise<void> {
  if (running) return running;
  lastTick = Date.now();
  running = tick().finally(() => {
    running = null;
  });
  return running;
}

async function tick() {
  const now = Date.now();
  // 1. окна «Принять»: все приняли — запускаем, время вышло — отменяем
  const { data: open } = await db().from("quick_matches").select("*").eq("status", "accept");
  for (const m of open ?? []) {
    if (m.accepted.length >= m.players.length) await startMatch(m.id).catch((e) => console.error("quick start", e));
    else if (new Date(m.deadline).getTime() <= now) await cancelAccept(m.id, m.players.filter((p: string) => !m.accepted.includes(p)));
  }
  // 2. очередь: кто без Guard — выходит из поиска
  const { data: rows } = await db().from("quick_queue").select("player_id, fp, newbie, since");
  if (!rows?.length) return;
  const { data: who } = await db().from("players").select("id, steam_id").in("id", rows.map((r) => r.player_id));
  const steamOf = new Map((who ?? []).map((p) => [p.id, p.steam_id]));
  const warming = guardWarming();
  const state = warming ? {} : guardState([...steamOf.values()]);
  const gone = warming ? [] : rows.filter((r) => !state[steamOf.get(r.player_id) ?? ""]?.ok).map((r) => r.player_id);
  if (gone.length) await db().from("quick_queue").delete().in("player_id", gone);
  const queue: QueueEntry[] = rows.filter((r) => !gone.includes(r.player_id)).map((r) => ({ id: r.player_id, fp: r.fp, since: new Date(r.since).getTime(), newbie: r.newbie }));
  // 3. десятки, пока собираются
  let pool = queue;
  for (;;) {
    const ten = pickTen(pool, now);
    if (!ten) break;
    const ids = ten.map((p) => p.id);
    const { data: removed } = await db().from("quick_queue").delete().in("player_id", ids).select("player_id");
    if ((removed?.length ?? 0) < 10) {
      // кто-то успел выйти из поиска — оставшихся возвращаем, попробуем на следующем тике
      const back = ten.filter((p) => removed?.some((r) => r.player_id === p.id));
      if (back.length) await db().from("quick_queue").upsert(back.map((p) => ({ player_id: p.id, fp: p.fp, newbie: p.newbie, since: new Date(p.since).toISOString() })));
      break;
    }
    await db().from("quick_matches").insert({ players: ids, deadline: new Date(now + ACCEPT_SECONDS * 1000).toISOString() });
    pool = pool.filter((p) => !ids.includes(p.id));
  }
}

/** Окно «Принять» не состоялось: кто не принял — запрет на 5 минут, принявшие — обратно в поиск с прежним временем */
async function cancelAccept(matchId: string, missed: string[]) {
  const { data: m } = await db().from("quick_matches").update({ status: "cancelled" }).eq("id", matchId).eq("status", "accept").select("*").maybeSingle();
  if (!m) return;
  const until = new Date(Date.now() + DECLINE_BAN_MINUTES * 60_000).toISOString();
  if (missed.length) await db().from("quick_bans").upsert(missed.map((id) => ({ player_id: id, until, reason: "не принял игру" })));
  const back = m.players.filter((p: string) => !missed.includes(p));
  if (!back.length) return;
  const { data: ratings } = await db().from("quick_ratings").select("player_id, fp").in("player_id", back);
  const since = new Date(new Date(m.created_at).getTime() - 1000).toISOString();
  await db()
    .from("quick_queue")
    .upsert((ratings ?? []).map((r) => ({ player_id: r.player_id, fp: r.fp, newbie: false, since })), { onConflict: "player_id", ignoreDuplicates: true });
}

/** Напарники последних игр: пары, которые недавно были в одной команде быстрой игры */
async function recentPairs(ids: string[]) {
  const { data } = await db().from("quick_matches").select("lobby_id").eq("status", "started").overlaps("players", ids).order("created_at", { ascending: false }).limit(30);
  const lobbies = (data ?? []).map((m) => m.lobby_id).filter((x): x is string => !!x);
  if (!lobbies.length) return new Set<string>();
  const { data: games } = await db().from("lobby_games").select("team1, team2").in("lobby_id", lobbies).eq("status", "finished");
  const pairs = new Set<string>();
  for (const g of games ?? [])
    for (const t of [g.team1, g.team2] as unknown as { players: { id: string }[] }[]) {
      const list = t.players.map((p) => p.id);
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) pairs.add(pairKey(list[i], list[j]));
    }
  return pairs;
}

/** Все приняли: делим на команды, открываем приватное лобби с расставленными составами и сразу начинаем вето */
async function startMatch(matchId: string) {
  const { data: m } = await db().from("quick_matches").update({ status: "started" }).eq("id", matchId).eq("status", "accept").select("*").maybeSingle();
  if (!m) return;
  try {
    const [{ data: ratings }, { data: players }] = await Promise.all([
      db().from("quick_ratings").select("player_id, fp").in("player_id", m.players),
      db().from("players").select("id, nickname").in("id", m.players),
    ]);
    const fpOf = new Map((ratings ?? []).map((r) => [r.player_id, r.fp]));
    const nick = new Map((players ?? []).map((p) => [p.id, p.nickname]));
    const split = splitTeams(
      m.players.map((id: string) => ({ id, fp: fpOf.get(id) ?? 1000 })),
      await recentPairs(m.players),
    );
    const name = (team: { id: string }[]) => `team_${(nick.get(team[0].id) ?? "f16").replace(/\s+/g, "").slice(0, 16)}`;
    // первой банит команда со средним FP ниже: она первая в составе лобби
    const [first, second] = split.avg1 <= split.avg2 ? [split.team1, split.team2] : [split.team2, split.team1];
    const settings = normalizeSettings(
      { ...DEFAULT_SETTINGS, mode: "5v5", team_size: 5, best_of: 1, map_choice: "veto", maps: POT_MAPS, veto_seconds: 30, guard: true, network: "internet", rematch: false, player_pick: "free", allow_join_team: false, start: "host", max_rounds: 24, sides: "knife" },
      { ...DEFAULT_SETTINGS, quick: true },
    );
    let code = newCode();
    for (let i = 0; i < 8; i++) {
      const { data } = await db().from("lobbies").select("id").eq("code", code).maybeSingle();
      if (!data) break;
      code = newCode();
    }
    const { data: lobby, error } = await db()
      .from("lobbies")
      .insert({ code, host_id: first[0].id, visibility: "private", password_hash: await hashPassword(newToken()), invite_token: newToken(), settings, team1_name: name(first), team2_name: name(second) })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    // сильнейший в команде входит первым — он капитан и ведёт баны
    const base = Date.now();
    const rows = [
      ...first.map((p, i) => ({ lobby_id: lobby.id, player_id: p.id, slot: "team1", joined_at: new Date(base + i).toISOString() })),
      ...second.map((p, i) => ({ lobby_id: lobby.id, player_id: p.id, slot: "team2", joined_at: new Date(base + i).toISOString() })),
    ];
    // игрок мог, пока искал, зайти в другое лобби, где ещё не играют — освобождаем: в быстрой игре он нужен здесь
    const { data: waiting } = await db().from("lobby_members").select("lobby_id, lobby:lobbies!inner(status)").in("player_id", m.players).eq("lobby.status", "waiting");
    const free = [...new Set((waiting ?? []).map((w) => w.lobby_id))];
    if (free.length) await db().from("lobby_members").delete().in("player_id", m.players).in("lobby_id", free);
    const { error: me } = await db().from("lobby_members").insert(rows);
    if (me) throw new Error(me.message);
    await db().from("quick_matches").update({ lobby_id: lobby.id }).eq("id", m.id);
    const room = (await getLobby(lobby.id))!;
    await systemMessage(room.id, `Быстрая игра: ${name(first)} (${Math.round(Math.min(split.avg1, split.avg2))} FP) — ${name(second)} (${Math.round(Math.max(split.avg1, split.avg2))} FP). Команды собраны по F16 Points.`);
    await createGame(room);
  } catch (e) {
    console.error("quick lobby failed", e);
    await db().from("quick_matches").update({ status: "cancelled" }).eq("id", m.id);
    // игра не открылась — все обратно в поиск
    const { data: ratings } = await db().from("quick_ratings").select("player_id, fp").in("player_id", m.players);
    await db().from("quick_queue").upsert((ratings ?? []).map((r) => ({ player_id: r.player_id, fp: r.fp, newbie: false, since: new Date().toISOString() })), { onConflict: "player_id", ignoreDuplicates: true });
  }
}

// ───────────────────────── итог матча

/**
 * Игра лобби закончилась: если это быстрая игра — пересчитываем FP.
 * Ушёл из матча — сыграл меньше половины раундов (или не зашёл вовсе): при поражении −FP вдвое, при победе ему ничего, и запрет на поиск.
 * Вызывается из finishGame сразу после перехода в finished — один раз на игру.
 */
export async function settleQuickGame(g: LobbyGame) {
  if (!g.settings?.quick || !g.winner) return;
  const ids = [...g.team1.players, ...g.team2.players].map((p) => p.id);
  if (ids.length < 2) return;
  const [{ data: ratings }, { data: stats }] = await Promise.all([
    db().from("quick_ratings").select("*").in("player_id", ids),
    db().from("lobby_player_stats").select("steam_id, rounds_played, kills, deaths, assists, damage, kast, clutch_wins").eq("game_id", g.id),
  ]);
  const totalRounds = g.maps.reduce((s, m) => s + (m.team1_score ?? 0) + (m.team2_score ?? 0), 0);
  const by = new Map<string, { rounds: number; kills: number; deaths: number; assists: number; damage: number; kast: number; clutches: number }>();
  for (const r of stats ?? []) {
    const a = by.get(r.steam_id) ?? { rounds: 0, kills: 0, deaths: 0, assists: 0, damage: 0, kast: 0, clutches: 0 };
    a.rounds += r.rounds_played ?? 0;
    a.kills += r.kills ?? 0;
    a.deaths += r.deaths ?? 0;
    a.assists += r.assists ?? 0;
    a.damage += r.damage ?? 0;
    a.kast += r.kast ?? 0;
    a.clutches += r.clutch_wins ?? 0;
    by.set(r.steam_id, a);
  }
  const rOf = new Map((ratings ?? []).map((r) => [r.player_id, r]));
  const input = ([1, 2] as const).flatMap((team) =>
    (team === 1 ? g.team1 : g.team2).players.map((p) => {
      const s = by.get(p.steam_id);
      const row = rOf.get(p.id);
      return {
        id: p.id,
        fp: row?.fp ?? 1000,
        games: row?.games ?? 0,
        team,
        rating: s && s.rounds > 0 ? rating2(s) : null,
        left: totalRounds > 0 && (!s || s.rounds * 2 < totalRounds),
      };
    }),
  );
  const out = settle(input, g.winner);
  for (const o of out) {
    const row = rOf.get(o.id);
    // запись истории уникальна на (игра, игрок): повторный вызов ничего не поменяет
    const { error } = await db().from("quick_history").insert({ player_id: o.id, game_id: g.id, fp_before: o.fp - o.delta, fp_after: o.fp, delta: o.delta, reason: o.reason });
    if (error) continue;
    await db()
      .from("quick_ratings")
      .upsert({
        player_id: o.id,
        fp: o.fp,
        games: o.games,
        wins: (row?.wins ?? 0) + (o.reason === "win" ? 1 : 0),
        losses: (row?.losses ?? 0) + (o.reason === "loss" ? 1 : 0),
        leaves: (row?.leaves ?? 0) + (o.reason === "leave" ? 1 : 0),
        updated_at: new Date().toISOString(),
      });
    if (o.reason === "leave") await db().from("quick_bans").upsert({ player_id: o.id, until: new Date(Date.now() + LEAVE_BAN_MINUTES * 60_000).toISOString(), reason: "ушёл из матча" });
  }
}

export { searchWindow };
