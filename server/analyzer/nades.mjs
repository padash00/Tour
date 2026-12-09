// Тренажёр раскидок: из библиотеки топов (cache/knowledge-<карта>.json) — точные броски для сервера.
//   node nades.mjs [карта …] [--upload]
// Для каждой частой раскидки берём пример из про-демки и достаём то, чего нет в библиотеке: высоту, угол взгляда
// в тик броска, присел/в прыжке/на бегу и точку, где граната сработала. Демки — из архивов в D:/demos (как у upload.mjs).
// Выход: cache/nades-<карта>.json — { kind: "nades", map, lineups: [...] }; --upload — на сайт.
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { createExtractorFromFile } from "node-unrar-js";

const P = createRequire(import.meta.url)("@laihoe/demoparser2");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE = process.env.F16_ANALYZER_CACHE ?? path.join(HERE, "cache");
const DEMOS = process.env.F16_PRO_DEMOS ?? "D:/demos";
const TR = 64;
/** Сколько раскидок каждого вида на сторону берём (самые частые у топов) */
const TAKE = { smoke: 12, flash: 6, molotov: 6, he: 3 };
const MIN_COUNT = 5;
const WEAPON = { smoke: /smokegrenade/, flash: /flashbang/, molotov: /molotov|incgrenade/, he: /hegrenade/ };
const BLOW = { smoke: ["smokegrenade_detonate"], flash: ["flashbang_detonate"], molotov: ["inferno_startburn"], he: ["hegrenade_detonate"] };

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

/** Все архивы и демки под D:/demos: имя файла → путь */
function demoFiles() {
  const out = new Map();
  const walk = (dir) => {
    for (const f of readdirSync(dir)) {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(rar|dem)$/i.test(f)) out.set(f.toLowerCase(), p);
    }
  };
  if (existsSync(DEMOS)) walk(DEMOS);
  return out;
}

