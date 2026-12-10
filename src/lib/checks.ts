import "server-only";
import { gunzipSync, gzipSync } from "node:zlib";
import { isAdmin } from "./admin";
import { ANALYSIS_BUCKET } from "./analysis";
import { db } from "./supabase";
import type { Player } from "./types";

/*
 * Проверка игроков по демкам (server/analyzer/check.mjs): покадровый разбор каждой карты — прицел, реакция,
 * слежение за врагом сквозь стены, движение. Результат карты — gzip-JSON в закрытом хранилище (checks/<демка>.json.gz),
 * список карт с цифрами игроков — там же (checks/index.json.gz).
 * Видят только админы и те, кому админ открыл доступ (app_settings.CHECK_VIEWERS — SteamID через запятую).
 * Цифры — признаки для просмотра демки, а не доказательство: решение о бане принимает человек.
 */

export type CheckPlayer = {
  steamid: string;
  name: string;
  side: "T" | "CT";
  sec: number;
  wall: { blindSec: number; aim5: number | null; aim10: number | null; tracks: number; trackSec: number | null; sights: number; sightsCold: number; sightAng: number | null; sightColdAng: number | null; preaim: number; killsWall: number; killsWallCold: number; killsSmoke: number; killsSmokeCold: number };
  aim: { hits: number; ttd: number | null; ttdN: number; ttdCold: number | null; ttdColdN: number; fast: number; turnBefore: number | null; snaps: number; snapsNoMouse: number; bigTurns: number; bigTurnsNoMouse: number | null; kills: number; hs: number | null; killsBlind: number; killsNoscope: number; killsAir: number; killDist: number | null };
  move: { shots: number; still: number | null; shotSpeed: number; adSwitch: number; adPerfect: number | null; adOverlap: number | null; jumps: number; bhops: number; bhopBest: number };
};
export type CheckMoment = { p: number; r: number; t: number; s: number; k: string; v: number | null; d: Record<string, number | string> | null };
export type CheckResult = { v: number; map: string; rounds: number; geometry: boolean; players: CheckPlayer[]; moments: CheckMoment[] };
/** Карточка карты в списке: без моментов */
export type CheckCard = { file: string; matchzy: number; map_number: number; at: string; map: string; rounds: number; geometry: boolean; players: CheckPlayer[] };

export const CHECK_FILE = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_\d+_map\d+_[\w.@-]{1,80}\.dem$/;
const INDEX = "checks/index.json.gz";
const VIEWERS_KEY = "CHECK_VIEWERS";

export async function checkViewers(): Promise<string[]> {
  const { data } = await db().from("app_settings").select("value").eq("key", VIEWERS_KEY).maybeSingle();
  return String(data?.value ?? "").split(",").map((s) => s.trim()).filter((s) => /^\d{17}$/.test(s));
}

export async function setCheckViewers(list: string[], adminId: string) {
  const value = [...new Set(list)].join(",");
  if (!value) await db().from("app_settings").delete().eq("key", VIEWERS_KEY);
  else await db().from("app_settings").upsert({ key: VIEWERS_KEY, value, updated_by: adminId, updated_at: new Date().toISOString() });
}

/** Вкладку видят админы и те, кому админ открыл доступ */
export async function canViewChecks(viewer: Player | null): Promise<boolean> {
  if (!viewer) return false;
  if (isAdmin(viewer)) return true;
  return (await checkViewers()).includes(viewer.steam_id);
}

async function readJson<T>(path: string): Promise<T | null> {
  const { data, error } = await db().storage.from(ANALYSIS_BUCKET).download(path);
  if (error || !data) return null;
  try {
    return JSON.parse(gunzipSync(Buffer.from(await data.arrayBuffer())).toString("utf8")) as T;
  } catch {
    return null;
  }
}

