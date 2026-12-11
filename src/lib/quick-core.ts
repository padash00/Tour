/*
 * «Быстрая игра» без базы: F16 Points (FP), калибровка, тиры, рамка поиска, сбор десятки, деление на команды, пересчёт после матча.
 * Решения владельца (2026-12-11):
 *  — старт FP от FACEIT ELO, первые 10 игр калибровка: считаются и победа, и личная игра; FP скрыты до конца калибровки;
 *  — после калибровки только победа/поражение, всей команде поровну, победа над сильными даёт больше; разгром не учитывается;
 *  — ушёл из матча: при поражении −FP вдвое, при победе команды ему ничего, остальным как обычно;
 *  — рамка поиска ±150 → через 2 минуты ±300 → через 5 минут любой; пинг не учитываем;
 *  — новичок (ни одной игры на сайте) не попадает в одну игру с тиром S;
 *  — команды делит алгоритм: самый близкий средний FP, двое сильнейших — в разных командах, недавние напарники по возможности врозь.
 */

export const CALIBRATION_GAMES = 10;
export const FP_DEFAULT = 1000;
export const FP_MIN = 100;
export const FP_START_MIN = 600;
export const FP_START_MAX = 2000;
/** множитель изменения: в калибровке крупнее, чтобы быстро найти уровень */
export const K_CALIBRATION = 60;
export const K_NORMAL = 32;
/** личная игра в калибровке: (рейтинг − 1.00) × 40, не больше ±15 */
export const PERF_WEIGHT = 40;
export const PERF_CAP = 15;
export const ACCEPT_SECONDS = 20;
export const DECLINE_BAN_MINUTES = 5;
export const LEAVE_BAN_MINUTES = 30;

export type Tier = "S" | "A" | "B" | "C";
export const TIERS: { tier: Tier; from: number }[] = [
  { tier: "S", from: 1700 },
  { tier: "A", from: 1350 },
  { tier: "B", from: 1000 },
  { tier: "C", from: 0 },
];
export function tierOf(fp: number): Tier {
  return TIERS.find((t) => fp >= t.from)!.tier;
}

/** Стартовые FP от FACEIT ELO: 1000 ELO ≈ 950 FP, 2000 ≈ 1500, 3000 ≈ 2000; без FACEIT — середина */
export function startFp(faceitElo: number | null | undefined): number {
  if (!faceitElo || !Number.isFinite(faceitElo) || faceitElo <= 0) return FP_DEFAULT;
  return clamp(Math.round(400 + faceitElo * 0.55), FP_START_MIN, FP_START_MAX);
}

/** Рамка поиска по времени ожидания */
export function searchWindow(waitedSec: number): number {
  if (waitedSec < 120) return 150;
  if (waitedSec < 300) return 300;
  return Number.POSITIVE_INFINITY;
}

/** Ожидаемый исход для команды A против B (формула Эло по средним) */
export function expected(avgA: number, avgB: number) {
  return 1 / (1 + 10 ** ((avgB - avgA) / 400));
}

export type ResultInput = {
  id: string;
  fp: number;
  games: number; // сыграно игр быстрой игры до этого матча
  team: 1 | 2;
  /** рейтинг за матч (как в статистике сайта); нет — личная игра не учитывается */
  rating?: number | null;
  left?: boolean;
};

export type ResultOutput = { id: string; delta: number; fp: number; games: number; calibrated: boolean; reason: "win" | "loss" | "leave" };

/**
 * Пересчёт после матча. winner — команда-победитель. Средние считаются по FP до матча.
 * Победа над более сильными даёт больше (Эло), всем в команде одинаково; в калибровке — плюс личная игра.
 */
export function settle(players: ResultInput[], winner: 1 | 2): ResultOutput[] {
  const avg = (t: 1 | 2) => mean(players.filter((p) => p.team === t).map((p) => p.fp));
  const a1 = avg(1);
  const a2 = avg(2);
  return players.map((p) => {
    const mine = p.team === 1 ? a1 : a2;
    const theirs = p.team === 1 ? a2 : a1;
    const won = p.team === winner;
    const calibrating = p.games < CALIBRATION_GAMES;
    const k = calibrating ? K_CALIBRATION : K_NORMAL;
    let base = Math.round(k * ((won ? 1 : 0) - expected(mine, theirs)));
    if (won && base < 1) base = 1;
    if (!won && base > -1) base = -1;
    let delta = base;
    if (calibrating && p.rating != null && Number.isFinite(p.rating) && !p.left) delta += clamp(Math.round((p.rating - 1) * PERF_WEIGHT), -PERF_CAP, PERF_CAP);
    let reason: ResultOutput["reason"] = won ? "win" : "loss";
    if (p.left) {
      reason = "leave";
      delta = won ? 0 : base * 2;
    }
    const fp = Math.max(FP_MIN, p.fp + delta);
    const games = p.games + 1;
    return { id: p.id, delta: fp - p.fp, fp, games, calibrated: games >= CALIBRATION_GAMES, reason };
  });
}

