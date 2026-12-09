// «Переиграй свой момент» (сайт /moments): поднимает запасной сервер, кладёт на него момент из записи и гасит сервер, когда игрок ушёл.
// Пока момент идёт, сервер помечен занятым — сайт не отдаст его под матч.
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Столько без людей — сервер гасим (сразу после запуска ждём дольше: игрок ещё заходит) */
const EMPTY_MS = 3 * 60_000;
const FIRST_MS = 8 * 60_000;

export function humansIn(status) {
  const m = String(status ?? "").match(/players\s*:\s*(\d+) humans/);
  return m ? Number(m[1]) : null;
}

export function parseMoment(text) {
  const line = String(text ?? "").split(/\r?\n/).find((l) => l.startsWith('{"f16":"moment"'));
  try {
    return line ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}

/** ctx: { serverDir, fetchMoment(payload), rc, start(name), stop(name), isRunning(inst), mark(name, on), log } */
export function createMoments({ serverDir, fetchMoment, rc, start, stop, isRunning, mark, log, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const dir = path.join(serverDir, "game", "csgo", "f16_moments");
  const live = new Map(); // инстанс → { since, seen, emptyAt }

  async function waitAnswer(inst, ms) {
    const until = now() + ms;
    while (now() < until) {
      const out = await rc(inst, "f16_parts").catch(() => null);
      // консоль отвечает раньше, чем загрузился MatchZy: ждём именно его
      if (/F16 MatchZy/.test(out ?? "")) return true;
      await sleep(2000);
    }
    return false;
  }

  async function run(inst, payload) {
    const moment = await fetchMoment(payload);
    if (!moment?.map || !(moment.foes?.length || moment.duels?.length || moment.players?.length || moment.nades?.length)) return { ok: false, result: "момент не найден" };
    mark(inst.name, true);
    live.set(inst.name, { since: now(), seen: false, emptyAt: null });
    try {
      if (!isRunning(inst)) await start(inst.name);
      if (!(await waitAnswer(inst, 80_000))) throw new Error("сервер не ответил или на нём нет MatchZy F16");
      mkdirSync(dir, { recursive: true });
      for (const f of readdirSync(dir)) if (now() - statSync(path.join(dir, f)).mtimeMs > 86_400_000) unlinkSync(path.join(dir, f));
      const file = `${String(payload.train ? `train_${payload.train}` : (payload.warmup ?? payload.analysis)).replace(/[^\w-]/g, "")}_${payload.fork === true ? "fork" : ""}${Number(payload.round) || 0}_${String(payload.steam_id).replace(/\D/g, "")}.json`;
      writeFileSync(path.join(dir, file), JSON.stringify(moment));
      await rc(inst, `sv_password "${String(payload.password).replace(/\D/g, "")}"`);
      const out = String(await rc(inst, `f16_moment ${file}`));
      if (!/^moment /m.test(out)) throw new Error(out.trim().slice(0, 160) || "момент не запустился");
      return { ok: true, result: out.match(/^moment .*/m)[0] };
    } catch (e) {
      await finish(inst, "ошибка запуска");
      return { ok: false, result: String(e?.message ?? e) };
    }
  }

  async function finish(inst, why) {
    live.delete(inst.name);
    await stop(inst.name).catch(() => {});
    mark(inst.name, false);
    log(`момент ${inst.name}: ${why}, сервер выключен`);
  }

  /** Раз в 15 секунд: игрок ушёл — сервер не держим */
  async function watch(inst) {
    if (!isRunning(inst)) {
      if (live.delete(inst.name)) mark(inst.name, false);
      return;
    }
    if (!live.has(inst.name)) {
      // агент перезапустился, а момент идёт — берём его под присмотр
      const m = parseMoment(await rc(inst, "f16_moment").catch(() => null));
      if (!m || m.phase === "Off") return;
      mark(inst.name, true);
      live.set(inst.name, { since: now(), seen: true, emptyAt: null });
    }
    const st = live.get(inst.name);
    const humans = humansIn(await rc(inst, "status").catch(() => null));
    if (humans === null) return;
    if (humans > 0) {
      st.seen = true;
      st.emptyAt = null;
      return;
    }
    st.emptyAt ??= now();
    if (st.seen ? now() - st.emptyAt > EMPTY_MS : now() - st.since > FIRST_MS) await finish(inst, st.seen ? "игрок вышел" : "игрок не зашёл");
  }

  return { run, watch, active: (name) => live.has(name) };
}
