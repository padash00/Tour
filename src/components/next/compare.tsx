import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ds";
import { weaponName } from "@/components/stats-format";
import { mapName } from "@/lib/format";
import type { T } from "@/lib/i18n/core";

/* Сравнение двух игроков, новая версия: один слева, другой справа, каждая строка — их цифры навстречу друг другу */

export type DuelRow = { label: string; a: number | null; b: number | null; show: (v: number) => string; lowerBetter?: boolean };
export type DuelSide = {
  steam_id: string;
  nickname: string;
  avatar_url: string | null;
  picker: ReactNode;
  maps: { map: string; played: number; wins: number; rating: number }[];
  weapons: { weapon: string; kills: number }[];
};

const better = (r: DuelRow) => (r.a == null || r.b == null || r.a === r.b ? 0 : (r.lowerBetter ? r.a < r.b : r.a > r.b) ? 1 : 2);

function Rows({ title, rows }: { title: string; rows: DuelRow[] }) {
  if (!rows.length) return null;
  return (
    <section className="nx-vs-rows">
      <h2>{title}</h2>
      <ul>
        {rows.map((r) => {
          const win = better(r);
          // Swing бывает отрицательным: сдвигаем обе полосы от меньшего значения
          const low = Math.min(0, r.a ?? 0, r.b ?? 0);
          const max = Math.max((r.a ?? 0) - low, (r.b ?? 0) - low) || 1;
          const bar = (v: number | null) => `${v == null ? 0 : Math.max(2, (100 * (v - low)) / max)}%`;
          return (
            <li key={r.label}>
              <b className={cn(win === 1 && "on")}>{r.a == null ? "—" : r.show(r.a)}</b>
              <i aria-hidden>
                <u style={{ width: bar(r.a) }} />
              </i>
              <span>{r.label}</span>
              <i aria-hidden>
                <u style={{ width: bar(r.b) }} />
              </i>
              <b className={cn(win === 2 && "on")}>{r.b == null ? "—" : r.show(r.b)}</b>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function CompareView({ a, b, rows, source, empty, meet, t }: { a: DuelSide; b: DuelSide; rows: DuelRow[]; /** по каким играм цифры */ source: string; /** у кого из двоих игр нет */ empty: string | null; meet: string | null; t: T }) {
  const won = rows.map(better);
  const side = (s: DuelSide) => (
    <div>
      {s.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
        <img src={s.avatar_url.replace(/_medium\.jpg$/, "_full.jpg")} alt="" />
      ) : (
        <span>{s.nickname.slice(0, 1).toUpperCase()}</span>
      )}
      <div>
        <Link href={`/players/${s.steam_id}`}>{s.nickname}</Link>
        {s.picker}
      </div>
    </div>
  );
  const union = <X,>(l: X[], r: X[], key: (x: X) => string, weight: (x: X) => number) => {
    const sum = new Map<string, number>();
    for (const x of [...l, ...r]) sum.set(key(x), (sum.get(key(x)) ?? 0) + weight(x));
    return [...sum].sort((x, y) => y[1] - x[1]).map(([k]) => k);
  };
  const maps: DuelRow[] = union(a.maps, b.maps, (m) => m.map, (m) => m.played).map((map) => ({
    label: mapName(map),
    a: a.maps.find((m) => m.map === map)?.rating ?? null,
    b: b.maps.find((m) => m.map === map)?.rating ?? null,
    show: (v) => v.toFixed(2),
  }));
  const kills = (s: DuelSide, name: string) => s.weapons.filter((w) => weaponName(w.weapon, t) === name).reduce((n, w) => n + w.kills, 0);
  const guns: DuelRow[] = union(a.weapons, b.weapons, (w) => weaponName(w.weapon, t), (w) => w.kills)
    .slice(0, 8)
    .map((name) => ({ label: name, a: kills(a, name), b: kills(b, name), show: String }));
  return (
    <div className="nx-part nx-vs">
      <header>
        {side(a)}
        <div className="nx-vs-mid">
          <h1 className="sr-only">{t("Сравнение игроков")}</h1>
          <b>{empty ? "VS" : `${won.filter((x) => x === 1).length}:${won.filter((x) => x === 2).length}`}</b>
          <p>{empty ? source : t("по лучшим показателям")}</p>
          {meet && <p>{meet}</p>}
        </div>
        {side(b)}
      </header>
      {empty && <p className="nx-vs-empty">{empty}</p>}
      {rows.length > 0 && (
        <>
          <Rows title={source} rows={rows} />
          <div className="nx-vs-two">
            <Rows title={t("Рейтинг по картам")} rows={maps} />
            <Rows title={t("Убийства по оружию")} rows={guns} />
          </div>
        </>
      )}
    </div>
  );
}
