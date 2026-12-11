import "server-only";
import { guardState } from "./guard";
import { db } from "./supabase";
import { getMapImages } from "./settings";
import { getT } from "./i18n/server";
import { tr, type T } from "./i18n/core";
import {
  captainsOf,
  checkHostAway,
  getGame,
  getLobbyByCode,
  getMembers,
  isOnline,
  lobbyHasDue,
  lobbyTimeouts,
  lobbyTurn,
  sidesByPick,
  vetoUntimed,
  type GameMap,
  type GameTeam,
  type GameVeto,
  teamSlotsOf,
  type Lobby,
  type Slot,
  type TeamSlot,
} from "./lobby";
import { cupTeams, roundTitle, standings, teamOut, type Cup, type CupMatch } from "./cup-core";
import type { LobbySettings } from "./lobby-settings";
import { tierOf, type TierKey } from "./tiers";
import type { Player } from "./types";
import { voiceOnline } from "./voice";
import { rating2 } from "./twenty-core";
import { CALIBRATION_GAMES, tierOf as quickTier } from "./quick-core";
import { liveFacts, type LiveFacts, type LiveRound, type RoundEvent } from "./lobby-rounds-core";
export type { LiveRound } from "./lobby-rounds-core";
import { isPremium, premiumStyle } from "./premium";
import { twentyBriefs, vetoEdge, type TwentyBrief } from "./twenty";
import { playerStrength, teamBalance, type Balance, type MixTierInfo, type RoleKey } from "./twenty-core";

/** F16 Points в комнате быстрой игры: после калибровки — число и тир, в калибровке — только сколько сыграно */
function quickFp(r: { fp: number; games: number } | undefined): ViewMember["fp"] {
  if (!r) return { fp: null, tier: null, games: 0 };
  const done = r.games >= CALIBRATION_GAMES;
  return { fp: done ? r.fp : null, tier: done ? quickTier(r.fp) : null, games: r.games };
}

/** Как часто обновлять last_seen_at зрителя (мс) — с запасом меньше ONLINE_MS */
const SEEN_WRITE_MS = 10_000;

export type ViewMember = {
  id: string;
  steam_id: string;
  nickname: string;
  avatar_url: string | null;
  faceit_level: number | null;
  faceit_elo: number | null;
  slot: Slot;
  /** действует подписка — значок у ника и подсветка строки */
  premium: boolean;
  /** уровень подписки от Gold: цвет рамки, ника и значка и название уровня на значке */
  plusLevel?: { color: string; label: string } | null;
  admin?: boolean;
  ready: boolean;
  online: boolean;
  /** на сервере TeamSpeak клуба с привязкой к профилю — бот переведёт его в комнату команды */
  voice: boolean;
  /** F16 Guard на его ПК работает и он в нём вошёл — щит у ника */
  guard: boolean;
  /** «Десятка»: тир по ELO (null — не «Десятка» или рейтинга нет) и отметка организатора о взносе */
  tier: TierKey | null;
  paid: boolean;
  /** «Микс»: рейтинг, роль и коронная карта игрока — подсказка капитанам при разборе (null — в «Миксе» не играл) */
  mix: { tier: MixTierInfo; dayStreak: number; rating: number; maps: number; wins: number; matches: number; kd: number; adr: number; hsPct: number; role: RoleKey | null; best: { map: string; rating: number } | null } | null;
  /** «Быстрая игра»: F16 Points игрока (null — не быстрая игра); в калибровке fp скрыт */
  fp?: { fp: number | null; tier: string | null; games: number } | null;
};

