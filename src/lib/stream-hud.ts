import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "./supabase";
import { env } from "./env";
import { ratingOf } from "./quick";
import { CALIBRATION_GAMES } from "./quick-core";
import { guardLive } from "./guard";
import { getStreamPromo } from "./stream-promo";
import type { Gsi, HudMeta } from "./stream-hud-types";

type StatRow = { kills: number; deaths: number; damage: number; headshot_kills: number; rounds_played: number; updated_at: string };
const FORM_MAPS = 10;

/** Форма за последние карты: У/С, урон за раунд, % в голову; исходы последних 5 игр в лобби и быстрой игре */
async function formOf(steam: string): Promise<HudMeta["form"]> {
  const cols = "kills, deaths, damage, headshot_kills, rounds_played, updated_at";
  const [lobby, cup] = await Promise.all([
    db().from("lobby_player_stats").select(`${cols}, game_id, map_number, team`).eq("steam_id", steam).order("updated_at", { ascending: false }).limit(FORM_MAPS),
    db().from("player_map_stats").select(cols).eq("steam_id", steam).order("updated_at", { ascending: false }).limit(FORM_MAPS),
  ]);
  const rows: StatRow[] = [...(lobby.data ?? []), ...(cup.data ?? [])].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, FORM_MAPS);
  if (!rows.length) return null;
  const sum = (k: keyof Omit<StatRow, "updated_at">) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const kills = sum("kills"), rounds = sum("rounds_played");
  const games = [...new Set((lobby.data ?? []).map((r) => r.game_id))];
  const { data: done } = games.length ? await db().from("lobby_games").select("id, maps").in("id", games) : { data: [] };
  const byId = new Map((done ?? []).map((g) => [g.id, Array.isArray(g.maps) ? (g.maps as { winner?: number | null }[]) : []]));
  const last: ("W" | "L")[] = [];
  for (const r of lobby.data ?? []) {
    const w = byId.get(r.game_id)?.[r.map_number - 1]?.winner;
    if (w === 1 || w === 2) last.push(w === r.team ? "W" : "L");
  }
  return {
    maps: rows.length,
    kd: Math.round((kills / Math.max(1, sum("deaths"))) * 100) / 100,
    adr: Math.round(sum("damage") / Math.max(1, rounds)),
    hs: kills ? Math.round((sum("headshot_kills") / kills) * 100) : 0,
    last: last.slice(0, 5),
  };
}

/*
 * Худы для стрима. CS2 игрока сама шлёт состояние игры (Game State Integration) на /api/gsi — по файлу настройки
 * со страницы /stream; OBS открывает /hud?key=… и получает его одним соединением (/api/hud/[key]).
 * Играющему CS2 отдаёт только его собственные данные, зрителю (GOTV, демо) — всю десятку: подсмотреть врага худ не даёт.
 * Ключи — подпись id игрока: один для записи (в файле CS2), другой для показа (в ссылке OBS); по ссылке данные не подделать.
 * Состояние — в памяти процесса сайта: после выкладки худ продолжит сам, обнулится только счёт «сегодня».
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sign = (kind: "w" | "r", id: string) => createHmac("sha256", env.sessionSecret).update(`stream:${kind}:${id}`).digest("base64url").slice(0, 24);

export const writeKey = (id: string) => `${id}.${sign("w", id)}`;
export const readKey = (id: string) => `${id}.${sign("r", id)}`;

/** id игрока, если ключ настоящий */
export function checkKey(kind: "w" | "r", key: unknown): string | null {
  if (typeof key !== "string" || key.length > 80) return null;
  const [id, sig] = key.split(".");
  if (!UUID.test(id ?? "") || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(kind, id));
  return a.length === b.length && timingSafeEqual(a, b) ? id : null;
}

type Listener = (event: "g" | "m", data: string) => void;
type Room = {
  at: number; raw: string | null; subs: Set<Listener>;
  phase: string | null; team: string | null; day: { w: number; l: number };
  meta: string | null; metaAt: number; metaFor: string; loading: boolean;
};
const holder = globalThis as { __f16Hud?: Map<string, Room> };
const rooms: Map<string, Room> = (holder.__f16Hud ??= new Map());
const META_MS = 60_000;
const KEEP_MS = 8 * 3600_000;

