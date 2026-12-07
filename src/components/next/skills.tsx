import { cn } from "@/components/ds";
import type { T } from "@/lib/i18n/core";
import { RADAR_AXES, type RadarKey } from "@/lib/twenty-core";

type Values = Record<RadarKey, number>;
const CELLS = 10;

function Meter({ value, flip }: { value: number; /** деления растут справа налево */ flip?: boolean }) {
  // ноль — тоже место среди игроков (последнее), поэтому одно деление горит всегда
  const on = Math.max(1, Math.round((value / 100) * CELLS));
  return (
    <i className={cn(flip && "nx-flip")} aria-hidden>
      {Array.from({ length: CELLS }, (_, k) => (
        <u key={k} className={k < on ? "on" : undefined} />
      ))}
    </i>
  );
}

/** Навыки одного игрока шкалами: 100 — лучший среди всех игроков микса */
export function Skills({ values, t }: { values: Values; t: T }) {
  return (
    <ul className="nx-skills">
      {RADAR_AXES.map((a) => (
        <li key={a.key} title={t(a.hint)}>
          <span>{t(a.label)}</span>
          <b>{values[a.key]}</b>
          <Meter value={values[a.key]} />
        </li>
      ))}
    </ul>
  );
}

/** Навыки двоих: название посередине, шкалы расходятся в стороны, число сильнейшего ярче */
export function SkillsDuel({ a, b, t }: { a: Values; b: Values; t: T }) {
  return (
    <ul className="nx-skills nx-skills-duel">
      {RADAR_AXES.map((x) => {
        const [l, r] = [a[x.key], b[x.key]];
        return (
          <li key={x.key} title={t(x.hint)}>
            <b className={cn(l > r && "on")}>{l}</b>
            <Meter value={l} flip />
            <span>{t(x.label)}</span>
            <Meter value={r} />
            <b className={cn(r > l && "on")}>{r}</b>
          </li>
        );
      })}
    </ul>
  );
}