export type ViewGame = {
  id: string;
  status: "veto" | "waiting" | "live" | "finished" | "cancelled";
  best_of: number;
  team1: GameTeam;
  team2: GameTeam;
  maps: GameMap[];
  veto: GameVeto[];
  veto_pool: string[];
  veto_deadline: string | null;
  veto_turn: 1 | 2 | null;
  /** side — капитан выбирает сторону на карте side_map, которую только что пикнул соперник */
  veto_action: "ban" | "pick" | "side" | null;
  side_map: string | null;
  /** стороны «по пикам»: под картами серии показываем, кто за кого начинает */
  sides_by_pick: boolean;
  /** вето: средний рейтинг каждой команды на картах пула по играм «Микса» (null — данных нет ни по одной карте) */
  map_edge: Record<string, { team1: { rating: number; known: number } | null; team2: { rating: number; known: number } | null }> | null;
  team1_score: number;
  team2_score: number;
  winner: 1 | 2 | null;
  server_state: string | null;
  /** адрес — только участникам игры, наблюдателям лобби и админам */
  server_address: string | null;
  gotv_address: string | null;
  note: string | null;
  network: "lan" | "internet";
  finished_at: string | null;
  /** идущая карта: цифры игроков по ходу матча (обновляются после каждого раунда); null — карта ещё не началась */
  live_stats: LiveStat[] | null;
  /** идущая карта по логу сервера: лента раундов, сторона первой команды и кто кого убил; null — лога ещё нет */
  live_rounds: LiveRound[] | null;
  live_side1: "CT" | "T" | null;
  live_duels: [string, string, number][] | null;
};

/** Строка живой статистики: один игрок на идущей карте */
export type LiveStat = { steam_id: string; name: string; team: 1 | 2; kills: number; deaths: number; assists: number; adr: number; hs: number; kast: number | null; rating: number } & LiveExtra;
/** Подробности для вкладки «Статистика»: серии убийств, клатчи, гранаты, бомба — сервер присылает их после каждого раунда */
export type LiveExtra = {
  rounds: number;
  hsKills: number;
  mvp: number;
  /** раунды с 2, 3, 4 и 5 убийствами */
  multi: [number, number, number, number];
  /** выигранные клатчи 1v1 … 1v5 */
  clutch: [number, number, number, number, number];
  utilDamage: number;
  flashed: number;
  flashAssists: number;
  teamFlashed: number;
  plants: number;
  defuses: number;
  /** из лога сервера (появляются с задержкой в несколько секунд): первые убийства и смерти, размены, оружие */
  firstKills: number;
  firstDeaths: number;
  tradeKills: number;
  weapons: [string, number][];
};

export type LobbyView = {
  access: "ok" | "password" | "closed_lobby";
  /** гость в комнате матча большого открытого лобби: смотрит счёт и статистику, войти и писать в чат не может */
  watch: boolean;
  now: string;
  me: { id: string; slot: Slot | null; isHost: boolean; isAdmin: boolean; inGame: boolean } | null;
  lobby: {
    id: string;
    code: string;
    visibility: Lobby["visibility"];
    status: Lobby["status"];
    settings: LobbySettings;
    team1_name: string;
    team2_name: string;
    bots: Lobby["bots"];
    host_id: string;
    host_name: string;
    ready_check_until: string | null;
    draft: Lobby["draft"];
    invite_token: string | null;
    has_password: boolean;
    created_at: string;
  };
  captains: (string | null)[];
  /** сравнение двух составов по рейтингу в «Миксе» (null — команд больше двух или игроков пока мало) */
  balance: Balance | null;
  /** команды лобби по порядку: две или столько, на сколько игроков оно создано */
  teams: { slot: TeamSlot; name: string }[];
  /** лобби на несколько команд: сетка или круг матчей (null — обычное лобби или матчи ещё не начинались) */
  cup: ViewCup | null;
  members: ViewMember[];
  bans: { id: string; nickname: string }[];
  messages: { id: number; player_id: string | null; nickname: string | null; avatar_url: string | null; body: string; created_at: string }[];
  game: ViewGame | null;
  history: { id: string; team1: string; team2: string; team1_score: number; team2_score: number; winner: 1 | 2 | null; maps: string[]; finished_at: string | null }[];
  mapImages: Record<string, string>;
};