const tmp = mkdtempSync(path.join(os.tmpdir(), "f16-nades-"));
const extracted = new Map();
/** Путь к .dem по source из cache/index.json («архив.rar/демка.dem» или «демка.dem») */
async function demoPath(source, files) {
  if (extracted.has(source)) return extracted.get(source);
  const [archive, inner] = source.includes(".rar/") ? source.split(/(?<=\.rar)\//) : [null, source];
  let result = null;
  if (archive) {
    const rar = files.get(path.basename(archive).toLowerCase());
    if (rar) {
      const dir = mkdtempSync(path.join(tmp, "rar-"));
      const ex = await createExtractorFromFile({ filepath: rar, targetPath: dir });
      [...ex.extract({ files: (h) => h.name.replace(/\\/g, "/").endsWith(inner) || path.basename(h.name) === path.basename(inner) }).files];
      const found = readdirSync(dir, { recursive: true }).map(String).find((f) => f.toLowerCase().endsWith(path.basename(inner).toLowerCase()));
      result = found ? path.join(dir, found) : null;
    }
  } else result = files.get(path.basename(inner).toLowerCase()) ?? null;
  extracted.set(source, result);
  return result;
}

/** Точный бросок из демки: поза в тик броска и место срабатывания. null — не нашли */
function throwOf(file, ex, type) {
  const fires = P.parseEvent(file, "weapon_fire", [], []).filter((e) => e.user_name === ex.who && WEAPON[type].test(String(e.weapon)) && e.tick <= ex.t0 && e.tick >= ex.t0 - 2 * TR);
  const fire = fires.sort((a, b) => b.tick - a.tick)[0];
  if (!fire) return null;
  const T = fire.tick;
  // поза в тик броска и разбег за 1,5 с до него (каждые 4 тика)
  const ticks = [T - 8, T - 1];
  for (let t = T - 96; t < T - 1; t += 4) ticks.push(t);
  const rows = P.parseTicks(file, ["X", "Y", "Z", "pitch", "yaw", "ducking", "is_airborne", "JUMP"], [...new Set(ticks)].sort((a, b) => a - b)).filter((r) => r.steamid === fire.user_steamid);
  const at = rows.find((r) => r.tick === T - 1), before = rows.find((r) => r.tick === T - 8);
  if (!at) return null;
  const speed = before ? Math.hypot(at.X - before.X, at.Y - before.Y) / (7 / TR) : 0;
  // бросок на бегу: откуда начал разбег — идём назад от броска, пока игрок двигался
  let start = null;
  if (speed > 100) {
    const back = rows.filter((r) => r.tick < T - 1).sort((a, b) => b.tick - a.tick);
    let prev = at;
    for (const r of back) {
      const v = Math.hypot(prev.X - r.X, prev.Y - r.Y) / ((prev.tick - r.tick) / TR);
      if (v < 40) break;
      start = r;
      prev = r;
    }
  }
  const blows = BLOW[type].flatMap((e) => P.parseEvent(file, e, [], [])).filter((e) => e.user_steamid === fire.user_steamid && e.tick > T && e.tick < T + 12 * TR).sort((a, b) => a.tick - b.tick);
  const blow = blows[0];
  if (!blow) return null;
  return {
    pos: [r1(at.X), r1(at.Y), r1(at.Z)],
    pitch: r2(at.pitch),
    yaw: r2(at.yaw),
    duck: !!at.ducking,
    jump: !!at.is_airborne || !!at.JUMP,
    run: speed > 100,
    // откуда разбегаться и сколько бежать до броска
    start: start ? [r1(start.X), r1(start.Y), r1(start.Z)] : null,
    runup: start ? r1((T - start.tick) / TR) : null,
    land: [r1(blow.x), r1(blow.y), r1(blow.z)],
    flight: r1((blow.tick - T) / TR),
  };
}

async function buildMap(map, index, files) {
  const kf = path.join(CACHE, `knowledge-${map}.json`);
  if (!existsSync(kf)) return null;
  const k = JSON.parse(readFileSync(kf, "utf8"));
  const picks = [];
  for (const side of ["T", "CT"]) for (const [type, n] of Object.entries(TAKE)) picks.push(...k.lineups.filter((l) => l.side === side && l.type === type && l.count >= MIN_COUNT).slice(0, n));
  const out = [];
  for (const l of picks) {
    let got = null, by = null;
    for (const ex of l.examples.slice(0, 4)) {
      const source = index[ex.analysis]?.source;
      if (!source) continue;
      const file = await demoPath(source, files);
      if (!file) continue;
      try {
        got = throwOf(file, ex, l.type);
      } catch {
        got = null;
      }
      if (got) { by = ex; break; }
    }
    if (!got) continue;
    out.push({ id: l.id, side: l.side, type: l.type, from: l.from, to: l.to, count: l.count, rate: l.rate, pros: l.pros.slice(0, 3).map((p) => p.name), who: by.who, team: by.team ?? null, ...got });
  }
  return { kind: "nades", v: 1, map, at: new Date().toISOString(), lineups: out };
}

const args = process.argv.slice(2);
const upload = args.includes("--upload");
const index = JSON.parse(readFileSync(path.join(CACHE, "index.json"), "utf8"));
const maps = args.filter((a) => !a.startsWith("--"));
const all = maps.length ? maps : readdirSync(CACHE).map((f) => /^knowledge-(.+)\.json$/.exec(f)?.[1]).filter(Boolean);
const files = demoFiles();
const cfg = upload ? JSON.parse(readFileSync(process.env.F16_AGENT_CONFIG ?? "D:/cs2server/f16/agent.json", "utf8").replace(/^\uFEFF/, "")) : null;
try {
  for (const map of all) {
    const pack = await buildMap(map, index, files);
    if (!pack) { console.log(`${map}: нет библиотеки`); continue; }
    writeFileSync(path.join(CACHE, `nades-${map}.json`), JSON.stringify(pack));
    const kinds = Object.entries(pack.lineups.reduce((m, l) => ((m[l.type] = (m[l.type] ?? 0) + 1), m), {})).map(([t, n]) => `${t} ${n}`).join(", ");
    console.log(`${map}: раскидок ${pack.lineups.length} (${kinds})`);
    if (upload) {
      const r = await fetch(`${cfg.siteUrl.replace(/\/$/, "")}/api/agent/analysis/nades?map=${map}`, { method: "PUT", headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/gzip" }, body: zlib.gzipSync(JSON.stringify(pack)) });
      console.log(`  на сайт: HTTP ${r.status}`);
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
