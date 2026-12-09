import { wakeAgent } from "@/lib/server/agent-wake";
import "server-only";
import { randomInt } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { ANALYSIS_BUCKET } from "./analysis";
import { cardOf, forkCards, isDuel, mergeCards, mergeDuels, mergeForks, WARMUP_DUELS, type DuelCount, type ForkCard, type MomentCard } from "./moments-core";
import { getServerState, hostBusy } from "./server/state";
import { getSetting } from "./settings";
import { db } from "./supabase";

/*
 * «Переиграй свой момент». Клатчи из записей карт (server/analyzer/moments.mjs) лежат в закрытом хранилище:
 *   moments/<разбор>.json.gz           — моменты карты целиком (места, оружие, пути соперников) — их забирает агент;
 *   moments/player/<steamid>.json      — карточки моментов игрока для страницы.
 * Игрок жмёт «Переиграть» → команда агенту → запасной сервер поднимается и возвращает его в этот момент.
 */

/** Серверы под моменты: запасные, матчи на них не идут. Два — чтобы хватило сил идущим играм */
export const MOMENT_SERVERS = ["CS2-04", "CS2-05"];
/** Игр идёт столько и больше — серверный ПК занят, моменты подождут */
const BUSY_GAMES = 3;
/** Сколько живёт выданный сервер на странице: агент сам гасит его, когда игрок ушёл */
const SESSION_MS = 60 * 60_000;

const store = () => db().storage.from(ANALYSIS_BUCKET);

async function readList<V>(path: string): Promise<V[]> {
  const { data } = await store().download(path);
  if (!data) return [];
  try {
    const list = JSON.parse(await data.text());
    return Array.isArray(list) ? (list as V[]) : [];
  } catch {
    return [];
  }
}

const readCards = (steamId: string) => readList<MomentCard>(`moments/player/${steamId}.json`);
export const momentsOf = readCards;
/** Дуэли игрока по разборам — для разминки «на твоих смертях» */
export const duelsOf = (steamId: string) => readList<DuelCount>(`moments/player/${steamId}-duels.json`);
/** Развилки последних игр */
export const forksOf = (steamId: string) => readList<ForkCard>(`moments/player/${steamId}-forks.json`);

async function readMoments(analysis: string): Promise<{ kind?: string; round: number; map: string; hero?: { steamid: string } }[]> {
  const { data } = await store().download(`moments/${analysis}.json.gz`);
  return data ? JSON.parse(gunzipSync(Buffer.from(await data.arrayBuffer()), { maxOutputLength: 60_000_000 }).toString("utf8")) : [];
}

/** Моменты карты от разборщика: файл целиком и карточки каждому игроку */
export async function saveMoments(analysis: string, gz: Uint8Array): Promise<number> {
  const raw = JSON.parse(gunzipSync(gz, { maxOutputLength: 60_000_000 }).toString("utf8")) as unknown;
  if (!Array.isArray(raw)) throw new Error("not a list");
  const { data: row } = await db().from("demo_analyses").select("created_at").eq("id", analysis).maybeSingle();
  if (!row) throw new Error("no analysis");
  const { error } = await store().upload(`moments/${analysis}.json.gz`, gz, { contentType: "application/gzip", upsert: true });
  if (error) throw new Error(error.message);
  const byPlayer = new Map<string, MomentCard[]>();
  const duels = new Map<string, { map: string; n: number }>();
  const forks = new Map<string, ForkCard[]>();
  for (const m of raw.slice(0, 700)) {
    const fork = forkCards(m, analysis, row.created_at);
    for (const f of fork) forks.set(f.steamid, [...(forks.get(f.steamid) ?? []), f.card]);
    if (fork.length) continue;
    if (isDuel(m)) {
      const d = m as { map?: unknown; hero?: { steamid?: unknown } };
      const id = String(d.hero?.steamid ?? ""), map = String(d.map ?? "");
      if (/^\d{17}$/.test(id) && /^[a-z0-9_]{1,40}$/.test(map)) duels.set(id, { map, n: (duels.get(id)?.n ?? 0) + 1 });
      continue;
    }
    const r = cardOf(m, analysis, row.created_at);
    if (r) byPlayer.set(r.steamid, [...(byPlayer.get(r.steamid) ?? []), r.card]);
  }
  for (const [steamId, cards] of byPlayer) {
    const next = mergeCards(await readCards(steamId), cards, analysis);
    const { error: e } = await store().upload(`moments/player/${steamId}.json`, JSON.stringify(next), { contentType: "application/json", upsert: true });
    if (e) throw new Error(e.message);
  }
  for (const [steamId, d] of duels) {
    const next = mergeDuels(await duelsOf(steamId), { analysis, map: d.map, n: d.n, at: row.created_at });
    const { error: e } = await store().upload(`moments/player/${steamId}-duels.json`, JSON.stringify(next), { contentType: "application/json", upsert: true });
    if (e) throw new Error(e.message);
  }
  for (const [steamId, cards] of forks) {
    const { error: e } = await store().upload(`moments/player/${steamId}-forks.json`, JSON.stringify(mergeForks(await forksOf(steamId), cards, analysis)), { contentType: "application/json", upsert: true });
    if (e) throw new Error(e.message);
  }
  return new Set([...byPlayer.keys(), ...duels.keys(), ...forks.keys()]).size;
}