export type ViewCup = {
  format: Cup["format"];
  state: Cup["state"];
  names: string[];
  champion: number | null;
  rounds: { round: number; title: string; matches: (Pick<CupMatch, "id" | "a" | "b" | "state" | "winner" | "score"> & { skipped: boolean; final: boolean } & { code: string | null; mine: boolean; maps: CupMapScore[]; game: string | null })[] }[];
  /** таблица круговой */
  table: import("./cup-core").CupRow[] | null;
  /** комната матча, в котором сейчас играет зритель */
  myRoom: string | null;
  /** команда зрителя выбыла из сетки: он может выйти из лобби или открыть другое */
  out: boolean;
  /** состав победителя — когда сетка сыграна (игроки могли уже выйти из лобби, поэтому не из участников) */
  winners: CupWinner[];
};
export type CupWinner = { steam_id: string; nickname: string; avatar_url: string | null };

/** Игроки команды-победителя сыгранной сетки, в порядке состава */
async function cupWinners(lobby: Lobby): Promise<CupWinner[]> {
  const cup = lobby.bracket as Cup | null;
  if (!cup || cup.state !== "done" || cup.champion === null) return [];
  const ids = cup.rosters?.[cup.champion] ?? [];
  if (!ids.length) return [];
  const { data } = await db().from("players").select("id, steam_id, nickname, avatar_url").in("id", ids);
  const by = new Map((data ?? []).map((x) => [x.id, x]));
  return ids.flatMap((id) => {
    const x = by.get(id);
    return x ? [{ steam_id: x.steam_id, nickname: x.nickname, avatar_url: x.avatar_url }] : [];
  });
}

/** Карта матча сетки: счёт по раундам (a — первая команда матча); live — карта идёт сейчас */
export type CupMapScore = { map: string; a: number; b: number; live: boolean };

/**
 * Счёт по картам матчей сетки — из игр их комнат (один запрос на все комнаты). В комнате команда a — team1.
 * У перезапущенного матча берём последнюю неотменённую игру. Ключ — код комнаты.
 */
type CupRoomScore = { maps: CupMapScore[]; game: string | null };
async function cupMapScores(lobby: Lobby): Promise<Map<string, CupRoomScore>> {
  const out = new Map<string, CupRoomScore>();
  const cup = lobby.bracket as Cup | null;
  const codes = (cup?.matches ?? []).filter((m) => m.code && (m.state === "playing" || m.state === "done")).map((m) => m.code!);
  if (!codes.length) return out;
  const { data } = await db().from("lobbies").select("code, games:lobby_games!lobby_games_lobby_id_fkey(id, status, maps, created_at)").in("code", codes);
  for (const room of data ?? []) {
    const games = ((room.games ?? []) as unknown as { id: string; status: string; maps: GameMap[] | null; created_at: string }[])
      .filter((g) => g.status !== "cancelled")
      .sort((x, y) => (x.created_at < y.created_at ? 1 : -1));
    const maps = (games[0]?.maps ?? []).filter((m) => m.status !== "pending");
    // game — сыгранная игра комнаты: по ней сетка ведёт в комнату матча со статистикой
    out.set(room.code, { maps: maps.map((m) => ({ map: m.map, a: m.team1_score, b: m.team2_score, live: m.status === "live" })), game: games[0]?.status === "finished" ? games[0].id : null });
  }
  return out;
}

