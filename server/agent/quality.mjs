// Качество игры: ровность тиков, пинг и потери игроков — чтобы на «лагает» был ответ, сервер это или интернет игрока.
// Тики и пинг считает наш MatchZy (команда f16_quality, раз в минуту), потери — из status, раз в 15 секунд.
// Одна строка JSON в минуту в f16\quality\<номер матча>.jsonl. Пока карта не идёт — не спрашиваем ничего.
import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";

const LOSS_EVERY_MS = 15_000;
const WRITE_EVERY_MS = 60_000;
/** сборка MatchZy без f16_quality — спросим ещё раз через 10 минут */
const RETRY_MS = 10 * 60_000;
const KEEP_MS = 60 * 86_400_000;

/** Игроки из status: [{ name, ping, loss }]. Боты и подключающиеся не в счёт */
export function parseLoss(text) {
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = line.match(/^\s*\d+\s+[\d:]+\s+(\d+)\s+(\d+)\s+active\s+\d+\s+\S+\s+'(.*)'\s*$/);
    if (m) out.push({ name: m[3], ping: Number(m[1]), loss: Number(m[2]) });
  }
  return out;
}

export function parseQuality(text) {
  const line = String(text ?? "").split(/\r?\n/).find((l) => l.startsWith('{"f16":"quality"'));
  if (!line) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** ctx: { stateDir, rc(inst, command), log } */
export function createQuality({ stateDir, rc, log, now = Date.now }) {
  const dir = path.join(stateDir, "quality");
  const state = new Map(); // инстанс → { key, lossAt, writeAt, loss: Map(ник → [потери]) }
  let skipUntil = 0;
  let cleaned = false;

  function clean() {
    for (const f of readdirSync(dir)) {
      const file = path.join(dir, f);
      if (now() - statSync(file).mtimeMs > KEEP_MS) unlinkSync(file);
    }
  }

  async function tick(inst, a, get5) {
    if (!a || !get5 || get5.matchid !== a.matchid || get5.gamestate !== "live") return void state.delete(inst.name);
    if (now() < skipUntil) return;
    const key = `${a.matchid}:${get5.map_number ?? 0}`;
    let st = state.get(inst.name);
    if (!st || st.key !== key) {
      state.set(inst.name, (st = { key, lossAt: 0, writeAt: now(), loss: new Map() }));
      await rc(inst, "f16_quality"); // счёт с начала карты: разминка не нужна
    }
    if (now() - st.lossAt >= LOSS_EVERY_MS) {
      st.lossAt = now();
      const now4 = parseLoss(await rc(inst, "status"));
      for (const p of now4) st.loss.set(p.name, [...(st.loss.get(p.name) ?? []), p.loss]);
      // для команды игрока !net: свои потери сервер плагину не говорит
      if (now4.length) await rc(inst, `f16_loss ${Buffer.from(JSON.stringify(Object.fromEntries(now4.map((p) => [p.name, p.loss])))).toString("base64")}`);
    }
    if (now() - st.writeAt < WRITE_EVERY_MS) return;
    st.writeAt = now();
    const q = parseQuality(await rc(inst, "f16_quality"));
    if (!q) {
      skipUntil = now() + RETRY_MS;
      return;
    }
    const players = (q.players ?? []).map((p) => {
      const loss = st.loss.get(p.name) ?? [];
      return { id: p.id, name: p.name, ping: p.ping, loss: loss.length ? Math.round(loss.reduce((x, y) => x + y, 0) / loss.length) : null, loss_max: loss.length ? Math.max(...loss) : null };
    });
    st.loss.clear();
    const fresh = !cleaned;
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      path.join(dir, `${a.matchid}.jsonl`),
      JSON.stringify({ at: new Date(now()).toISOString(), server: inst.name, map: q.map, map_number: get5.map_number ?? 0, tps: q.tps, worst_ms: q.worst_ms, slow: q.slow, paused: q.paused, players }) + "\n",
    );
    if (fresh) {
      cleaned = true;
      clean();
    }
    if (q.tps && q.tps < 62) log(`качество ${inst.name}: ${q.tps} тиков из 64, самый долгий ${q.worst_ms} мс`);
  }

  return { tick };
}
