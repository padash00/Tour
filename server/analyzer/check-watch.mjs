// Автоматика проверки игроков: каждую новую демку сервера клуба проверяет (check.mjs) и отправляет результат на сайт
// (вкладка «Проверка» в «Миксе», видна только админам и тем, кому админ открыл доступ).
//   node check-watch.mjs           — проход раз в 5 минут
//   node check-watch.mjs --once    — один проход и выход
// Работает отдельно от агента, только читает готовые файлы. Запускать с низким приоритетом на ядре без серверов.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "cache", "checks");
const STATE = path.join(OUT, "sent.json");
const DEMOS = process.env.F16_DEMOS_DIR ?? "D:/cs2server/game/csgo/MatchZy";
const FILE_RE = /^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})_(\d+)_map(\d+)_(.+)\.dem$/;
const SETTLED_MS = 120_000;
const MIN_BYTES = 20_000_000; // обрывки по паре раундов не проверяем
const EVERY_MS = 300_000;
const log = (s) => console.log(`[${new Date().toLocaleTimeString("ru-RU")}] ${s}`);

function agent() {
  const cfg = JSON.parse(readFileSync(process.env.F16_AGENT_JSON ?? "D:/cs2server/f16/agent.json", "utf8").replace(/^\uFEFF/, ""));
  return { site: (cfg.siteUrl ?? "https://tournament.f16-arena.kz").replace(/\/$/, ""), token: cfg.token };
}

async function send(file, gz) {
  const [, day, hh, mm, ss, matchzy, mapIdx] = FILE_RE.exec(file);
  const q = new URLSearchParams({ file, matchzy, map: String(Number(mapIdx) + 1), at: `${day}T${hh}:${mm}:${ss}` });
  const { site, token } = agent();
  const r = await fetch(`${site}/api/agent/check?${q}`, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/gzip" }, body: gz });
  if (!r.ok) throw new Error(`сайт: HTTP ${r.status}`);
}

async function pass() {
  if (!existsSync(DEMOS)) return;
  mkdirSync(OUT, { recursive: true });
  const sent = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
  // новые сверху: свежие игры проверяются первыми
  const files = readdirSync(DEMOS).filter((f) => FILE_RE.test(f)).sort().reverse();
  for (const f of files) {
    const st = statSync(path.join(DEMOS, f));
    if (st.size < MIN_BYTES || Date.now() - st.mtimeMs < SETTLED_MS) continue;
    const out = path.join(OUT, `${f}.json`);
    try {
      if (!existsSync(out)) {
        const t0 = Date.now();
        execFileSync(process.execPath, ["--max-old-space-size=4096", "check.mjs", path.join(DEMOS, f), out], { cwd: HERE, stdio: ["ignore", "ignore", "pipe"], timeout: 20 * 60_000 });
        log(`✓ проверено: ${f} (${Math.round((Date.now() - t0) / 1000)} с)`);
      }
      if (!sent[f]) {
        await send(f, zlib.gzipSync(readFileSync(out), { level: 9 }));
        sent[f] = new Date().toISOString();
        writeFileSync(STATE, JSON.stringify(sent, null, 1));
        log(`  → на сайт: ${f}`);
      }
    } catch (e) {
      log(`✗ ${f}: ${String(e.stderr ?? e.message).split("\n").find(Boolean)}`);
    }
  }
}

await pass();
if (!process.argv.includes("--once")) {
  log(`слежу за ${DEMOS}, проход раз в ${EVERY_MS / 60000} мин`);
  setInterval(() => pass().catch((e) => log(`✗ ${e.message}`)), EVERY_MS);
}