function viewCup(lobby: Lobby, viewerId: string | null, canOpen: boolean, mapScores: Map<string, CupRoomScore>, winners: CupWinner[]): ViewCup | null {
  const cup = lobby.bracket as Cup | null;
  if (!cup || !cup.matches?.length) return null;
  const team = viewerId ? cup.rosters.findIndex((r) => r.includes(viewerId)) : -1;
  const rounds = [...new Set(cup.matches.map((m) => m.round))].sort((a, b) => a - b);
  let myRoom: string | null = null;
  const view = rounds.map((round) => ({
    round,
    title: roundTitle(cup, round),
    matches: cup.matches
      .filter((m) => m.round === round)
      .map((m) => {
        const mine = team >= 0 && (m.a === team || m.b === team);
        if (mine && m.state === "playing" && m.code) myRoom = m.code;
        // комнату матча открывают его игроки, организатор и админ; в открытом лобби — любой гость (на просмотр)
        const room = m.code ? mapScores.get(m.code) : undefined;
        const maps = room?.maps ?? [];
        // идущий матч: счёт серии — по уже сыгранным картам
        const played = maps.filter((x) => !x.live);
        const score = m.score ?? (m.state === "playing" && maps.length ? ([played.filter((x) => x.a > x.b).length, played.filter((x) => x.b > x.a).length] as [number, number]) : null);
        return { id: m.id, a: m.a, b: m.b, state: m.state, winner: m.winner, score, skipped: !!m.skipped, final: !!m.final, maps, game: m.state === "done" ? (room?.game ?? null) : null, code: m.state === "playing" && (mine || canOpen) ? m.code : null, mine };
      }),
  }));
  return { format: cup.format, state: cup.state, names: cup.names, champion: cup.champion, rounds: view, table: cup.format === "round" ? standings(cup) : null, myRoom, out: teamOut(cup, team), winners };
}

/** Живая статистика читается при каждом опросе комнаты всеми зрителями — держим её в памяти пару секунд */
const LIVE_STATS_MS = 3000;
const liveStatsCache = new Map<string, { at: number; rows: LiveStat[] }>();

export async function liveStats(gameId: string, mapNumber: number): Promise<LiveStat[]> {
  const key = `${gameId}:${mapNumber}`;
  const hit = liveStatsCache.get(key);
  if (hit && Date.now() - hit.at < LIVE_STATS_MS) return hit.rows;
  const { data } = await db()
    .from("lobby_player_stats")
    .select("steam_id, name, team, kills, deaths, assists, damage, headshot_kills, rounds_played, kast, clutch_wins, mvp, raw")
    .eq("game_id", gameId)
    .eq("map_number", mapNumber);
  const rows = (data ?? [])
    .map((r): LiveStat => {
      const rounds = r.rounds_played || 0;
      const raw = (r.raw ?? {}) as Record<string, unknown>;
      const n = (k: string) => (typeof raw[k] === "number" ? (raw[k] as number) : 0);
      return {
        rounds,
        hsKills: r.headshot_kills,
        mvp: r.mvp ?? 0,
        multi: [n("2k"), n("3k"), n("4k"), n("5k")],
        clutch: [n("1v1"), n("1v2"), n("1v3"), n("1v4"), n("1v5")],
        utilDamage: n("utility_damage"),
        flashed: n("enemies_flashed"),
        flashAssists: n("flash_assists"),
        teamFlashed: n("friendlies_flashed"),
        plants: n("bomb_plants"),
        defuses: n("bomb_defuses"),
        firstKills: 0,
        firstDeaths: 0,
        tradeKills: 0,
        weapons: [],
        steam_id: r.steam_id,
        name: r.name ?? "",
        team: r.team === 2 ? 2 : 1,
        kills: r.kills,
        deaths: r.deaths,
        assists: r.assists,
        adr: rounds ? Math.round(r.damage / rounds) : 0,
        hs: r.kills ? Math.round((100 * r.headshot_kills) / r.kills) : 0,
        kast: rounds && r.kast > 0 ? Math.round((100 * r.kast) / rounds) : null,
        rating: rating2({ rounds, kills: r.kills, deaths: r.deaths, assists: r.assists, damage: r.damage, kast: r.kast, clutches: r.clutch_wins }),
      };
    })
    .sort((a, b) => b.rating - a.rating);
  if (liveStatsCache.size > 200) liveStatsCache.clear();
  liveStatsCache.set(key, { at: Date.now(), rows });
  return rows;
}

