import Link from "next/link";
import { cn } from "@/components/ds";
import type { T } from "@/lib/i18n/core";
import { PlayerCard, type CardPlayer } from "./player-card";

/* Страница сыгранной игры в новой версии: афиша с картами серии, лучший игрок матча, составы на всю ширину. Цифры считает страница. */

export type HeroTeam = { name: string; /** null — матч ещё не начался */ score: number | null; won: boolean; facts: string; logo?: string | null };
export type HeroMap = { key: string; label: string; score: string | null; image: string | null; href: string; active: boolean };

export function MatchHero({ teams, note, maps, t }: { teams: [HeroTeam, HeroTeam]; /** формат и дата */ note: string; /** первая — «весь матч» */ maps: HeroMap[]; t: T }) {
  const [a, b] = teams;
  const side = (x: HeroTeam) => (
    <div className={cn(x.won && "nx-m-won")}>
      {x.logo && (
        // eslint-disable-next-line @next/next/no-img-element -- логотип команды
        <img src={x.logo} alt="" className="nx-m-logo" />
      )}
      <h2>{x.name}</h2>
      {x.facts && <p>{x.facts}</p>}
      {x.won && <em>{t("Победа")}</em>}
    </div>
  );
  return (
    <section className="nx-part nx-match">
      <div className="nx-m-head">
        {side(a)}
        <div className="nx-m-score">
          {a.score == null || b.score == null ? (
            <b>VS</b>
          ) : (
            <b>
              <i className={cn(a.won && "on")}>{a.score}</i>:<i className={cn(b.won && "on")}>{b.score}</i>
            </b>
          )}
          <p>{note}</p>
        </div>
        {side(b)}
      </div>
      {maps.length > 0 && (
      <nav className="nx-m-maps" aria-label={t("Карты серии")}>
        {maps.map((m) => (
          <Link key={m.key} href={m.href} scroll={false} aria-current={m.active ? "true" : undefined}>
            {m.image && (
              // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
              <img src={m.image} alt="" />
            )}
            <span>{m.label}</span>
            {m.score && <b>{m.score}</b>}
          </Link>
        ))}
      </nav>
      )}
    </section>
  );
}

export type Leader = { label: string; value: string; nick: string; avatar: string | null; steam_id: string };

export function MatchMvp({ title, card, cells, leaders, labels }: { title: string; card: CardPlayer; cells: [value: string, label: string][]; leaders: Leader[]; labels: { adr: string; maps: string } }) {
  return (
    <section className="nx-part nx-m-mvp">
      <div className="nx-panel nx-dark">
        <div className="nx-m-card">
          <PlayerCard p={card} place={0} labels={labels} />
        </div>
        <div>
          <p>{title}</p>
          <h3>{card.nickname}</h3>
          <dl>
            {cells.map(([value, label]) => (
              <div key={label}>
                <dd>{value}</dd>
                <dt>{label}</dt>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <ul>
        {leaders.map((l) => (
          <li key={l.label}>
            <Link href={l.steam_id ? `/players/${l.steam_id}` : "/players"} className="nx-panel nx-nom">
              {l.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                <img src={l.avatar} alt="" className="nx-face" />
              ) : (
                <span className="nx-face">{l.nick.slice(0, 1).toUpperCase()}</span>
              )}
              <span>
                <span>{l.label}</span>
                <strong>{l.nick}</strong>
              </span>
              <b>{l.value}</b>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export type SquadRow = { steam_id: string; nick: string; avatar: string | null; elo: number | null; marks: string[]; rating: number | null; /** по порядку columns; null — статистики нет */ cells: string[] | null };
export type Squad = { name: string; won: boolean; score: number; bots: string | null; rows: SquadRow[] };

export function MatchSquads({ squads, columns, t }: { squads: [Squad, Squad]; columns: { label: string; hint?: string }[]; t: T }) {
  return (
    <div className="nx-part nx-m-squads">
      {squads.map((s, i) => (
        <section key={i} className={cn("nx-m-squad", s.won && "nx-m-won")} aria-label={s.name}>
          <header>
            <b>{s.score}</b>
            <h3>{s.name}</h3>
            {s.bots && <span>{s.bots}</span>}
            {s.won && <em>{t("Победа")}</em>}
          </header>
          <div className="nx-m-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("Игрок")}</th>
                  <th scope="col">{t("Рейтинг")}</th>
                  {columns.map((c) => (
                    <th key={c.label} scope="col" title={c.hint}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.rows.map((r) => (
                  <tr key={r.steam_id}>
                    <th scope="row">
                      <Link href={`/players/${r.steam_id}`}>
                        {r.avatar ? (
                          // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                          <img src={r.avatar} alt="" className="nx-face" />
                        ) : (
                          <span className="nx-face">{r.nick.slice(0, 1).toUpperCase()}</span>
                        )}
                        <span>
                          <strong>{r.nick}</strong>
                          <small>
                            {r.marks.length > 0 && <mark>{r.marks.join(" · ")}</mark>} ELO {r.elo ?? "—"}
                          </small>
                        </span>
                      </Link>
                    </th>
                    <td>
                      {r.rating == null ? (
                        "—"
                      ) : (
                        <span className={cn("nx-m-rating", r.rating >= 1.15 ? "nx-hi" : r.rating < 0.9 && "nx-lo")}>
                          <b>{r.rating.toFixed(2)}</b>
                          {/* полоса: 2.00 и выше — полная */}
                          <i aria-hidden>
                            <u style={{ width: `${Math.min(100, r.rating * 50)}%` }} />
                          </i>
                        </span>
                      )}
                    </td>
                    {r.cells ? r.cells.map((c, k) => <td key={k}>{c}</td>) : <td colSpan={columns.length}>{t("Статистики нет")}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