/** Один момент целиком — агенту */
export async function momentFile(analysis: string, round: number, steamId: string): Promise<unknown | null> {
  return (await readMoments(analysis)).find((m) => !m.kind && m.round === round && m.hero?.steamid === steamId) ?? null;
}

/** Развилка целиком — агенту */
export async function forkFile(analysis: string, round: number): Promise<unknown | null> {
  return (await readMoments(analysis)).find((m) => m.kind === "fork" && m.round === round) ?? null;
}

/** Разминка: десять случайных дуэлей игрока на карте из последних игр, каждый раз другие */
export async function warmupFile(steamId: string, map: string): Promise<unknown | null> {
  const from = (await duelsOf(steamId)).filter((d) => d.map === map).slice(0, 6);
  const all = (await Promise.all(from.map((d) => readMoments(d.analysis)))).flat().filter((m) => m.kind === "duel" && m.hero?.steamid === steamId && m.map === map);
  for (let i = all.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [all[i], all[j]] = [all[j], all[i]];
  }
  // по сторонам подряд: иначе сервер между дуэлями то и дело меняет команды
  const pick = all.slice(0, WARMUP_DUELS).sort((a, b) => String((a as { side?: string }).side).localeCompare(String((b as { side?: string }).side)));
  return pick.length ? { map, duels: pick } : null;
}

/*
 * «Тренировка»: раскидки профи из демок (server/analyzer/nades.mjs) по картам — nades/<карта>.json.gz,
 * список карт с числом раскидок — nades/index.json. Сервер ставит в точку броска с углом профи и судит, куда легла граната.
 */
export type TrainMap = { map: string; n: number };

/** Карты, для которых собраны раскидки */
export async function trainMaps(): Promise<TrainMap[]> {
  const { data } = await store().download("nades/index.json");
  if (!data) return [];
  try {
    const index = JSON.parse(await data.text()) as Record<string, number>;
    return Object.entries(index).filter(([map, n]) => /^[a-z0-9_]{1,40}$/.test(map) && n > 0).map(([map, n]) => ({ map, n })).sort((a, b) => a.map.localeCompare(b.map));
  } catch {
    return [];
  }
}

/** Раскидки карты от сборщика: файл и строка в списке карт */
export async function saveNades(map: string, gz: Uint8Array): Promise<number> {
  const pack = JSON.parse(gunzipSync(gz, { maxOutputLength: 20_000_000 }).toString("utf8")) as { kind?: string; map?: string; lineups?: unknown[] };
  if (pack.kind !== "nades" || pack.map !== map || !Array.isArray(pack.lineups)) throw new Error("not a nades pack");
  const { error } = await store().upload(`nades/${map}.json.gz`, gz, { contentType: "application/gzip", upsert: true });
  if (error) throw new Error(error.message);
  const index = Object.fromEntries((await trainMaps()).map((m) => [m.map, m.n]));
  index[map] = pack.lineups.length;
  const { error: e } = await store().upload("nades/index.json", JSON.stringify(index), { contentType: "application/json", upsert: true });
  if (e) throw new Error(e.message);
  return pack.lineups.length;
}

/** Тренировка целиком — агенту: { kind: "train", map, nades } */
export async function trainFile(map: string): Promise<unknown | null> {
  const { data } = await store().download(`nades/${map}.json.gz`);
  if (!data) return null;
  const pack = JSON.parse(gunzipSync(Buffer.from(await data.arrayBuffer()), { maxOutputLength: 20_000_000 }).toString("utf8")) as { map: string; lineups: unknown[] };
  return { kind: "train", map: pack.map, nades: pack.lineups };
}