/** Лог идущей карты читается целиком (150–250 КБ на игру) — пересчитываем не чаще раза в 10 секунд на игру */
const LIVE_FACTS_MS = 10_000;
const liveFactsCache = new Map<string, { at: number; total: number; value: LiveFacts | null }>();

async function liveDetail(gameId: string, players: { steam_id: string; team: number }[], total: number): Promise<LiveFacts | null> {
  const hit = liveFactsCache.get(gameId);
  if (hit && (hit.total === total || Date.now() - hit.at < LIVE_FACTS_MS)) return hit.value;
  const events: RoundEvent[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db().from("lobby_log_batches").select("events").eq("game_id", gameId).order("id").range(from, from + 999);
    for (const b of data ?? []) events.push(...(b.events as unknown as RoundEvent[]));
    if (!data || data.length < 1000) break;
  }
  const value = events.length ? liveFacts(events, players, total) : null;
  if (liveFactsCache.size > 100) liveFactsCache.clear();
  // лог мог ещё не дойти до этого раунда: тогда не запоминаем «на весь раунд», а пробуем снова через 10 секунд
  liveFactsCache.set(gameId, { at: Date.now(), total: value && value.rounds.length >= total ? total : -1, value });
  return value;
}

/** Цифры идущей карты: статистика MatchZy плюс факты из лога (KAST, первые убийства, размены, оружие) */
export async function liveBoard(gameId: string, mapNumber: number, total: number): Promise<{ stats: LiveStat[]; detail: LiveFacts | null }> {
  const stats = await liveStats(gameId, mapNumber);
  if (!stats.length) return { stats, detail: null };
  const detail = await liveDetail(gameId, stats.map((r) => ({ steam_id: r.steam_id, team: r.team })), total).catch(() => null);
  if (!detail) return { stats, detail };
  return {
    detail,
    stats: stats.map((r) => {
      const f = detail.facts.get(r.steam_id);
      if (!f) return r;
      return {
        ...r,
        kast: r.kast ?? (f.rounds ? Math.round((100 * f.kast) / f.rounds) : null),
        firstKills: f.first_kills,
        firstDeaths: f.first_deaths,
        tradeKills: f.trade_kills,
        flashAssists: Math.max(r.flashAssists, f.flash_assists),
        weapons: Object.entries(f.weapons).sort((a, b) => b[1] - a[1]),
      };
    }),
  };
}

/** Служебные пометки игры хранятся по-русски; игроку показываем на его языке (динамические — по шаблону) */
const NOTES = [
  tr("ждём свободный сервер"),
  tr("лобби закрыто"),
  tr("ищем другой сервер"),
  tr("карта из мастерской прогревается на сервере…"),
  tr("все серверы для лобби заняты — ждём, когда освободится"),
  tr("агент серверного ПК не на связи"),
  tr("идёт обслуживание серверов"),
  tr("идёт турнир — серверы отданы турниру, лобби запустится после него"),
  tr("матч снят с сервера"),
  tr("за 20 минут матч так и не начался"),
] as const;
function noteText(note: string | null, t: T) {
  if (!note) return note;
  if ((NOTES as readonly string[]).includes(note)) return t(note);
  const m = /^запускаем сервер (.+)…$/.exec(note);
  return m ? t("запускаем сервер {name}…", { name: m[1] }) : note;
}

/**
 * Состояние лобби для страницы. Заодно: отмечает зрителя «в сети», применяет истёкшие таймеры
 * (драфт, проверка готовности, вето) и передаёт хоста, если он давно не заходил.
 */