function room(id: string): Room {
  let r = rooms.get(id);
  if (!r) {
    r = { at: 0, raw: null, subs: new Set(), phase: null, team: null, day: { w: 0, l: 0 }, meta: null, metaAt: 0, metaFor: "", loading: false };
    rooms.set(id, r);
  }
  return r;
}

/** Ник, аватар и очки стримера, аватары десятки (наши игроки) */
async function refreshMeta(id: string, r: Room, steams: string[]) {
  const want = steams.join(",");
  if (r.loading || (r.meta && r.metaFor === want && Date.now() - r.metaAt < META_MS)) return;
  r.loading = true;
  try {
    const { data: me } = await db().from("players").select("id, steam_id, nickname, avatar_url, faceit_elo").eq("id", id).maybeSingle();
    if (!me) return;
    const [rating, form, promo, { data: ten }] = await Promise.all([
      ratingOf(me),
      me.steam_id ? formOf(me.steam_id).catch(() => null) : null,
      getStreamPromo().catch(() => ({ news: "", sponsor: null })),
      steams.length ? db().from("players").select("steam_id, nickname, avatar_url").in("steam_id", steams) : Promise.resolve({ data: [] as { steam_id: string; nickname: string; avatar_url: string | null }[] }),
    ]);
    const meta: HudMeta = {
      me: { nick: me.nickname, avatar: me.avatar_url },
      rating: { fp: rating.fp, games: rating.games, calibrated: rating.calibrated, tier: rating.tier, need: CALIBRATION_GAMES },
      day: r.day,
      // значок — только когда Guard реально работает (отметка «пускать без Guard» не в счёт)
      guard: guardLive().some((l) => l.steam === me.steam_id && l.status === "ok"),
      form,
      promo: { ref: me.nickname, ...promo },
      avatars: Object.fromEntries((ten ?? []).filter((p) => p.avatar_url).map((p) => [p.steam_id, p.avatar_url as string])),
    };
    r.meta = JSON.stringify(meta);
    r.metaAt = Date.now();
    r.metaFor = want;
    for (const f of r.subs) f("m", r.meta);
  } catch (e) {
    console.error("stream hud meta", e);
  } finally {
    r.loading = false;
  }
}

/** Состояние игры от CS2 */
export function pushGsi(id: string, g: Gsi) {
  const r = room(id);
  const now = Date.now();
  // новый вечер — счёт заново
  if (r.at && now - r.at > KEEP_MS) r.day = { w: 0, l: 0 };
  r.at = now;
  if (g.player?.steamid && g.player.steamid === g.provider?.steamid && g.player.team) r.team = g.player.team;
  const phase = g.map?.phase ?? null;
  const ranked = g.map?.mode === "competitive" || g.map?.mode === "scrimcomp2v2" || g.map?.mode === "premier";
  // своя игра доиграна (не просмотр GOTV) — в счёт «сегодня»
  if (phase === "gameover" && r.phase === "live" && ranked && !g.allplayers && r.team) {
    const ct = Number(g.map?.team_ct?.score ?? 0), t = Number(g.map?.team_t?.score ?? 0);
    const mine = r.team === "CT" ? ct : t, other = r.team === "CT" ? t : ct;
    if (mine !== other) {
      r.day = mine > other ? { ...r.day, w: r.day.w + 1 } : { ...r.day, l: r.day.l + 1 };
      r.metaAt = 0;
    }
  }
  if (!g.map) r.team = null;
  r.phase = phase;
  const out = { ...g };
  for (const k of ["auth", "previously", "added"] as const) delete (out as Record<string, unknown>)[k];
  r.raw = JSON.stringify(out);
  for (const f of r.subs) f("g", r.raw);
  if (r.subs.size) void refreshMeta(id, r, Object.keys(g.allplayers ?? {}).filter((x) => /^\d{17}$/.test(x)).sort().slice(0, 12));
  for (const [k, x] of rooms) if (!x.subs.size && now - x.at > KEEP_MS) rooms.delete(k);
}

/** Подписка худа: сразу последнее состояние (если свежее), дальше — по мере прихода */
export function watchHud(id: string, f: Listener): () => void {
  const r = room(id);
  r.subs.add(f);
  if (r.meta) f("m", r.meta);
  if (r.raw && Date.now() - r.at < 60_000) f("g", r.raw);
  void refreshMeta(id, r, r.metaFor ? r.metaFor.split(",") : []);
  return () => r.subs.delete(f);
}
