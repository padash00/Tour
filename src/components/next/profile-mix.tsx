import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ds";
import type { T } from "@/lib/i18n/core";
import { mapLabel } from "@/lib/maps";
import type { MixMatch, TwentyRow } from "@/lib/twenty";
import type { Versus } from "@/lib/twenty-core";
import { GameCards, ProfileMaps, type GameCardData } from "./profile-cup";
import { RatingHistory } from "./rating-chart";

/* «Микс» в профиле. Рейтинг, K/D, ADR и сезон уже стоят в верхней карточке — здесь их не повторяем. */

/** Рекорды «за карту» — только по полноценным картам */
const RECORD_ROUNDS = 12;

export type MixPerson = { label: string; hint: string; v: Versus | null; lost: boolean };

export function MixProfile({
  steamId,
  row,
  matches,
  place,
  total,
  wide,
  images,
  who,
  people,
  analysis,
  when,
  totals,
  rates,
  extra,
  t,
}: {
  steamId: string;
  row: TwentyRow;
  /** свежие первыми */
  matches: MixMatch[];
  place: number;
  total: number;
  /** вкладка «Микс» целиком; иначе короткий блок «Обзора» */
  wide: boolean;
  images: Record<string, string>;
  who: (id: string) => { nickname: string; avatar_url: string | null };
  people: MixPerson[];
  /** ссылка на разбор карты — только в своём профиле */
  analysis: (m: MixMatch) => string | null;
  when: (iso: string) => string;
  totals: [string, string | number][];
  /** показатели: первая ячейка строки — название */
  rates: { head: string[]; rows: string[][]; note: string | null };
  /** активность и достижения */
  extra: ReactNode;
  t: T;
}) {
  const chart = matches.slice(0, 30).reverse();
  const wins = chart.filter((m) => m.won).length;
  const delta = chart.length >= 3 ? chart[chart.length - 1].total - chart[0].total : 0;
  const card = (m: MixMatch): GameCardData => {
    const a = analysis(m);
    return {
      key: `${m.game_id}:${m.idx}`,
      href: `/lobbies/games/${m.game_id}`,
      photo: (m.map && images[m.map]) || null,
      won: m.won,
      score: `${m.scoreFor}:${m.scoreAgainst}`,
      title: m.map ? mapLabel(m.map) : "—",
      sub: m.at ? when(m.at) : "",
      stats: [
        [m.rating.toFixed(2), t("рейтинг")],
        [`${m.kills}-${m.deaths}`, t("У/С")],
        [m.adr.toFixed(0), "ADR"],
      ],
      more: a ? { href: a, label: t("Разбор") } : undefined,
    };
  };
  const solid = matches.filter((m) => m.rounds >= RECORD_ROUNDS);
  const top = (label: string, v: (m: MixMatch) => number, show: (n: number) => string) => {
    const m = solid.length ? solid.reduce((a, b) => (v(b) > v(a) ? b : a)) : null;
    return m ? { label, value: show(v(m)), m } : null;
  };
  const records = [
    top(t("Рейтинг"), (m) => m.rating, (n) => n.toFixed(2)),
    top(t("Убийства"), (m) => m.kills, String),
    top("ADR", (m) => m.adr, (n) => n.toFixed(0)),
    top("K/D", (m) => (m.deaths ? m.kills / m.deaths : m.kills), (n) => n.toFixed(2)),
  ].filter((x) => !!x);
  const faces = people.flatMap((p) => (p.v ? [{ ...p, v: p.v }] : []));

  const head = (
    <section className="nx-part nx-panel nx-mixchart">
      <header>
        <h2>{t("Микс · {place} место из {total}", { place, total })}</h2>
        <Link href={`/twenty?tab=style&a=${steamId}`}>{t("Сравнить в Миксе")}</Link>
      </header>
      {chart.length >= 3 && (
        <p>
          <b className={cn(delta > 0.004 && "text-ok", delta < -0.004 && "text-danger")}>
            {delta > 0 ? "+" : delta < 0 ? "−" : ""}
            {Math.abs(delta).toFixed(2)}
          </b>
          {t("к рейтингу за последние карты: {n}", { n: chart.length })}
          <span>
            <span className="text-ok">{t("{n} побед", { n: wins })}</span> / <span className="text-danger">{t("{n} поражений", { n: chart.length - wins })}</span>
          </span>
        </p>
      )}
      <RatingHistory points={chart} />
    </section>
  );

  if (!wide)
    return (
      <div className="space-y-6">
        {head}
        <section>
          <div className="nx-part nx-over-title">
            <h2>{t("Недавние матчи")}</h2>
            <Link href={`/players/${steamId}?tab=mix`} scroll={false}>
              {t("Вся история и статистика")}
            </Link>
          </div>
          <GameCards games={matches.slice(0, 4).map(card)} t={t} />
        </section>
      </div>
    );

  return (
    <div className="space-y-6">
      {head}

      {records.length > 0 && (
        <section className="nx-part">
          <div className="nx-over-title">
            <h2>{t("Рекорды за карту")}</h2>
          </div>
          <ul className="nx-mixrec">
            {records.map((r) => (
              <li key={r.label}>
                <Link href={`/lobbies/games/${r.m.game_id}`}>
                  {r.m.map && images[r.m.map] && (
                    // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                    <img src={images[r.m.map]} alt="" loading="lazy" />
                  )}
                  <small>{r.label}</small>
                  <b>{r.value}</b>
                  <span>{[r.m.map && mapLabel(r.m.map), `${r.m.scoreFor}:${r.m.scoreAgainst}`, r.m.at && when(r.m.at)].filter(Boolean).join(" · ")}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ProfileMaps title={t("Карты в Миксе")} maps={row.byMap.map((c) => ({ map: c.map, played: c.maps, wins: c.wins, rating: c.rating }))} images={images} t={t} />

      {(row.sides || faces.length > 0) && (
        <div className="nx-part nx-mixduo">
          {row.sides && (
            <div className="nx-mixsides">
              {(["ct", "t"] as const).map((k) => {
                const s = row.sides![k];
                return (
                  <div key={k} className={`nx-side-${k}`}>
                    <strong>{k === "ct" ? t("Защита") : t("Атака")}</strong>
                    <b>{s.rounds ? Math.round((100 * s.wins) / s.rounds) : 0}%</b>
                    <small>{t("раундов выиграно")}</small>
                    <span>K/D {s.kd.toFixed(2)}</span>
                  </div>
                );
              })}
            </div>
          )}
          {faces.length > 0 && (
            <ul className="nx-mixfolk">
              {faces.map(({ label, hint, v, lost }) => {
                const p = who(v.steam_id);
                return (
                  <li key={label}>
                    <Link href={`/players/${v.steam_id}`} title={hint}>
                      {p.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                        <img src={p.avatar_url.replace(/_medium\.jpg$/, "_full.jpg")} alt="" loading="lazy" />
                      ) : (
                        <i>{p.nickname.slice(0, 1).toUpperCase()}</i>
                      )}
                      <div>
                        <small>{label}</small>
                        <strong>{p.nickname}</strong>
                        <span>{lost ? t("поражений {n} из {m}", { n: v.games - v.wins, m: v.games }) : t("побед {n} из {m}", { n: v.wins, m: v.games })}</span>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <div className="nx-part nx-mixnums">
        <section className="nx-panel">
          <header>
            <h2>{t("Показатели")}</h2>
            {rates.note && <span>{rates.note}</span>}
          </header>
          <table>
            <thead>
              <tr>
                <td />
                {rates.head.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rates.rows.map(([label, ...v]) => (
                <tr key={label}>
                  <th>{label}</th>
                  {v.map((x, i) => (
                    <td key={i}>{x}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="nx-pcup">
          <h2>{t("Всего за всё время")}</h2>
          <dl>
            {totals.map(([label, v]) => (
              <div key={label}>
                <dd>{v}</dd>
                <dt>{label}</dt>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <section className="nx-part nx-panel nx-mixextra">{extra}</section>

      <section>
        <div className="nx-part nx-over-title">
          <h2>{t("История матчей")}</h2>
        </div>
        <GameCards games={matches.map(card)} t={t} />
      </section>
    </div>
  );
}
