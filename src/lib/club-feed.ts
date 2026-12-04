import "server-only";
import { unstable_cache } from "next/cache";
import { db } from "./supabase";
import { loadTwentyData, type TwentyData } from "./twenty";
import { RECORDS, buildTwenty, currentSeason, playDayOf, type FeatKind, type Tier } from "./twenty-core";

/**
 * Лента клуба: что яркого случилось за последние дни — эйсы, карты на 30 убийств, новые рекорды и достижения, свежие хайлайты.
 * Всё считается из сыгранных игр «Микса», отдельной таблицы событий нет: лента не может разойтись со статистикой.
 */
export type FeedKind = FeatKind | "record" | "achievement" | "clip";
export type FeedItem = {
  key: string;
  at: string;
  steam_id: string;
  nickname: string;
  avatar_url: string | null;
  kind: FeedKind;
  /** число поступка («32», «2.05») или значение рекорда */
  value: string;
  /** название рекорда или достижения — русский ключ перевода */
  label: string | null;
  tier: Tier | null;
  map: string | null;
  href: string;
};

const FEED_DAYS = 4;
const FEED_MAX = 14;
/** одному игроку — не больше стольких строк подряд: лента про клуб, а не про одного человека */
const PER_PLAYER = 3;
/** хайлайты приходят пачкой после вечера — в ленту идут не больше трёх, иначе они вытеснят всё остальное */
const CLIPS_MAX = 3;
const TIER_WEIGHT: Record<Tier, number> = { gold: 3, silver: 2, bronze: 1 };

// игры «Микса» грузятся целиком и нужны сразу нескольким блокам страницы — держим один общий запрос 20 секунд
let shared: { at: number; data: Promise<TwentyData> } | null = null;
export function sharedTwentyData(): Promise<TwentyData> {
  if (!shared || Date.now() - shared.at > 20_000) {
    const mine = { at: Date.now(), data: loadTwentyData() };
    mine.data.catch(() => {
      if (shared === mine) shared = null;
    });
    shared = mine;
  }
  return shared.data;
}

type ClipRow = { id: string; steam_id: string | null; created_at: string; lobby_game_id: string | null; player: { steam_id: string; nickname: string; avatar_url: string | null } | null };

export const getClubFeed = unstable_cache(
  async (): Promise<FeedItem[]> => {
    const data = await sharedTwentyData();
    const now = Date.now();
    const since = now - FEED_DAYS * 86_400_000;
    const full = buildTwenty(data.games, data.stats, { fixed: data.fixed, now });
    const who = (steamId: string, name: string | null) => ({ steam_id: steamId, nickname: data.players[steamId]?.nickname ?? name ?? "—", avatar_url: data.players[steamId]?.avatar_url ?? null });
    const items: FeedItem[] = [];

    for (const m of full.moments(since)) {
      if (!m.at) continue;
      items.push({ key: `m:${m.game_id}:${m.map}:${m.steam_id}`, at: m.at, ...who(m.steam_id, m.name), kind: m.kind, value: m.value, label: null, tier: null, map: m.map, href: `/lobbies/games/${m.game_id}` });
    }

    for (const r of full.records) {
      if (!r.at || Date.parse(r.at) < since) continue;
      items.push({ key: `r:${r.key}`, at: r.at, ...who(r.steam_id, r.name), kind: "record", value: r.value, label: RECORDS[r.key], tier: null, map: r.map, href: r.game_id ? `/lobbies/games/${r.game_id}` : "/twenty" });
    }

    // достижения, которых не было четыре дня назад: сравниваем с рейтингом по играм до этого момента
    const before = buildTwenty(data.games.filter((g) => Date.parse(g.finished_at ?? "") < since), data.stats, { fixed: data.fixed, now: since });
    const had = new Map(before.achievementBoard().map((a) => [a.key, new Set(a.holders)]));
    const fresh = new Map<string, { key: string; label: string; tier: Tier }[]>();
    for (const a of full.achievementBoard()) {
      for (const id of a.holders) {
        if (had.get(a.key)?.has(id)) continue;
        // звание могло перейти и без игры (сменился сезон) — в ленту идёт только тот, кто в эти дни играл
        if (full.lastPlayed(id) < since) continue;
        fresh.set(id, [...(fresh.get(id) ?? []), { key: a.key, label: a.label, tier: a.tier }]);
      }
    }
    for (const [id, list] of fresh) {
      const at = new Date(full.lastPlayed(id)).toISOString();
      for (const a of list.sort((x, y) => TIER_WEIGHT[y.tier] - TIER_WEIGHT[x.tier]).slice(0, 2)) {
        items.push({ key: `a:${a.key}:${id}`, at, ...who(id, null), kind: "achievement", value: "", label: a.label, tier: a.tier, map: null, href: `/players/${id}?tab=mix` });
      }
    }

    // свежие хайлайты: по одному на игрока
    const { data: clips, error } = await db()
      .from("allstar_clips")
      .select("id, steam_id, created_at, lobby_game_id, player:players(steam_id, nickname, avatar_url)")
      .eq("status", "Processed")
      .gte("created_at", new Date(since).toISOString())
      .order("created_at", { ascending: false })
      .limit(40);
    const seen = new Set<string>();
    for (const c of error ? [] : ((clips ?? []) as unknown as ClipRow[])) {
      const p = c.player;
      if (!p || seen.has(p.steam_id)) continue;
      seen.add(p.steam_id);
      items.push({ key: `c:${c.id}`, at: c.created_at, steam_id: p.steam_id, nickname: p.nickname, avatar_url: p.avatar_url, kind: "clip", value: "", label: null, tier: null, map: null, href: c.lobby_game_id ? `/lobbies/games/${c.lobby_game_id}?clip=${c.id}` : `/players/${p.steam_id}?tab=clips` });
    }

    const count = new Map<string, number>();
    let clipsShown = 0;
    return items
      .sort((x, y) => y.at.localeCompare(x.at))
      .filter((x) => x.kind !== "clip" || ++clipsShown <= CLIPS_MAX)
      .filter((x) => {
        const n = (count.get(x.steam_id) ?? 0) + 1;
        count.set(x.steam_id, n);
        return n <= PER_PLAYER;
      })
      .slice(0, FEED_MAX);
  },
  ["club-feed", "v1"],
  { revalidate: 120 },
);

