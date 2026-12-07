"use client";

import { Bomb, Skull, Timer, Wrench } from "lucide-react";
import type { LiveRound, LiveStat } from "@/lib/lobby-view";
import { cn } from "@/components/ds";
import { useT } from "@/lib/i18n/client";

const HOW = { elim: Skull, bomb: Bomb, defuse: Wrench, time: Timer } as const;

/**
 * Лента раундов идущей карты: верхний ряд — раунды первой команды, нижний — второй.
 * Цвет — сторона, за которую раунд взят (CT синий, T жёлтый), значок — чем раунд закончился.
 */
export function RoundStrip({ rounds, team1, team2 }: { rounds: LiveRound[]; team1: string; team2: string }) {
  const t = useT();
  const how = { elim: t("все убиты"), bomb: t("взрыв бомбы"), defuse: t("разминирование"), time: t("время вышло") };
  const half = (from: number, to: number) => {
    const part = rounds.slice(from, to);
    return part.length ? `${part.filter((r) => r.winner === 1).length}:${part.filter((r) => r.winner === 2).length}` : null;
  };
  const halves = [half(0, 12), half(12, 24), half(24, rounds.length)];
  // пустые клетки до конца основного времени: видно, сколько раундов впереди
  const cells = Math.max(24, rounds.length + 1);
  return (
    <section aria-label={t("Раунды")} className="rounded-surface border border-line-subtle bg-surface px-3 py-3 sm:px-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[12px] text-fg-3">
        <span className="font-semibold uppercase tracking-[0.08em]">{t("Раунды")}</span>
        <span className="num flex flex-wrap gap-x-4">
          {halves[0] && <span>{t("1-я половина")} <b className="text-fg">{halves[0]}</b></span>}
          {halves[1] && <span>{t("2-я половина")} <b className="text-fg">{halves[1]}</b></span>}
          {halves[2] && <span>{t("овертайм")} <b className="text-fg">{halves[2]}</b></span>}
        </span>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[640px] grid-cols-[minmax(80px,140px)_1fr] items-center gap-x-3 gap-y-1">
          {([1, 2] as const).map((team) => (
            <div key={team} className="contents">
              <span className="truncate text-[13px] font-medium text-fg-2">{team === 1 ? team1 : team2}</span>
              <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cells}, minmax(0, 1fr))` }}>
                {Array.from({ length: cells }, (_, i) => {
                  const r = rounds[i];
                  const won = r?.winner === team;
                  const I = r ? HOW[r.how] : null;
                  return (
                    <span
                      key={i}
                      title={won && r ? `${t("Раунд {n}", { n: i + 1 })} · ${how[r.how]}` : undefined}
                      className={cn(
                        "grid h-7 place-items-center rounded-[5px]",
                        i === 12 && "ml-1.5",
                        won ? (r!.side === "CT" ? "bg-side-ct/25 text-side-ct" : "bg-side-t/25 text-side-t") : "bg-ink/[0.04]",
                        won && i === rounds.length - 1 && "animate-[pop_.3s_cubic-bezier(.2,.8,.2,1)]",
                      )}
                    >
                      {won && I ? <I className="size-3.5" aria-hidden /> : null}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
          <span />
          <div className="num grid gap-1 text-center text-[10px] text-fg-4" style={{ gridTemplateColumns: `repeat(${cells}, minmax(0, 1fr))` }}>
            {Array.from({ length: cells }, (_, i) => (
              <span key={i} className={cn(i === 12 && "ml-1.5")}>{i + 1}</span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Команда против команды одной полосой: убийства, урон за раунд, средний рейтинг */
export function TeamCompare({ rows }: { rows: LiveStat[] }) {
  const t = useT();
  const of = (team: 1 | 2) => rows.filter((r) => r.team === team);
  const sum = (team: 1 | 2, f: (r: LiveStat) => number) => of(team).reduce((a, r) => a + f(r), 0);
  const avg = (team: 1 | 2) => (of(team).length ? sum(team, (r) => r.rating) / of(team).length : 0);
  const lines: [string, number, number, (n: number) => string][] = [
    [t("Убийства"), sum(1, (r) => r.kills), sum(2, (r) => r.kills), String],
    [t("Урон за раунд"), sum(1, (r) => r.adr), sum(2, (r) => r.adr), String],
    [t("Рейтинг"), avg(1), avg(2), (n) => n.toFixed(2)],
  ];
  if (!rows.length) return null;
  return (
    <section aria-label={t("Сравнение команд")} className="grid gap-x-6 gap-y-2 rounded-surface border border-line-subtle bg-surface px-4 py-3 sm:grid-cols-3">
      {lines.map(([label, a, b, fmt]) => {
        const share = a + b > 0 ? (100 * a) / (a + b) : 50;
        return (
          <div key={label}>
            <div className="num flex items-baseline justify-between text-[15px] font-bold">
              <span className={cn(a >= b ? "text-fg" : "text-fg-3")}>{fmt(a)}</span>
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">{label}</span>
              <span className={cn(b >= a ? "text-fg" : "text-fg-3")}>{fmt(b)}</span>
            </div>
            <div className="mt-1.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full">
              <span className={cn("rounded-full transition-[width] duration-500", a >= b ? "bg-accent" : "bg-ink/[0.18]")} style={{ width: `${share}%` }} />
              <span className={cn("flex-1 rounded-full", b > a ? "bg-accent" : "bg-ink/[0.18]")} />
            </div>
          </div>
        );
      })}
    </section>
  );
}
