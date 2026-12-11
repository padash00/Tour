"use client";

/* eslint-disable @next/next/no-img-element -- OBS грузит страницу напрямую, без оптимизатора */
import { useEffect, useState } from "react";
import { cn } from "@/components/ds";
import type { OverlayMatch } from "@/lib/overlay";
import type { Gsi, GsiPlayer, HudMeta } from "@/lib/stream-hud-types";
import { DEMO } from "./hud-data";

/*
 * Сцены трансляции поверх про-худа: вето, «Скоро начнём», пауза и тайм-аут, смена сторон, итог карты и плашка серии.
 * Включаются сами — по состоянию игры (CS2 зрителя) и матча на сайте (?server=CS2-01). Ничего переключать в OBS не нужно.
 */

const mapId = (name?: string) => name?.split("/").pop()?.split("@")[0] ?? "";
const mapName = (id: string) => {
  const n = id.replace(/^(de|cs)_/, "");
  return n === "dust2" ? "Dust II" : n.charAt(0).toUpperCase() + n.slice(1);
};
/** «Турнир · этап», без повтора («F16 Arena · Лобби» + «Лобби») */
const head = (s: OverlayMatch) => (s.tournament.includes(s.stage) ? s.tournament : `${s.tournament} · ${s.stage}`);
const full = (u: string) => u.replace(/_medium\.jpg$/, "_full.jpg");

