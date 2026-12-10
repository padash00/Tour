/*
 * F16 Guard: мышь против прицела. 2D-поток матча (F16/LiveRadar.cs) 8 раз в секунду присылает взгляд каждого игрока;
 * Guard на его ПК каждые 10 с присылает, сколько прошла мышь (Raw Input) и сколько движения вставили программы.
 * Прицел в CS2 поворачивается только мышью: большой поворот за отметку, когда мышь стояла, — углы пишет программа (аимбот).
 * Движение, вставленное программой (SendInput), во время игры — тоже аимбот «с человеческим вводом» или макрос.
 *
 * Не считаем: мёртвого игрока, заморозку и первый кадр раунда (сервер сам ставит взгляд на спавне), скачки больше 150°
 * за кадр (телепорт). Решение — после нескольких таких отметок за матч, одна — случайность.
 * Хранится в памяти процесса сайта, как и сам поток.
 */

type Track = { yaw: number | null; tick: number; buckets: Map<number, number>; recent?: number[] };

type AimState = { tracks: Map<string, Track>; strikes: Map<string, { n: number; inj: number; at: number }>; mouseAt?: Map<string, number> };
const holder = globalThis as { __f16Aim?: AimState };
const state: AimState = (holder.__f16Aim ??= { tracks: new Map(), strikes: new Map() });
/** когда Guard игрока последний раз видел движение мыши: не видел вовсе — измерить нельзя (CS2 от администратора, клубная оболочка) */
const mouseAt: Map<string, number> = (state.mouseAt ??= new Map());

/** поворот, который точно не сделать «случайно» без мыши за отметку, ° */
export const NO_MOUSE_DEG = 120;
/** столько таких отметок за 30 минут — находка */
export const STRIKES = 3;
/** вставленное программой движение мыши за отметку, после которого это находка (точек) */
export const INJECT_COUNTS = 400;

const sec = (ms: number) => Math.floor(ms / 1000);

/** Кадр игрока из 2D-потока: взгляд (yaw, °), жив ли, тик сервера. now — время приёма на сайте */
export function aimFrame(steam: string, tick: number, yaw: number, alive: boolean, now = Date.now()) {
  let t = state.tracks.get(steam);
  if (!t) state.tracks.set(steam, (t = { yaw: null, tick, buckets: new Map() }));
  // мёртв, перерыв в кадрах (новый раунд, пауза) — следующий кадр начинает отсчёт заново
  if (!alive || tick < t.tick || tick - t.tick > 64) {
    t.yaw = alive ? yaw : null;
    t.tick = tick;
    return;
  }
  if (t.yaw != null) {
    let d = Math.abs(yaw - t.yaw) % 360;
    if (d > 180) d = 360 - d;
    if (d <= 150) {
      const s = sec(now);
      t.buckets.set(s, (t.buckets.get(s) ?? 0) + d);
    }
    // повороты за последние кадры (8 в секунду) — для «рывка» перед убийством
    t.recent = [...(t.recent ?? []).slice(-2), d];
  }
  t.yaw = yaw;
  t.tick = tick;
  // старше 2 минут — не нужно
  if (t.buckets.size > 150) for (const k of t.buckets.keys()) if (k < sec(now) - 120) t.buckets.delete(k);
}

/** Поворот прицела за последние ~0,4 с (три кадра потока), ° — большой перед убийством = рывок на цель */
export function recentTurn(steam: string): number {
  return (state.tracks.get(steam)?.recent ?? []).reduce((a, d) => a + d, 0);
}

/** Поворот прицела игрока за отрезок времени, ° (null — потока по нему не было) */
export function aimTurned(steam: string, from: number, to: number): number | null {
  const t = state.tracks.get(steam);
  if (!t) return null;
  let sum = 0, any = false;
  for (const [s, d] of t.buckets) if (s >= sec(from) && s < sec(to)) { sum += d; any = true; }
  return any ? Math.round(sum) : null;
}

/**
 * Отметка Guard с мышью: сравнить с поворотами за то же время. Возвращает находки, когда набралось достаточно отметок.
 * mc — мышь от устройств, mi — вставлено программами, from/to — время прошлой и этой отметки на сайте.
 */
export function aimCheck(steam: string, mc: number, mi: number, from: number, to: number): string[] {
  const out: string[] = [];
  if (mc > 0) mouseAt.set(steam, to);
  // Guard не видел мыши ни разу за последние полчаса, хотя игрок играет — Windows не отдаёт ему ввод (игра запущена
  // от администратора, оболочка клуба). Это «не могу измерить», а не находка
  const measurable = to - (mouseAt.get(steam) ?? 0) < 30 * 60_000;
  const turned = measurable ? aimTurned(steam, from, to) : null;
  const key = steam;
  const s = state.strikes.get(key) ?? { n: 0, inj: 0, at: to };
  if (to - s.at > 30 * 60_000) { s.n = 0; s.inj = 0; }
  if (turned != null && turned >= NO_MOUSE_DEG && mc === 0) {
    s.n++;
    s.at = to;
  }
  if (turned != null && turned > 0 && mi >= INJECT_COUNTS) {
    s.inj++;
    s.at = to;
  }
  state.strikes.set(key, s);
  // без числа в тексте: одна и та же находка пишется в журнал один раз
  if (s.n >= STRIKES) out.push("aim:прицел поворачивался без мыши");
  if (s.inj >= 2) out.push("inject:мышь двигает программа");
  return out;
}

/** Игрок сейчас в живом матче на нашем сервере: его кадры шли в 2D-потоке за последнюю минуту */
export function inLiveMatch(steam: string, now = Date.now()): boolean {
  const t = state.tracks.get(steam);
  if (!t) return false;
  let last = 0;
  for (const k of t.buckets.keys()) if (k > last) last = k;
  return last >= sec(now) - 60;
}

/** Для тестов: забыть всё */
export function aimReset() {
  state.tracks.clear();
  state.strikes.clear();
  mouseAt.clear();
}