export async function buildLobbyView(code: string, viewer: Player | null, opts: { admin: boolean }): Promise<LobbyView | null> {
  const t = await getT();
  let lobby = await getLobbyByCode(code);
  if (!lobby) return null;

  // зритель — участник: отмечаем, что он на странице. Пишем не чаще раза в SEEN_WRITE_MS
  // (страница опрашивает каждые 1,5 с, а «в сети» — это 45 с), параллельно с чтением игры
  const seen = viewer
    ? db()
        .from("lobby_members")
        .update({ last_seen_at: new Date().toISOString() })
        .eq("lobby_id", lobby.id)
        .eq("player_id", viewer.id)
        .lt("last_seen_at", new Date(Date.now() - SEEN_WRITE_MS).toISOString())
    : null;
  let [game] = await Promise.all([lobby.current_game_id ? getGame(lobby.current_game_id) : null, seen]);
  if (lobbyHasDue(lobby, game)) {
    await lobbyTimeouts(lobby);
    lobby = (await getLobbyByCode(code))!;
    game = lobby.current_game_id ? await getGame(lobby.current_game_id) : null;
  }

  let members = await getMembers(lobby.id);
  // перечитываем лобби, только если хост действительно сменился
  if (lobby.status !== "closed" && members.length && (await checkHostAway(lobby, members))) {
    const fresh = await getLobbyByCode(code);
    if (fresh) {
      lobby = fresh;
      members = await getMembers(lobby.id);
    }
  }

  const mine = viewer ? members.find((m) => m.player_id === viewer.id) : undefined;
  const isHost = !!viewer && lobby.host_id === viewer.id;
  // закрытое и приватное лобби постороннему — только экран входа (пароль или ссылка-приглашение)
  // организатор большого лобби — хост и в комнатах матчей, хотя сам в них может не играть
  // комнату матча большого открытого лобби гость открывает на просмотр: счёт и статистика, без адреса сервера и чата
  const cupOf = lobby.settings.cup_of;
  const watch = !mine && !isHost && !opts.admin && !!cupOf && (await getLobbyByCode(cupOf.code))?.visibility === "public";
  const access: LobbyView["access"] = watch
    ? "ok"
    : lobby.status === "closed" && !mine && !opts.admin ? "closed_lobby" : mine || isHost || opts.admin || lobby.visibility === "public" ? "ok" : "password";
  // приватное лобби постороннему без ссылки-приглашения не показываем вовсе
  const hidden = access !== "ok" && lobby.visibility === "private";
  const inGame = !!viewer && !!game && [...game.team1.players, ...game.team2.players].some((p) => p.id === viewer.id);
  const seesAddress = opts.admin || inGame || mine?.slot === "spec";

  // подсказки из «Микса» — из кэша; если он недоступен, комната работает без них
  const mixLoad = hidden ? Promise.resolve({ players: {} as Record<string, TwentyBrief>, fit: null }) : twentyBriefs().catch(() => ({ players: {} as Record<string, TwentyBrief>, fit: null }));
  const guarded = hidden ? {} : guardState(members.map((m) => m.player.steam_id));
  const [inVoice, { data: msgs }, { data: bans }, { data: past }, mapImages, mixData] = await Promise.all([
    hidden ? new Set<string>() : voiceOnline(members.map((m) => m.player_id)),
    access === "ok" && !watch
      ? db()
          .from("lobby_messages")
          .select("id, player_id, body, created_at, player:players(nickname, avatar_url)")
          .eq("lobby_id", lobby.id)
          .order("id", { ascending: false })
          .limit(80)
      : Promise.resolve({ data: [] }),
    isHost || opts.admin
      ? db().from("lobby_bans").select("player:players(id, nickname)").eq("lobby_id", lobby.id)
      : Promise.resolve({ data: [] }),
    access === "ok"
      ? db()
          .from("lobby_games")
          .select("id, team1, team2, team1_score, team2_score, winner, maps, finished_at")
          .eq("lobby_id", lobby.id)
          .eq("status", "finished")
          .order("finished_at", { ascending: false })
          .limit(5)
      : Promise.resolve({ data: [] }),
    getMapImages(),
    mixLoad,
  ]);
  const briefs = mixData.players;
  // быстрая игра: F16 Points участников (в калибровке — только число сыгранных игр)
  const fpRows = lobby.settings.quick && !hidden ? ((await db().from("quick_ratings").select("player_id, fp, games").in("player_id", members.map((m) => m.player_id))).data ?? []) : [];
  const fpOf = new Map(fpRows.map((r) => [r.player_id, r]));
  // игроку в комнате — его цифры из «Микса» без рейтинга по всем картам (тот нужен только для вето)
  const mixOf = (b: TwentyBrief | undefined): ViewMember["mix"] => (b ? { tier: b.tier, dayStreak: b.dayStreak ?? 0, rating: b.rating, maps: b.maps, wins: b.wins, matches: b.matches, kd: b.kd, adr: b.adr, hsPct: b.hsPct, role: b.role, best: b.best } : null);
  // баланс составов: только когда команд две; сила — рейтинг в «Миксе», у новичков — оценка по ELO
  const strengthOf = (slot: Slot) =>
    members
      .filter((m) => m.slot === slot)
      .map((m) => playerStrength(briefs[m.player.steam_id] ?? null, (lobby!.settings.pot ? lobby!.settings.pot_elo[m.player_id] : null) ?? m.player.faceit_elo ?? null, mixData.fit));
  const balance = hidden || teamSlotsOf(lobby.settings).length !== 2 ? null : teamBalance(strengthOf("team1"), strengthOf("team2"));

  const host = members.find((m) => m.player_id === lobby.host_id);
  let gotv: string | null = null;
  if (game?.server_address && game.settings.gotv) {
    const [ip, port] = game.server_address.split(":");
    gotv = `${ip}:${Number(port) + 5}`;
  }
  const turn = game?.status === "veto" ? lobbyTurn(game) : null;
  let mapEdge: ViewGame["map_edge"] = null;
  if (game?.status === "veto" && game.veto_pool.length) {
    const edge = vetoEdge(briefs, game.team1.players.map((p) => p.steam_id), game.team2.players.map((p) => p.steam_id), game.veto_pool);
    if (Object.values(edge).some((e) => e.team1 || e.team2)) mapEdge = edge;
  }

  const liveIdx = game && access === "ok" && game.status === "live" ? game.maps.findIndex((m) => m.status === "live") : -1;
  const liveMap = game && liveIdx >= 0 ? game.maps[liveIdx] : null;
  const board = game && liveMap ? await liveBoard(game.id, liveIdx + 1, liveMap.team1_score + liveMap.team2_score).catch(() => null) : null;
  const live = board?.stats ?? null;

  return {
    access,
    watch,
    now: new Date().toISOString(),
    me: viewer ? { id: viewer.id, slot: mine?.slot ?? null, isHost, isAdmin: opts.admin, inGame } : null,
    lobby: {
      id: lobby.id,
      code: lobby.code,
      visibility: lobby.visibility,
      status: lobby.status,
      settings: lobby.settings,
      team1_name: lobby.team1_name,
      team2_name: lobby.team2_name,
      bots: lobby.bots,
      host_id: lobby.host_id,
      host_name: host?.player.nickname ?? "—",
      ready_check_until: lobby.ready_check_until,
      draft: lobby.draft,
      // ссылкой-приглашением делятся участники
      invite_token: mine || opts.admin ? lobby.invite_token : null,
      has_password: !!lobby.password_hash,
      created_at: lobby.created_at,
    },
    captains: captainsOf(lobby, members),
    balance,
    teams: teamSlotsOf(lobby.settings).map((slot, i) => ({
      slot,
      name: cupTeams(lobby.settings.players) > 0 ? ((lobby.bracket as Cup | null)?.names?.[i] ?? `Команда ${i + 1}`) : i === 0 ? lobby.team1_name : lobby.team2_name,
    })),
    cup: access === "ok" ? viewCup(lobby, viewer?.id ?? null, isHost || opts.admin || lobby.visibility === "public", await cupMapScores(lobby).catch(() => new Map()), await cupWinners(lobby).catch(() => [])) : null,
    members: hidden
      ? []
      : members.map((m) => {
          const shield = guarded[m.player.steam_id]?.ok ?? false;
          const pot = lobby.settings.pot;
          // «Десятка»: ELO, с которым игрок допущен (зафиксированное на старте выбора), а не текущее из профиля
          const admitted = pot ? (lobby.settings.pot_elo[m.player_id] ?? null) : null;
          const elo = admitted ?? m.player.faceit_elo;
          return {
            id: m.player_id,
            steam_id: m.player.steam_id,
            nickname: m.player.nickname,
            avatar_url: m.player.avatar_url,
            faceit_level: m.player.faceit_level,
            faceit_elo: elo,
            slot: m.slot,
            premium: isPremium(m.player.premium_until),
            plusLevel: premiumStyle(m.player.premium_days, m.player.premium_until),
            admin: !!m.player.is_admin,
            ready: m.ready,
            online: isOnline(m),
            voice: inVoice.has(m.player_id),
            guard: shield,
            // допущенный игрок с ELO ниже 2200 — тир D: уровень уже проверен на входе; без рейтинга FACEIT — тоже D
            tier: !pot ? null : admitted ? (tierOf(admitted, 10) ?? "D") : !elo ? "D" : tierOf(elo, m.player.faceit_level),
            paid: pot && lobby.settings.pot_paid.includes(m.player_id),
            mix: mixOf(briefs[m.player.steam_id]),
            fp: lobby.settings.quick ? quickFp(fpOf.get(m.player_id)) : null,
          };
        }),
    bans: (bans ?? []).map((b) => b.player),
    messages: (msgs ?? [])
      .reverse()
      .map((m) => ({ id: m.id, player_id: m.player_id, nickname: m.player?.nickname ?? null, avatar_url: m.player?.avatar_url ?? null, body: m.body, created_at: m.created_at })),
    game:
      game && access === "ok"
        ? {
            id: game.id,
            status: game.status,
            best_of: game.best_of,
            team1: game.team1,
            team2: game.team2,
            maps: game.maps,
            veto: game.veto,
            veto_pool: game.veto_pool,
            // без ограничения по времени — срока нет, таймер в комнате не показывается
            veto_deadline: vetoUntimed(game) ? null : game.veto_deadline,
            veto_turn: turn?.team ?? null,
            veto_action: turn?.action ?? null,
            side_map: turn?.action === "side" ? turn.map : null,
            sides_by_pick: game.veto_pool.length > 0 && sidesByPick(game),
            map_edge: mapEdge,
            team1_score: game.team1_score,
            team2_score: game.team2_score,
            winner: game.winner,
            server_state: game.server_state,
            server_address: seesAddress && game.server_state === "ready" ? game.server_address : null,
            // GOTV раскрывает адрес сервера — только участникам лобби и админам
            gotv_address: game.server_state === "ready" && (!!mine || opts.admin) ? gotv : null,
            note: noteText(game.note, t),
            network: game.settings.network,
            finished_at: game.finished_at,
            live_stats: live?.length ? live : null,
            live_rounds: board?.detail?.rounds ?? null,
            live_side1: board?.detail?.side1 ?? null,
            live_duels: board?.detail?.duels ?? null,
          }
        : null,
    history: ((past ?? []) as { id: string; team1: GameTeam; team2: GameTeam; team1_score: number; team2_score: number; winner: 1 | 2 | null; maps: GameMap[]; finished_at: string | null }[]).map((g) => ({
      id: g.id,
      team1: g.team1.name,
      team2: g.team2.name,
      team1_score: g.team1_score,
      team2_score: g.team2_score,
      winner: g.winner,
      maps: g.maps.map((m) => m.map),
      finished_at: g.finished_at,
    })),
    mapImages,
  };
}