export type DayTopRow = { steam_id: string; nickname: string; avatar_url: string | null; rating: number; maps: number; kills: number; deaths: number };

/** Лучшие игроки сегодняшнего игрового дня (от двух карт) — для экрана в зале. В кэше минуту */
export const getDayTop = unstable_cache(
  async (): Promise<{ day: string; rows: DayTopRow[] }> => {
    const data = await sharedTwentyData();
    const day = playDayOf(new Date().toISOString());
    const today = data.games.filter((g) => playDayOf(g.finished_at) === day);
    const rows = today.length ? buildTwenty(today, data.stats).rows : [];
    return { day, rows: rows.slice(0, 8).map((r) => ({ steam_id: r.steam_id, nickname: data.players[r.steam_id]?.nickname ?? r.name ?? "—", avatar_url: data.players[r.steam_id]?.avatar_url ?? null, rating: r.rating, maps: r.maps, kills: r.kills, deaths: r.deaths })) };
  },
  ["club-day-top", "v1"],
  { revalidate: 60 },
);

export type SeasonBoardRow = { steam_id: string; nickname: string; avatar_url: string | null; rating: number; maps: number; qualified: boolean; prize: number | null };

/** Первые восемь идущего сезона — для экрана в зале. В кэше 2 минуты */
export const getSeasonBoard = unstable_cache(
  async (): Promise<{ key: string; rows: SeasonBoardRow[] }> => {
    const data = await sharedTwentyData();
    const key = currentSeason();
    const season = buildTwenty(data.games, data.stats, { season: key, fixed: data.fixed });
    return { key, rows: season.rows.slice(0, 8).map((r) => ({ steam_id: r.steam_id, nickname: data.players[r.steam_id]?.nickname ?? r.name ?? "—", avatar_url: data.players[r.steam_id]?.avatar_url ?? null, rating: r.rating, maps: r.maps, qualified: r.qualified, prize: r.prize })) };
  },
  ["club-season-board", "v1"],
  { revalidate: 120 },
);

export type ClipThumb = { id: string; thumb: string; nickname: string; title: string };

/** Свежие хайлайты с картинкой — для экрана в зале (само видео открывается только в профиле) */
export async function recentClipThumbs(limit = 6): Promise<ClipThumb[]> {
  const { data, error } = await db()
    .from("allstar_clips")
    .select("id, title, thumb_url, player:players(nickname)")
    .eq("status", "Processed")
    .not("thumb_url", "is", null)
    .gte("created_at", new Date(Date.now() - FEED_DAYS * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return ((data ?? []) as unknown as { id: string; title: string; thumb_url: string; player: { nickname: string } | null }[]).map((c) => ({ id: c.id, thumb: c.thumb_url, nickname: c.player?.nickname ?? "—", title: c.title }));
}