export type MomentSession = { state: "starting" | "ready" | "error"; analysis: string | null; round: number | null; /** разминка на этой карте */ warmup: string | null; /** тренировка раскидок на этой карте */ train: string | null; /** развилка: зайти может вся десятка */ fork: boolean; address: string | null; password: string | null; error: string | null };

/** Последний запрос игрока: сервер поднимается, готов или не вышло */
export async function momentSession(playerId: string): Promise<MomentSession | null> {
  const { data } = await db()
    .from("agent_commands")
    .select("status, result, payload, instance, created_at")
    .eq("type", "moment")
    .eq("created_by", playerId)
    .gt("created_at", new Date(Date.now() - SESSION_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const p = data.payload as { analysis?: string; round?: number; warmup?: string; train?: string; fork?: boolean; password: string };
  const base = { analysis: p.analysis ?? null, round: p.round ?? null, warmup: p.warmup ?? null, train: p.train ?? null, fork: p.fork === true, address: null, password: null, error: null };
  if (data.status === "error") return { ...base, state: "error", error: data.result };
  if (data.status !== "done") return { ...base, state: "starting" };
  const { instances, host } = await getServerState();
  // игрок ушёл, агент погасил сервер — сеанс кончился
  if (!hostBusy(host).instances.has(data.instance ?? "") && Date.now() - Date.parse(data.created_at) > 3 * 60_000) return null;
  const port = instances.find((i) => i.name === data.instance)?.port;
  const ip = ((await getSetting("INTERNET_IP")) ?? "").trim() || ((await getSetting("PLAYER_IP")) ?? "").trim();
  return port && ip ? { ...base, state: "ready", address: `${ip}:${port}`, password: p.password } : { ...base, state: "error", error: null };
}

export type MomentWish = { analysis: string; round: number; fork?: true } | { warmup: string } | { train: string };

/** Код причины, по которой момент сейчас не начать; null — команда ушла агенту */
export async function startMoment(player: { id: string; steam_id: string }, wish: MomentWish): Promise<"missing" | "offline" | "busy" | "games" | null> {
  const known =
    "train" in wish ? (await trainMaps()).some((m) => m.map === wish.train)
    : "warmup" in wish ? (await duelsOf(player.steam_id)).some((d) => d.map === wish.warmup)
    : (wish.fork ? await forksOf(player.steam_id) : await readCards(player.steam_id)).some((c) => c.analysis === wish.analysis && c.round === wish.round);
  if (!known) return "missing";
  const { online, instances, host } = await getServerState();
  const busy = hostBusy(host);
  if (!online || busy.host) return "offline";
  const [{ count: lobby }, { count: cup }, { data: mine }, { data: waiting }] = await Promise.all([
    db().from("lobby_games").select("id", { count: "exact", head: true }).in("status", ["waiting", "live"]),
    db().from("matches").select("id", { count: "exact", head: true }).in("status", ["ready", "live"]),
    db().from("agent_commands").select("instance").eq("type", "moment").eq("created_by", player.id).eq("status", "done").gt("created_at", new Date(Date.now() - SESSION_MS).toISOString()).order("created_at", { ascending: false }).limit(1),
    db().from("agent_commands").select("instance").eq("type", "moment").in("status", ["pending", "sent"]),
  ]);
  if ((lobby ?? 0) + (cup ?? 0) >= BUSY_GAMES) return "games";
  const starting = new Set((waiting ?? []).map((w) => w.instance));
  // свой сервер ещё работает — следующий момент на нём же, без нового запуска
  const own = mine?.[0]?.instance;
  const free = MOMENT_SERVERS.filter((n) => instances.some((i) => i.name === n) && !starting.has(n) && (n === own || !busy.instances.has(n)));
  const pick = own && free.includes(own) ? own : free[0];
  if (!pick) return "busy";
  const { error } = await db().from("agent_commands").insert({ instance: pick, type: "moment", created_by: player.id, payload: { ...wish, steam_id: player.steam_id, password: String(randomInt(100000, 999999)) } });
  if (error) throw new Error("Не удалось поставить команду агенту в очередь", { cause: error });
  wakeAgent();
  return null;
}
