"use client";

import Link from "next/link";
import { useRef, useState, type PointerEvent } from "react";
import { cn } from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import { intlLocale } from "@/lib/i18n/core";
import { mapLabel } from "@/lib/maps";
import type { MixMatch } from "@/lib/twenty-core";

const W = 1000;
const H = 260;
const PAD = { l: 46, r: 56, t: 20, b: 14 };

/**
 * График общего рейтинга по последним картам. Наводить можно в любом месте: подсвечивается ближайшая карта, в подсказке —
 * её счёт, рейтинг, убийства и сдвиг общего рейтинга. На телефоне работает касанием, с клавиатуры — стрелками.
 */
export function RatingHistory({ points }: { points: MixMatch[] }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const last = points.length - 1;
  const [at, setAt] = useState<number | null>(null);
  if (points.length < 3) return <p className="nx-note">{t("График появится после третьей сыгранной карты.")}</p>;

  const values = points.map((p) => p.total);
  const lo = Math.min(0.9, Math.floor((Math.min(...values) - 0.03) * 20) / 20);
  const hi = Math.max(1.1, Math.ceil((Math.max(...values) + 0.03) * 20) / 20);
  const x = (i: number) => PAD.l + (i * (W - PAD.l - PAD.r)) / last;
  const y = (v: number) => PAD.t + ((hi - v) * (H - PAD.t - PAD.b)) / (hi - lo);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join(" ");

  const move = (e: PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.round((((e.clientX - r.left) / r.width) * W - PAD.l) / ((W - PAD.l - PAD.r) / last));
    setAt(Math.max(0, Math.min(last, i)));
  };
  const p = at == null ? null : points[at];
  const shift = at == null || at === 0 ? null : points[at].total - points[at - 1].total;
  const day = new Intl.DateTimeFormat(intlLocale(t.lang), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Almaty" });
  return (
    <div
      ref={box}
      className="nx-chart"
      tabIndex={0}
      role="group"
      aria-label={t("Общий рейтинг после каждой из последних карт: от {a} до {b}", { a: values[0].toFixed(2), b: values[last].toFixed(2) })}
      onPointerMove={move}
      onPointerDown={move}
      onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setAt(null)}
      onKeyDown={(e) => {
        const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (!d) return;
        e.preventDefault();
        setAt((v) => Math.max(0, Math.min(last, (v ?? last) + (v == null ? 0 : d))));
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden>
        <defs>
          <linearGradient id="nx-chart-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#ff6a13" stopOpacity="0.34" />
            <stop offset="1" stopColor="#ff6a13" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[...new Set([lo, 1, hi])].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeDasharray={v === 1 ? "5 5" : undefined} />
            <text x={PAD.l - 10} y={y(v)} textAnchor="end" dominantBaseline="middle">
              {v.toFixed(2)}
            </text>
          </g>
        ))}
        <polygon points={`${x(0)},${H - PAD.b} ${line} ${x(last)},${H - PAD.b}`} fill="url(#nx-chart-fill)" />
        {p && <line x1={x(at!)} x2={x(at!)} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-fg)" strokeWidth={1.5} />}
        <polyline points={line} fill="none" stroke="#ff6a13" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((q, i) => (
          <circle key={`${q.game_id}:${q.idx}`} cx={x(i)} cy={y(q.total)} r={i === at ? 8 : 4.5} fill={q.won ? "var(--color-ok)" : "var(--color-danger)"} stroke="var(--color-surface)" strokeWidth={2} />
        ))}
        <text x={x(last) + 12} y={y(values[last])} dominantBaseline="middle" className="nx-chart-now">
          {values[last].toFixed(2)}
        </text>
      </svg>
      {p && (
        // подсказка держится у точки, но не выходит за края графика
        <div className="nx-tip" role="status" style={{ left: `${Math.max(14, Math.min(86, (100 * x(at!)) / W))}%`, top: `${(100 * y(p.total)) / H}%` }} data-below={y(p.total) < H * 0.62 ? "" : undefined}>
          <header className={cn(p.won && "on")}>
            <strong>{p.map ? mapLabel(p.map) : "—"}</strong>
            <b>
              {p.scoreFor}:{p.scoreAgainst}
            </b>
          </header>
          <dl>
            <div>
              <dt>{t("За карту")}</dt>
              <dd>{p.rating.toFixed(2)}</dd>
            </div>
            <div>
              <dt>{t("Общий")}</dt>
              <dd>
                {p.total.toFixed(2)}
                {shift != null && Math.abs(shift) >= 0.005 && <small className={shift > 0 ? "up" : "down"}>{`${shift > 0 ? "+" : "−"}${Math.abs(shift).toFixed(2)}`}</small>}
              </dd>
            </div>
            <div>
              <dt>{t("У / С / А")}</dt>
              <dd>
                {p.kills}/{p.deaths}/{p.assists}
              </dd>
            </div>
            <div>
              <dt>ADR</dt>
              <dd>{Math.round(p.adr)}</dd>
            </div>
            <div>
              <dt>HS%</dt>
              <dd>{Math.round(p.hsPct)}%</dd>
            </div>
            {p.kast != null && (
              <div>
                <dt>KAST</dt>
                <dd>{Math.round(p.kast)}%</dd>
              </div>
            )}
          </dl>
          <footer>
            {p.at && <span>{day.format(new Date(p.at))}</span>}
            <Link href={`/lobbies/games/${p.game_id}`}>{t("Открыть игру")}</Link>
          </footer>
        </div>
      )}
    </div>
  );
}