/** Матч на сервере по данным сайта: раз в 2 секунды (ответ сайта кэшируется на 2 с — нагрузки нет) */
export function useSeries(server: string | null): OverlayMatch | null {
  const [m, setM] = useState<OverlayMatch | null>(null);
  useEffect(() => {
    if (!server) return;
    let stop = false;
    const load = async () => {
      try {
        const r = await fetch(`/api/public/overlay?server=${encodeURIComponent(server)}`);
        if (r.ok && !stop) setM((await r.json()).match ?? null);
      } catch {
        // сеть моргнула — покажем прежнее
      }
    };
    void load();
    const id = setInterval(load, 2000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [server]);
  return m;
}

/** Секунды до времени по часам компьютера */
function useLeft(until: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until == null) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [until]);
  return until == null ? null : Math.max(0, Math.ceil((until - now) / 1000));
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// ───────────────────────── плашка серии (правый верхний угол)

export function SeriesBar({ s }: { s: OverlayMatch }) {
  if (s.status !== "live") return null;
  return (
    <div className="hx hx-series">
      <p>
        {head(s)} <i>·</i> BO{s.bestOf}
      </p>
      {s.bestOf > 1 && (
        <ol>
          {s.maps.map((x) => (
            <li key={x.number} className={cn(x.status === "live" && "hx-now", x.status === "finished" && "hx-done")}>
              <span>{x.name}</span>
              {x.status === "pending" ? <em>—</em> : <b>{x.score1}:{x.score2}</b>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ───────────────────────── вето

function Veto({ s }: { s: OverlayMatch }) {
  const left = useLeft(s.vetoDeadline ? Date.parse(s.vetoDeadline) : null);
  const pool = s.pool.length ? s.pool : s.veto.map((v) => v.id);
  const step = new Map(s.veto.map((v) => [v.id, v]));
  const team = (t: 1 | 2 | null) => (t === 1 ? s.team1.name : t === 2 ? s.team2.name : null);
  const done = s.status !== "veto";
  return (
    <div className="hx hx-scene">
      <header>
        <span>{head(s)} · BO{s.bestOf}</span>
        <h2>
          <strong>{s.team1.name}</strong>
          <i>vs</i>
          <strong>{s.team2.name}</strong>
        </h2>
        <p>{done ? "Карты выбраны" : left != null ? <>Вето карт · ход <b>{mmss(left)}</b></> : "Вето карт"}</p>
      </header>
      <ul className="hx-veto">
        {pool.map((id) => {
          const v = step.get(id);
          const who = v ? team(v.team) : null;
          return (
            <li key={id} className={cn(v && `hx-${v.action}`, v?.team === 1 && "hx-a", v?.team === 2 && "hx-b")}>
              <img src={`/analysis/radars/${id}.png`} alt="" />
              <strong>{mapName(id)}</strong>
              <span>{!v ? " " : v.action === "ban" ? <>Бан{who && <> · {who}</>}</> : v.action === "pick" ? <>Пик{who && <> · {who}</>}</> : "Последняя карта"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ───────────────────────── итог карты

function Table({ name, side, rows, win, avatars }: { name: string; side: string; rows: [string, GsiPlayer][]; win: boolean; avatars: Record<string, string> }) {
  return (
    <section className={cn("hx-res", side === "T" ? "hx-t" : "hx-ct", win && "hx-winner")}>
      <h3>
        {name}
        {win && <em>Победа</em>}
      </h3>
      <table>
        <thead>
          <tr>
            <th />
            <th>У</th>
            <th>С</th>
            <th>А</th>
            <th>+/−</th>
            <th>MVP</th>
            <th>Очки</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([sid, p], i) => {
            const s = p.match_stats;
            const diff = (s?.kills ?? 0) - (s?.deaths ?? 0);
            return (
              <tr key={sid} className={cn(i === 0 && "hx-top1")}>
                <td>
                  {avatars[sid] ? <img src={full(avatars[sid])} alt="" /> : <u>{(p.name ?? "?").slice(0, 1).toUpperCase()}</u>}
                  {p.name}
                </td>
                <td>{s?.kills ?? 0}</td>
                <td>{s?.deaths ?? 0}</td>
                <td>{s?.assists ?? 0}</td>
                <td className={diff > 0 ? "hx-plus" : diff < 0 ? "hx-minus" : undefined}>{diff > 0 ? `+${diff}` : diff}</td>
                <td>{s?.mvps ?? 0}</td>
                <td>{s?.score ?? 0}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Result({ g, m, s }: { g: Gsi; m: HudMeta | null; s: OverlayMatch | null }) {
  const all = Object.entries(g.allplayers ?? {}).filter(([, p]) => p.team === "T" || p.team === "CT");
  const by = (t: "T" | "CT") => all.filter(([, p]) => p.team === t).sort((a, b) => (b[1].match_stats?.score ?? 0) - (a[1].match_stats?.score ?? 0));
  const ct = g.map?.team_ct, t = g.map?.team_t;
  const sc = { CT: ct?.score ?? 0, T: t?.score ?? 0 };
  const name = (x: "T" | "CT") => (x === "T" ? t?.name : ct?.name) || (x === "T" ? "Террористы" : "Спецназ");
  const mvp = [...all].sort((a, b) => (b[1].match_stats?.score ?? 0) - (a[1].match_stats?.score ?? 0))[0];
  const order: ("T" | "CT")[] = sc.T >= sc.CT ? ["T", "CT"] : ["CT", "T"];
  return (
    <div className="hx hx-scene">
      <header>
        <span>Итог карты · {mapName(mapId(g.map?.name))}{s && s.bestOf > 1 ? ` · серия ${s.series1}:${s.series2}` : ""}</span>
        <h2>
          <strong className={order[0] === "T" ? "hx-t" : "hx-ct"}>{name(order[0])}</strong>
          <b>
            {sc[order[0]]}:{sc[order[1]]}
          </b>
          <strong className={order[1] === "T" ? "hx-t" : "hx-ct"}>{name(order[1])}</strong>
        </h2>
        {mvp && (
          <p>
            Лучший игрок карты <b>{mvp[1].name}</b> · {mvp[1].match_stats?.kills ?? 0} убийств
          </p>
        )}
      </header>
      <div className="hx-results">
        {order.map((x) => (
          <Table key={x} name={name(x)} side={x} rows={by(x)} win={sc[x] > sc[x === "T" ? "CT" : "T"]} avatars={m?.avatars ?? {}} />
        ))}
      </div>
    </div>
  );
}

// ───────────────────────── перерывы

function Break({ title, sub, until, s, wide }: { title: string; sub?: string | null; until: number | null; s: OverlayMatch | null; wide?: boolean }) {
  const left = useLeft(until);
  return (
    <div className={cn("hx", wide ? "hx-scene" : "hx-pause")}>
      <header>
        {s && <span>{head(s)}</span>}
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
        {left != null && left > 0 && <b className="hx-count">{mmss(left)}</b>}
      </header>
      {wide && s && (
        <div className="hx-vs">
          <strong>{s.team1.name}</strong>
          <i>vs</i>
          <strong>{s.team2.name}</strong>
        </div>
      )}
    </div>
  );
}

/** Какая сцена сейчас: по игре и по матчу на сайте. null — обычный худ */
export function Scenes({ g, m, s, at }: { g: Gsi | null; m: HudMeta | null; s: OverlayMatch | null; at: number }) {
  const phase = g?.map?.phase;
  const pc = g?.phase_countdowns;
  const ends = Number(pc?.phase_ends_in);
  const until = Number.isFinite(ends) && ends > 0 ? at + ends * 1000 : null;
  // игра на карте идёт — сцены по игре
  if (g?.map && g.allplayers) {
    if (phase === "gameover") return <Result g={g} m={m} s={s} />;
    if (phase === "warmup") return <Break wide title="Скоро начнём" sub={`Карта ${mapName(mapId(g.map.name))}`} until={null} s={s} />;
    if (pc?.phase === "paused") return <Break title="Техническая пауза" until={null} s={s} />;
    if (pc?.phase === "timeout_t" || pc?.phase === "timeout_ct") {
      const t = pc.phase === "timeout_t" ? g.map.team_t?.name || "Террористы" : g.map.team_ct?.name || "Спецназ";
      return <Break title="Тайм-аут" sub={t} until={until} s={s} />;
    }
    if (phase === "intermission") return <Break title="Смена сторон" until={until} s={s} />;
    return null;
  }
  // игры на карте нет: вето или ожидание следующей карты
  if (s && (s.status === "veto" || (s.status === "ready" && s.veto.length))) return <Veto s={s} />;
  if (s?.status === "live" && s.bestOf > 1) return <Break wide title="Перерыв между картами" sub={s.next ? `Следующая карта ${s.next.name}` : null} until={null} s={s} />;
  return null;
}

/** Пример матча для предпросмотра */
export const DEMO_SERIES: OverlayMatch = {
  id: "demo",
  status: "live",
  tournament: "F16 Cup",
  stage: "Полуфинал",
  bestOf: 3,
  team1: { name: "Astana Wolves", tag: "AWL", logo: null },
  team2: { name: "Qazaq Reapers", tag: "QZR", logo: null },
  series1: 1,
  series2: 0,
  scheduledAt: null,
  maps: [
    { number: 1, name: "Inferno", status: "finished", score1: 13, score2: 9, winner: 1, pick: 1 },
    { number: 2, name: "Mirage", status: "live", score1: 9, score2: 8, winner: null, pick: 2 },
    { number: 3, name: "Ancient", status: "pending", score1: 0, score2: 0, winner: null, pick: null },
  ],
  current: null,
  next: null,
  veto: [
    { team: 1, action: "ban", id: "de_nuke", name: "Nuke" },
    { team: 2, action: "ban", id: "de_train", name: "Train" },
    { team: 1, action: "pick", id: "de_inferno", name: "Inferno" },
    { team: 2, action: "pick", id: "de_mirage", name: "Mirage" },
    { team: 1, action: "ban", id: "de_dust2", name: "Dust II" },
  ],
  pool: ["de_ancient", "de_anubis", "de_dust2", "de_inferno", "de_mirage", "de_nuke", "de_train"],
  vetoDeadline: null,
};

/** Предпросмотр сцен: ?demo=1&view=pro&scene=gameover|warmup|paused|timeout|veto */
export function demoScene(k: string): Gsi | null {
  if (k === "veto") return null;
  const phase = k === "gameover" || k === "warmup" ? k : "live";
  const pc = k === "paused" ? { phase: "paused" } : k === "timeout" ? { phase: "timeout_ct", phase_ends_in: "28.0" } : DEMO.phase_countdowns;
  return { ...DEMO, map: { ...DEMO.map, phase }, phase_countdowns: pc };
}