/** Мягкий сброс сезона: на 30% ближе к середине (1350) */
export function softReset(fp: number) {
  return Math.round(1350 + (fp - 1350) * 0.7);
}

// ───────────────────────── сбор десятки

export type QueueEntry = { id: string; fp: number; since: number; /** ни одной игры на сайте */ newbie: boolean };

/** Подходят ли двое друг другу: разница FP в рамке того, кто ждёт дольше */
function fits(a: QueueEntry, b: QueueEntry, now: number) {
  const win = Math.max(searchWindow((now - a.since) / 1000), searchWindow((now - b.since) / 1000));
  return Math.abs(a.fp - b.fp) <= win;
}

/**
 * Десятка из очереди: начинаем с того, кто ждёт дольше всех, добираем ближайших по FP, кто влезает в рамку со всеми.
 * Новичок и тир S в одну игру не попадают. Нет десятки — null.
 */
export function pickTen(queue: QueueEntry[], now: number): QueueEntry[] | null {
  if (queue.length < 10) return null;
  const order = [...queue].sort((a, b) => a.since - b.since || a.id.localeCompare(b.id));
  for (const anchor of order) {
    for (const allowS of [true, false]) {
      if (!allowS && tierOf(anchor.fp) === "S") continue;
      if (allowS && anchor.newbie) continue;
      const group = [anchor];
      const rest = order
        .filter((c) => c !== anchor)
        .filter((c) => (allowS ? !c.newbie : tierOf(c.fp) !== "S"))
        .sort((a, b) => Math.abs(a.fp - anchor.fp) - Math.abs(b.fp - anchor.fp) || a.since - b.since);
      for (const c of rest) {
        if (group.length === 10) break;
        if (group.every((g) => fits(g, c, now))) group.push(c);
      }
      if (group.length === 10) return group;
    }
  }
  return null;
}

// ───────────────────────── деление на команды

export type SplitPlayer = { id: string; fp: number };
export type Split = { team1: SplitPlayer[]; team2: SplitPlayer[]; avg1: number; avg2: number; cost: number };

/** штраф за пару, игравшую вместе недавно */
export const REPEAT_PENALTY = 12;

/**
 * Лучшее деление десятки на пятёрки (двое сильнейших врозь — остаётся 70 вариантов из 126).
 * Цена: разница средних FP + десятая часть разницы следующих по силе + штраф за повтор недавних напарников.
 * Двое сильнейших всегда в разных командах. Команда 1 — та, где сильнейший.
 */
export function splitTeams(players: SplitPlayer[], recentPairs: Set<string> = new Set()): Split {
  if (players.length !== 10) throw new Error("нужно 10 игроков");
  const sorted = [...players].sort((a, b) => b.fp - a.fp || a.id.localeCompare(b.id));
  const [top, second] = sorted;
  const others = sorted.slice(2);
  let best: Split | null = null;
  // в команде сильнейшего ещё четверо из восьми остальных: C(8,4) = 70 вариантов (второй сильнейший — всегда напротив)
  const pick = (from: number, chosen: number[]) => {
    if (chosen.length === 4) {
      const t1 = [top, ...chosen.map((i) => others[i])];
      const t2 = [second, ...others.filter((_, i) => !chosen.includes(i))];
      const avg1 = mean(t1.map((p) => p.fp));
      const avg2 = mean(t2.map((p) => p.fp));
      const strong1 = Math.max(...t1.slice(1).map((p) => p.fp));
      const strong2 = Math.max(...t2.slice(1).map((p) => p.fp));
      let cost = Math.abs(avg1 - avg2) + 0.1 * Math.abs(strong1 - strong2);
      for (const t of [t1, t2]) for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) if (recentPairs.has(pairKey(t[i].id, t[j].id))) cost += REPEAT_PENALTY;
      if (!best || cost < best.cost - 1e-9) best = { team1: t1, team2: t2, avg1, avg2, cost };
      return;
    }
    for (let i = from; i < others.length; i++) pick(i + 1, [...chosen, i]);
  };
  pick(0, []);
  return best!;
}

export function pairKey(a: string, b: string) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// ───────────────────────── бан карт BO1

/** Порядок банов BO1 из 7 карт: команды по очереди, первой банит команда со средним FP ниже; последняя — игра */
export function banOrder(maps: number, firstTeam: 1 | 2): (1 | 2)[] {
  const second: 1 | 2 = firstTeam === 1 ? 2 : 1;
  return Array.from({ length: Math.max(0, maps - 1) }, (_, i) => (i % 2 === 0 ? firstTeam : second));
}

// ───────────────────────── мелочи

function mean(xs: number[]) {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
}
function clamp(x: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, x));
}
