/*
 * 2D-стрим матча с задержкой на раунд. Сервер (F16/LiveRadar.cs в нашем MatchZy) шлёт поток: кадры игроков 8 раз в секунду,
 * раунды, убийства, урон, выстрелы, гранаты, бомбу; агент пересылает пачками на /api/agent/live.
 * Здесь из потока собирается разбор того же вида, что у 2D-повтора (components/analysis/replay.tsx). Зрителям отдаются
 * только доигранные раунды: смотреть идущий раунд и подсказывать своим нельзя.
 * Хранится в памяти процесса сайта (одна копия; после перезапуска сайта — с текущего раунда).
 */

import { aimFrame, recentTurn } from "./guard-aim";
import { momentShot } from "./guard";

type P = (number | string | null)[];
type Round = {
  n: number; start: number; freezeEnd: number; end: number; winner: "T" | "CT" | null; reason: string | null; aSide: "T" | "CT" | null;
  bomb: Record<string, unknown> | null; frames: [number, P[]][]; kills: unknown[]; nades: unknown[]; shots: [number, number][]; hurts: unknown[]; econ: unknown[];
};
export type LiveAnalysis = {
  v: number; map: string; tickrate: number; every: number; teams: { A: string; B: string }; score: { A: number; B: number };
  players: { name: string; steamid: string | null; team: "A" | "B" | null }[]; rounds: Round[];
};
type Stream = { key: string; inst: string; at: number; version: number; data: LiveAnalysis; current: Round | null };

const holder = globalThis as { __f16Live?: Map<string, Stream> };
const streams: Map<string, Stream> = (holder.__f16Live ??= new Map());
/** Поток без сообщений дольше этого — матч закончился, из списка «идёт» убираем; данные держим ещё час */
const LIVE_MS = 3 * 60_000;
const KEEP_MS = 60 * 60_000;

const blankRound = (n: number, start: number, aSide: "T" | "CT" | null): Round => ({ n, start, freezeEnd: start, end: start, winner: null, reason: null, aSide, bomb: null, frames: [], kills: [], nades: [], shots: [], hurts: [], econ: [] });

type Msg = { t: string; [k: string]: unknown };

/** Принять пачку сообщений одного матча */
export function pushLive(key: string, inst: string, msgs: Msg[]) {
  if (!/^[\w-]{1,40}$/.test(key)) return;
  let s = streams.get(key);
  if (!s) {
    s = { key, inst, at: Date.now(), version: 0, current: null, data: { v: 1, map: "", tickrate: 64, every: 8, teams: { A: "A", B: "B" }, score: { A: 0, B: 0 }, players: [], rounds: [] } };
    streams.set(key, s);
  }
  s.at = Date.now();
  s.inst = inst;
  for (const m of msgs) {
    const d = s.data;
    switch (m.t) {
      case "meta": {
        d.map = String(m.map ?? d.map);
        d.tickrate = Number(m.tickrate ?? 64);
        d.every = Number(m.every ?? 8);
        const teams = m.teams as { A?: string; B?: string } | undefined;
        if (teams) d.teams = { A: teams.A || "A", B: teams.B || "B" };
        if (Array.isArray(m.players)) d.players = m.players as LiveAnalysis["players"];
        break;
      }
      case "round":
        s.current = blankRound(Number(m.n), Number(m.start), (m.aSide as "T" | "CT" | null) ?? null);
        break;
      case "freeze":
        if (s.current) s.current.freezeEnd = Number(m.tick);
        break;
      case "f":
        // кадры пошли посреди раунда (сервер или сайт перезапустились) — открываем раунд сами
        if (!s.current) s.current = blankRound(Number(m.n ?? (d.rounds.at(-1)?.n ?? 0) + 1), Number(m.tick), null);
        if (Array.isArray(m.p)) {
          s.current.frames.push([Number(m.tick), m.p as P[]]);
          // F16 Guard: поворот прицела каждого игрока — сравнить с движением мыши на его ПК
          for (const row of m.p as P[]) {
            const steam = d.players[Number(row[0])]?.steamid;
            if (steam) aimFrame(steam, Number(m.tick), Number(row[5]), Number(row[6]) > 0);
          }
        }
        break;
      case "kill": {
        s.current?.kills.push(m.k);
        // F16 Guard: подозрительный момент — убийство сквозь стену/дым или резкий рывок прицела перед ним → снимок окна игры убийцы
        const k = m.k as { a?: number | null; wall?: boolean; smoke?: boolean; hs?: boolean } | undefined;
        const steam = k?.a != null ? d.players[k.a]?.steamid : null;
        if (steam) {
          const why = k?.wall ? "убийство сквозь стену" : k?.smoke ? "убийство сквозь дым" : recentTurn(steam) >= 70 && k?.hs ? "рывок прицела в голову" : null;
          if (why) void momentShot(steam, why);
        }
        break;
      }
      case "hurt":
        s.current?.hurts.push(m.h);
        break;
      case "shot":
        if (Array.isArray(m.s)) s.current?.shots.push(m.s as [number, number]);
        break;
      case "nade":
        s.current?.nades.push(m.n);
        break;
      case "bomb":
        if (s.current) s.current.bomb = { ...(s.current.bomb ?? {}), [String(m.kind)]: m.b };
        break;
      case "end": {
        const r = s.current;
        if (!r || !r.frames.length) break;
        r.end = Number(m.tick);
        r.winner = (m.winner as "T" | "CT" | null) ?? null;
        r.reason = (m.reason as string | null) ?? null;
        const sc = m.score as { A?: number; B?: number } | [number, number] | undefined;
        if (Array.isArray(sc)) d.score = { A: sc[0], B: sc[1] };
        else if (sc) d.score = { A: Number(sc.A ?? 0), B: Number(sc.B ?? 0) };
        // раунд доигран — открываем зрителям
        d.rounds = [...d.rounds.filter((x: Round) => x.n !== r.n), r];
        s.current = null;
        s.version++;
        break;
      }
    }
  }
  for (const [k, x] of streams) if (Date.now() - x.at > KEEP_MS) streams.delete(k);
}

/** Доигранные раунды матча; null — такого потока нет */
export function liveAnalysis(key: string): { version: number; live: boolean; data: LiveAnalysis } | null {
  const s = streams.get(key);
  return s ? { version: s.version, live: Date.now() - s.at < LIVE_MS, data: s.data } : null;
}

/** Идущие матчи — для списка «смотреть» */
export function liveStreams() {
  return [...streams.values()].filter((s) => Date.now() - s.at < LIVE_MS).map((s) => ({ key: s.key, inst: s.inst, map: s.data.map, teams: s.data.teams, score: s.data.score, rounds: s.data.rounds.length }));
}
