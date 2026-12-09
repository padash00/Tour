// Моменты карт — на сайт: для каждой разобранной записи (cache/index.json) один раз считаем клатчи и отправляем.
//   node moments-upload.mjs            — проход раз в 2 минуты
//   node moments-upload.mjs --once     — один проход
// Папка разборов — та же, что у watch.mjs; можно указать F16_ANALYZER_CACHE.
import os from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { analyze } from "./analyze.mjs";
import { duels, forks, moments } from "./moments.mjs";

// серверам CS2 не мешаем
os.setPriority(0, os.constants.priority.PRIORITY_LOW);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE = process.env.F16_ANALYZER_CACHE ?? path.join(HERE, "cache");
const DEMOS = process.env.F16_DEMOS_DIR ?? "D:/cs2server/game/csgo/MatchZy";
const cfg = JSON.parse(readFileSync(process.env.F16_AGENT_CONFIG ?? "D:/cs2server/f16/agent.json", "utf8").replace(/^\uFEFF/, ""));
const site = (process.env.F16_SITE ?? cfg.siteUrl).replace(/\/$/, "");
// v3 — ход тик в тик с выстрелами и оружием: прежние карты пересчитываются
const DONE = path.join(HERE, "cache", "moments-done-v3.json");
const log = (s) => console.log(`[${new Date().toLocaleTimeString("ru-RU")}] ${s}`);

async function pass() {
  const index = JSON.parse(readFileSync(path.join(CACHE, "index.json"), "utf8"));
  const done = new Set(existsSync(DONE) ? JSON.parse(readFileSync(DONE, "utf8")) : []);
  // свежие игры первыми
  for (const [id, x] of Object.entries(index).sort((a, b) => String(b[1].source).localeCompare(String(a[1].source)))) {
    if (x.kind !== "match" || done.has(id)) continue;
    const file = path.join(DEMOS, path.basename(String(x.source)));
    if (!existsSync(file)) continue;
    try {
      const a = analyze(file);
      const list = [...moments(file, a), ...duels(file, a), ...forks(file, a)];
      const r = await fetch(`${site}/api/agent/analysis/moments?id=${id}`, { method: "PUT", headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/gzip" }, body: zlib.gzipSync(JSON.stringify(list), { level: 9 }) });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 120)}`);
      done.add(id);
      mkdirSync(path.dirname(DONE), { recursive: true });
      writeFileSync(DONE, JSON.stringify([...done]));
      log(`✓ ${path.basename(file)}: клатчей ${list.filter((m) => !m.kind).length}, развилок ${list.filter((m) => m.kind === "fork").length}, дуэлей ${list.filter((m) => m.kind === "duel").length}`);
    } catch (e) {
      log(`✗ ${path.basename(file)}: ${e.message}`);
    }
  }
}

await pass();
if (!process.argv.includes("--once")) setInterval(() => void pass().catch((e) => log(`✗ ${e.message}`)), 120_000);
