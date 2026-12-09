import { EventEmitter } from "node:events";

/*
 * «Разбудить агента»: сайт положил команду в очередь — ожидающий запрос агента (/api/agent/wait) отвечает сразу,
 * а не через 2,5–5 с до следующего обмена. Без базы и без опроса: счётчик и событие в памяти процесса сайта.
 * Сайт работает одной копией (A/B переключаются целиком); во время переключения агент заберёт команду обычным обменом.
 */
type Wake = { n: number; ee: EventEmitter };
const holder = globalThis as { __f16AgentWake?: Wake };
const wake = (holder.__f16AgentWake ??= { n: 0, ee: new EventEmitter().setMaxListeners(20) });

export function wakeAgent() {
  wake.n++;
  wake.ee.emit("wake");
}

export const wakeCount = () => wake.n;

/** Ждать, пока счётчик не уйдёт от after, но не дольше ms; запрос оборвался — выходим сразу */
export function waitWake(after: number, ms: number, signal?: AbortSignal): Promise<void> {
  if (wake.n !== after || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wake.ee.off("wake", done);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    wake.ee.on("wake", done);
    signal?.addEventListener("abort", done);
  });
}