/** Все проверенные карты, новые сверху */
export async function listChecks(): Promise<CheckCard[]> {
  const list = (await readJson<CheckCard[]>(INDEX)) ?? [];
  return list.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export async function getCheck(file: string): Promise<CheckResult | null> {
  if (!CHECK_FILE.test(file)) return null;
  return readJson<CheckResult>(`checks/${file}.json.gz`);
}

/** Результат проверки от программы на серверном ПК: файл — в хранилище, карточка — в список */
export async function saveCheck(meta: { file: string; matchzy: number; map_number: number; at: string }, gz: Uint8Array): Promise<string | null> {
  let res: CheckResult;
  try {
    res = JSON.parse(gunzipSync(gz).toString("utf8")) as CheckResult;
  } catch {
    return "bad file";
  }
  if (!res || !Array.isArray(res.players) || !Array.isArray(res.moments) || typeof res.map !== "string") return "bad file";
  const store = db().storage.from(ANALYSIS_BUCKET);
  const up = await store.upload(`checks/${meta.file}.json.gz`, gz, { contentType: "application/gzip", upsert: true });
  if (up.error) return up.error.message;
  const list = ((await readJson<CheckCard[]>(INDEX)) ?? []).filter((c) => c.file !== meta.file);
  list.push({ ...meta, map: res.map, rounds: res.rounds, geometry: !!res.geometry, players: res.players.slice(0, 12) });
  const idx = await store.upload(INDEX, gzipSync(JSON.stringify(list)), { contentType: "application/gzip", upsert: true });
  return idx.error ? idx.error.message : null;
}

// ───────────────────────── сводка по игроку и норма клуба

export type CheckTotals = {
  steamid: string;
  name: string;
  maps: number;
  /** доля времени без информации о враге, когда прицел в 5° от врага за стеной, % */
  aim5: number | null;
  blindSec: number;
  /** эпизодов слежения за движущимся врагом за стеной на карту */
  tracks: number;
  tracksPerMap: number;
  preaim: number;
  sightsCold: number;
  /** доля выходов врага, когда прицел уже стоял на нём (без информации), % */
  preaimShare: number | null;
  /** медиана времени от появления врага до урона, мс (без информации о враге) */
  ttdCold: number | null;
  ttdColdN: number;
  fast: number;
  snaps: number;
  snapsNoMouse: number;
  noMouse: number | null;
  kills: number;
  hs: number | null;
  wallCold: number;
  smokeCold: number;
  still: number | null;
  adPerfect: number | null;
  bhopBest: number;
};

const weighted = (rows: { v: number | null; w: number }[]) => {
  let s = 0, w = 0;
  for (const r of rows) if (r.v != null && r.w > 0) { s += r.v * r.w; w += r.w; }
  return w ? Math.round((10 * s) / w) / 10 : null;
};

export function totalsOf(cards: CheckCard[]): CheckTotals[] {
  const by = new Map<string, CheckPlayer[]>();
  for (const c of cards) for (const p of c.players) by.set(p.steamid, [...(by.get(p.steamid) ?? []), p]);
  return [...by.entries()].map(([steamid, ps]) => {
    const sum = (f: (p: CheckPlayer) => number) => ps.reduce((a, p) => a + (f(p) || 0), 0);
    const tracks = sum((p) => p.wall.tracks), preaim = sum((p) => p.wall.preaim), sightsCold = sum((p) => p.wall.sightsCold);
    return {
      steamid,
      name: ps[0].name,
      maps: ps.length,
      aim5: weighted(ps.map((p) => ({ v: p.wall.aim5, w: p.wall.blindSec }))),
      blindSec: sum((p) => p.wall.blindSec),
      tracks,
      tracksPerMap: Math.round((10 * tracks) / ps.length) / 10,
      preaim,
      sightsCold,
      preaimShare: sightsCold >= 10 ? Math.round((1000 * preaim) / sightsCold) / 10 : null,
      ttdCold: weighted(ps.map((p) => ({ v: p.aim.ttdCold, w: p.aim.ttdColdN }))),
      ttdColdN: sum((p) => p.aim.ttdColdN),
      fast: sum((p) => p.aim.fast),
      snaps: sum((p) => p.aim.snaps),
      snapsNoMouse: sum((p) => p.aim.snapsNoMouse),
      noMouse: weighted(ps.map((p) => ({ v: p.aim.bigTurnsNoMouse, w: p.aim.bigTurns }))),
      kills: sum((p) => p.aim.kills),
      hs: weighted(ps.map((p) => ({ v: p.aim.hs, w: p.aim.kills }))),
      wallCold: sum((p) => p.wall.killsWallCold),
      smokeCold: sum((p) => p.wall.killsSmokeCold),
      still: weighted(ps.map((p) => ({ v: p.move.still, w: p.move.shots }))),
      adPerfect: weighted(ps.map((p) => ({ v: p.move.adPerfect, w: p.move.adSwitch }))),
      bhopBest: Math.max(0, ...ps.map((p) => p.move.bhopBest)),
    };
  });
}

/** Признаки, по которым игрок сравнивается с клубом: выше нормы (hi) или ниже (lo) — подозрительно */
export const CHECK_SIGNS = [
  { key: "aim5", dir: "hi" },
  { key: "tracksPerMap", dir: "hi" },
  { key: "preaimShare", dir: "hi" },
  { key: "ttdCold", dir: "lo" },
  { key: "fast", dir: "hi" },
  { key: "snapsNoMouse", dir: "hi" },
  { key: "noMouse", dir: "hi" },
  { key: "hs", dir: "hi" },
  { key: "wallCold", dir: "hi" },
] as const;
export type SignKey = (typeof CHECK_SIGNS)[number]["key"];

/** Виды моментов проверки словами */
export const KIND: Record<string, string> = {
  track: "Слежение за стеной",
  preaim: "Прицел стоял на выходе",
  fast: "Быстрая реакция",
  snap: "Рывок прицела",
  snap0: "Рывок без мыши",
  wallkill: "Прострел без информации",
  smokekill: "Через дым без информации",
  bhop: "Прыжки подряд",
};
/** самые весомые моменты — первыми */
export const KIND_ORDER = ["snap0", "track", "wallkill", "fast", "smokekill", "preaim", "snap", "bhop"];

export function momentText(m: CheckMoment, name: (i: number | null) => string): string {
  const d = m.d ?? {};
  const v = name(m.v);
  switch (m.k) {
    case "track": return `Вёл прицелом игрока ${v} за стеной ${d.sec} с: тот сместился на ${d.sweep}°, прицел шёл за ним. Дистанция ${d.dist}. Команда его не видела и не слышала.`;
    case "preaim": return `${v} вышел — прицел уже стоял на нём (${d.ang}° от цели, дистанция ${d.dist}). Информации о нём не было.`;
    case "fast": return `Урон по ${v} через ${d.ms} мс после его появления. Информации о нём не было.`;
    case "snap": return `Прицел перенесён на ${d.deg}° за 60 мс и сразу попадание в ${v}${d.hs ? " в голову" : ""}. После выстрела прицел сдвинулся на ${d.after}°.`;
    case "snap0": return `Прицел перенесён на ${d.deg}° за 60 мс и попадание в ${v}${d.hs ? " в голову" : ""} — мышь в эти тики не двигалась.`;
    case "wallkill": return `Убил ${v} прострелом (${d.w})${d.hs ? " в голову" : ""}. Команда не видела его последние 4 с.`;
    case "smokekill": return `Убил ${v} сквозь дым (${d.w})${d.hs ? " в голову" : ""}. Команда не видела его последние 4 с.`;
    case "bhop": return "Три и больше прыжков подряд без задержки на земле.";
    default: return m.k;
  }
}

/** Признаки словами (вкладка «Проверка», пульт «Античит») */
export const SIGN_LABEL: Record<SignKey, string> = {
  aim5: "прицел на враге за стеной",
  tracksPerMap: "слежение за стеной",
  preaimShare: "прицел стоит на выходе",
  ttdCold: "реакция",
  fast: "реакция быстрее 160 мс",
  snapsNoMouse: "рывки без мыши",
  noMouse: "повороты без мыши",
  hs: "доля в голову",
  wallCold: "прострелы без информации",
};


/** Норма клуба: медиана и граница «1 из 20» по игрокам, сыгравшим от 3 проверенных карт */
export function clubNorm(totals: CheckTotals[]): Record<SignKey, { median: number; edge: number } | null> {
  const base = totals.filter((t) => t.maps >= 3);
  const out = {} as Record<SignKey, { median: number; edge: number } | null>;
  for (const s of CHECK_SIGNS) {
    const vals = base.map((t) => t[s.key]).filter((v): v is number => v != null).sort((a, b) => a - b);
    if (vals.length < 8) { out[s.key] = null; continue; }
    const at = (q: number) => vals[Math.min(vals.length - 1, Math.max(0, Math.round(q * (vals.length - 1))))];
    out[s.key] = { median: at(0.5), edge: s.dir === "hi" ? at(0.95) : at(0.05) };
  }
  return out;
}

/** Какие признаки игрока выходят за границу клуба */
export function flagsOf(t: CheckTotals, norm: ReturnType<typeof clubNorm>): SignKey[] {
  return CHECK_SIGNS.filter((s) => {
    const n = norm[s.key], v = t[s.key];
    if (!n || v == null || n.edge === n.median) return false;
    return s.dir === "hi" ? v > n.edge : v < n.edge;
  }).map((s) => s.key);
}
