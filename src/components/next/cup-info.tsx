import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ds";
import { fmt } from "@/components/stats-format";
import { mapName } from "@/lib/format";
import type { T } from "@/lib/i18n/core";
import type { LeaderboardRow } from "@/lib/stats";
import { PlayerCard } from "./player-card";

/* Вкладки турнира в новой версии: обзор, команды, лидеры статистики */

const full = (src: string | null | undefined) => src?.replace(/_medium\.jpg$/, "_full.jpg") ?? null;

// ───────────────────────── обзор

export type CupFact = { label: string; value: ReactNode };

export function CupOverview({
  prizes,
  fund,
  format,
  facts,
  dates,
  maps,
  images,
  side,
  children,
  t,
}: {
  prizes: { place: string; prize: string }[];
  fund: string | null;
  /** «5 на 5», «Single Elimination», «BO1 → BO3» */
  format: string[];
  facts: CupFact[];
  dates: CupFact[];
  maps: string[];
  images: Record<string, string>;
  /** заявка, ход турнира — пока он не сыгран */
  side: ReactNode;
  /** описание, требования, партнёры */
  children: ReactNode;
  t: T;
}) {
  const top = prizes.slice(0, 3);
  const rest = prizes.slice(3);
  return (
    <div className="nx-part nx-over">
      {side && <div className="nx-over-side">{side}</div>}
      {(top.length > 0 || fund) && (
        <section>
          <div className="nx-over-title">
            <h2>{t("Призы")}</h2>
            {fund && <b>{fund}</b>}
          </div>
          {top.length > 0 && (
            <ol className="nx-prizes">
              {top.map((p, i) => (
                <li key={p.place}>
                  <b>{i + 1}</b>
                  <strong>{p.prize}</strong>
                </li>
              ))}
            </ol>
          )}
          {rest.length > 0 && (
            <ul className="nx-prizes-rest">
              {rest.map((p) => (
                <li key={p.place}>
                  <span>{p.place}</span>
                  <strong>{p.prize}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="nx-format">
        <h2>{format.join(" · ")}</h2>
        <dl>
          {[...dates, ...facts].map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {maps.length > 0 && (
        <section>
          <div className="nx-over-title">
            <h2>{t("Карты турнира")}</h2>
          </div>
          <ul className="nx-pool">
            {maps.map((m) => (
              <li key={m}>
                {images[m] && (
                  // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                  <img src={images[m]} alt="" loading="lazy" />
                )}
                <strong>{mapName(m)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      {children}
    </div>
  );
}

// ───────────────────────── команды

export type CupTeam = { id: string; name: string; tag: string; logo: string | null; region: string | null; href: string | null; elo: number | null; seed: number | null; checked: boolean; players: { id: string; steam_id: string; nickname: string; avatar: string | null; captain: boolean; sub: boolean }[] };

/** Команда — групповое фото: пять лиц встык, имя поверх; запасные одной строкой, чтобы карточки были одного роста */
export function TournamentTeams({ teams, max, solo, t }: { teams: CupTeam[]; max: number; solo: boolean; t: T }) {
  const list = [...teams].sort((a, b) => (a.seed ?? 999) - (b.seed ?? 999) || (b.elo ?? 0) - (a.elo ?? 0));
  return (
    <div className="nx-part">
      {teams.length < max && <p className="nx-note mb-4">{t("Занято мест: {a} из {b}", { a: teams.length, b: max })}</p>}
      <div className={cn("nx-crewlist", solo && "nx-crewlist-solo")}>
        {list.map((x) => {
          const main = x.players.filter((p) => !p.sub);
          const subs = x.players.filter((p) => p.sub);
          const head = (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- логотип команды */}
              {x.logo ? <img src={x.logo} alt="" className="nx-tlogo" loading="lazy" /> : <span className="nx-tlogo">{x.tag.slice(0, 4).toUpperCase()}</span>}
              <span>
                <strong>{x.name}</strong>
                {(x.seed || x.region) && <small>{[x.seed && t("посев {n}", { n: x.seed }), x.region].filter(Boolean).join(" · ")}</small>}
              </span>
              {x.elo != null && (
                <b>
                  {x.elo}
                  <small>ELO</small>
                </b>
              )}
            </>
          );
          return (
            <article key={x.id}>
              {x.href ? (
                <Link href={x.href} className="nx-crew-head">
                  {head}
                </Link>
              ) : (
                <div className="nx-crew-head">{head}</div>
              )}
              {!solo && (
                <>
                  <ul>
                    {main.map((p) => (
                      <li key={p.id} className={cn(p.captain && "nx-crew-captain")}>
                        <Link href={`/players/${p.steam_id}`} title={p.captain ? `${p.nickname} · ${t("Капитан")}` : p.nickname}>
                          {p.avatar ? (
                            // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                            <img src={full(p.avatar)!} alt="" loading="lazy" />
                          ) : (
                            <span>{p.nickname.slice(0, 1).toUpperCase()}</span>
                          )}
                          <strong>{p.nickname}</strong>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <p>
                    {subs.length ? `${t("Запасные")}: ` : t("Без запасных")}
                    {subs.map((p, i) => (
                      <span key={p.id}>
                        {i > 0 && ", "}
                        <Link href={`/players/${p.steam_id}`}>{p.nickname}</Link>
                      </span>
                    ))}
                  </p>
                </>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────── статистика

/** Пятёрка лучших карточками и лидеры по отдельным показателям; порог по раундам — чтобы одна карта не обгоняла весь турнир */
export function CupLeaders({ rows, t }: { rows: LeaderboardRow[]; t: T }) {
  if (rows.length < 2) return null;
  const limit = Math.min(30, Math.ceil(Math.max(...rows.map((r) => r.rounds)) / 2));
  const enough = rows.filter((r) => r.rounds >= limit);
  const best = [...enough].sort((a, b) => b.rating - a.rating).slice(0, 5);
  const lead = (label: string, list: LeaderboardRow[], v: (r: LeaderboardRow) => number, show: (r: LeaderboardRow) => string) => {
    const r = [...list].sort((a, b) => v(b) - v(a))[0];
    return r ? { label, value: show(r), nick: r.player?.nickname ?? r.name, avatar: r.player?.avatar_url ?? null, id: r.player?.steam_id ?? null } : null;
  };
  const cells = [
    lead(t("Больше всего убийств"), rows, (r) => r.kills, (r) => String(r.kills)),
    lead(t("Больше всего урона за раунд"), enough, (r) => r.adr, (r) => fmt.d1(r.adr)),
    lead(t("Чаще всех в голову"), rows.filter((r) => r.kills >= 10), (r) => r.hsPct, (r) => fmt.pct(r.hsPct)),
    lead(t("Первые убийства"), rows, (r) => r.firstKills, (r) => String(r.firstKills)),
  ].filter((x) => !!x);
  return (
    <div className="nx-part nx-cuplead">
      <div className="nx-cuplead-cards">
        {best.map((r, i) => (
          <PlayerCard key={r.steam_id} p={{ steam_id: r.steam_id, nickname: r.player?.nickname ?? r.name, avatar_url: full(r.player?.avatar_url), rating: r.rating, maps: r.maps, adr: r.adr, role: r.team?.name ?? null }} place={i} labels={{ adr: "ADR", maps: t("карт") }} />
        ))}
      </div>
      <ul>
        {cells.map((c) => (
          <li key={c.label}>
            <Link href={c.id ? `/players/${c.id}` : "/players"}>
              {/* eslint-disable-next-line @next/next/no-img-element -- аватар Steam */}
              {c.avatar ? <img src={full(c.avatar)!} alt="" className="nx-cut" /> : <span className="nx-cut">{c.nick.slice(0, 1).toUpperCase()}</span>}
              <span>
                <small>{c.label}</small>
                <strong>{c.nick}</strong>
              </span>
              <b>{c.value}</b>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
