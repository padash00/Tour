// Зависший сервер: процесс cs2.exe жив, а на команды (RCON) не отвечает. Сам он не оживает и не падает,
// поэтому автоподъём по «процесс пропал» его не видит. 05.12.2026 так встали CS2-01 и CS2-02 посреди игры лобби.
// A2S в расчёт не берём: зависший сервер продолжал отдавать карту и число игроков.
//
// Правило: сервер уже отвечал и молчит дольше порога подряд — перезапуск (onHang). Ещё ни разу не ответил
// (только что запущен, или агент сам перезапустился рядом с уже зависшим сервером) — ждём дольше: шесть минут.
// Во время команды сайта, автоподъёма и обслуживания время не считаем: сервер занят по делу.

export const HANG_AFTER_MS = 150_000;
export const HANG_AFTER_START_MS = 360_000;

export function createHangGuard({ onHang, log = () => {}, now = Date.now, afterMs = HANG_AFTER_MS, afterStartMs = HANG_AFTER_START_MS }) {
  /** инстанс → { answered: уже отвечал после запуска, since: с какого момента молчит } */
  const state = new Map();

  function observe(name, { running, answered, skip = false }) {
    if (!running) return void state.delete(name);
    const st = state.get(name) ?? { answered: false, since: null };
    state.set(name, st);
    if (answered) {
      st.answered = true;
      st.since = null;
      return;
    }
    if (skip) return void (st.since = null);
    st.since ??= now();
    const silent = now() - st.since;
    if (silent < (st.answered ? afterMs : afterStartMs)) return;
    // после перезапуска счёт начинается заново — с первого ответа нового процесса
    state.delete(name);
    log(`${name}: процесс жив, но ${Math.round(silent / 1000)} с не отвечает на команды — перезапускаю`);
    Promise.resolve()
      .then(() => onHang(name))
      .catch((e) => log(`перезапуск зависшего ${name}: ${e?.message ?? e}`));
  }

  return { observe, forget: (name) => state.delete(name), silentSince: (name) => state.get(name)?.since ?? null };
}
