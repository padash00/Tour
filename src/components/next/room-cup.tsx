"use client";

import Link from "next/link";
import { Crown } from "lucide-react";
import * as A from "@/app/actions/lobby";
import { Button, buttonClass, cn } from "@/components/ds";
import type { Run } from "@/components/lobby/use-lobby-view";
import { useT } from "@/lib/i18n/client";
import { tr } from "@/lib/i18n/core";
import type { ViewCup } from "@/lib/lobby-view";
import { mapLabel } from "@/lib/maps";

/* Большое лобби, новая версия: чемпион вечера и сетка матчей. Действия те же, что в components/lobby/cup. */

type Match = ViewCup["rounds"][number]["matches"][number];
type Ctx = { isHost: boolean; busy: boolean; run: Run; code: string };

export function RoomChampion({ cup, bank, closed, ctx }: { cup: ViewCup; bank: number; closed: boolean; ctx: Ctx }) {
  const t = useT();
  if (cup.state !== "done" || cup.champion === null) return null;
  const { isHost, busy, run, code } = ctx;
  const all = cup.rounds.flatMap((r) => r.matches);
  // лига без финала: чемпион — первый в таблице, показываем его очки, а не последний матч
  const league = cup.format === "round" && !all.some((m) => m.final);
  const top = league ? cup.table?.find((r) => r.team === cup.champion) ?? null : null;
  const final = league ? null : (all.find((m) => m.final) ?? cup.rounds[cup.rounds.length - 1]?.matches.find((m) => m.state === "done" && m.winner === cup.champion) ?? null);
  const flip = final?.b === cup.champion;
  const loser = final ? (flip ? final.a : final.b) : null;
  const score = final?.score ? (flip ? [final.score[1], final.score[0]] : final.score) : null;
  return (
    <section className="nx-champ" aria-label={t("Итог")}>
      <div className="nx-champ-main">
        <p>
          <Crown className="size-6" aria-hidden /> {t("Победитель")}
        </p>
        <h2>{cup.names[cup.champion]}</h2>
        {cup.winners.length > 0 && (
          <ul>
            {cup.winners.map((p) => (
              <li key={p.steam_id}>
                <Link href={`/players/${p.steam_id}`}>
                  {p.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                    <img src={p.avatar_url.replace(/_medium\.jpg$/, "_full.jpg")} alt="" />
                  ) : (
                    <span>{p.nickname.slice(0, 1).toUpperCase()}</span>
                  )}
                  <strong>{p.nickname}</strong>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="nx-champ-side">
        {top && (
          <div>
            <p>{t("Лига")}</p>
            <b>{t("{n} оч.", { n: top.points })}</b>
            <p>{t("раунды {diff} · {w} из {p} побед", { diff: `${top.rounds - top.roundsLost > 0 ? "+" : ""}${top.rounds - top.roundsLost}`, w: top.wins, p: top.played })}</p>
          </div>
        )}
        {score && loser !== null && (
          <div>
            <p>{t("Финал")}</p>
            <b>
              {score[0]}:{score[1]}
            </b>
            <p>{t("против {name}", { name: cup.names[loser] })}</p>
          </div>
        )}
        {bank > 0 && (
          <div>
            <p>{t("Банк")}</p>
            <b>{bank.toLocaleString("ru-RU")} ₸</b>
            <p>{t("делит организатор")}</p>
          </div>
        )}
        <div className="nx-actions">
          <Link href={`/twenty?lobby=${code}`} className={buttonClass("secondary", "md")}>
            {t("Рейтинг вечера")}
          </Link>
          {isHost && !closed && (
            <Button variant="secondary" disabled={busy} onClick={() => run(() => A.closeLobbyAction(code))}>
              {t("Закрыть лобби")}
            </Button>
          )}
        </div>
        {isHost && !closed && <p>{t("Новый сбор начнётся, как только вы снова запустите выбор капитанов.")}</p>}
      </div>
    </section>
  );
}

const STATE = { pending: tr("ждёт соперников"), playing: tr("идёт"), done: tr("сыгран"), cancelled: tr("отменён") } as const;

function MatchBox({ m, cup, ctx }: { m: Match; cup: ViewCup; ctx: Ctx }) {
  const t = useT();
  const { isHost, busy, run, code } = ctx;
  const href = m.code ? `/lobby/${m.code}` : m.game ? `/lobbies/games/${m.game}` : null;
  const canRestart = isHost && m.state === "cancelled" && !m.skipped && cup.state === "playing" && !cup.rounds.some((r) => r.matches.some((x) => x.final));
  return (
    <article className={cn("nx-rtie", m.state === "playing" && "nx-rtie-live", m.mine && "nx-rtie-mine")}>
      {([m.a, m.b] as const).map((team, i) => (
        <div key={i} className={cn(m.winner !== null && (m.winner === team ? "nx-rtie-won" : "nx-rtie-lost"))}>
          <span>{team === null ? t("победитель предыдущего матча") : cup.names[team]}</span>
          <b>{m.score ? m.score[i] : "–"}</b>
        </div>
      ))}
      <footer>
        <p>
          {m.maps.map((x, i) => (
            <span key={i} className={cn(x.live && "nx-live-map")}>
              {mapLabel(x.map)} {x.a}:{x.b}
            </span>
          ))}
          {m.state !== "done" && <em>{t(STATE[m.state])}</em>}
        </p>
        {href ? (
          <Link href={href} className={buttonClass(m.mine && m.code ? "primary" : "secondary", "sm")}>
            {!m.code ? t("Статистика") : m.mine ? t("Мой матч") : m.state === "playing" ? t("Смотреть") : t("Открыть")}
          </Link>
        ) : (
          canRestart && (
            <>
              {cup.format === "round" && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => A.skipCupMatchAction(code, m.id))}>
                  {t("Не играть")}
                </Button>
              )}
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => A.restartCupMatchAction(code, m.id))}>
                {t("Запустить заново")}
              </Button>
            </>
          )
        )}
      </footer>
    </article>
  );
}

export function RoomBracket({ cup, ctx }: { cup: ViewCup; ctx: Ctx }) {
  const t = useT();
  const tree = cup.format !== "round";
  return (
    <section className="nx-panel nx-cup" aria-label={t("Матчи")}>
      <header>
        <h2>{tree ? t("Сетка") : t("Круговая")}</h2>
        {!tree && (
          <Link href={`/lobby/${ctx.code}/league`} className={buttonClass("secondary", "sm")}>
            {t("Таблица лиги")}
          </Link>
        )}
      </header>
      <div className="nx-cup-scroll">
        <div className={cn("nx-cup-rounds", tree && "nx-cup-tree")} style={{ gridTemplateColumns: `repeat(${cup.rounds.length}, minmax(290px, 1fr))` }}>
          {cup.rounds.map((r, ri) => {
            const next = tree ? (cup.rounds[ri + 1]?.matches.length ?? 0) : 0;
            // пара матчей сходится в один следующий; при шести командах первый круг идёт в следующий один к одному
            const step = next * 2 === r.matches.length ? 2 : 1;
            const groups = Array.from({ length: Math.ceil(r.matches.length / step) }, (_, i) => r.matches.slice(i * step, i * step + step));
            return (
              <div key={r.round} className="nx-cup-round">
                <h3>{t(r.title)}</h3>
                <div>
                  {groups.map((g, gi) => (
                    <div key={gi} className={cn("nx-cup-group", next > 0 && (g.length === 2 ? "nx-join" : "nx-pass"), tree && ri > 0 && "nx-in")}>
                      {g.map((m) => (
                        <div key={m.id}>
                          <MatchBox m={m} cup={cup} ctx={ctx} />
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {cup.table && (
        <div className="nx-cup-scroll">
          <table className="ds-table nx-cup-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t("Команда")}</th>
                <th>{t("Матчи")}</th>
                <th>{t("Очки")}</th>
                <th>{t("Раунды")}</th>
                <th>{t("Разница")}</th>
              </tr>
            </thead>
            <tbody>
              {cup.table.map((row, i) => (
                <tr key={row.team}>
                  <td>{i + 1}</td>
                  <td>{cup.names[row.team]}</td>
                  <td>{row.played}</td>
                  <td>{row.points}</td>
                  <td>
                    {row.rounds}:{row.roundsLost}
                  </td>
                  <td>
                    {row.rounds - row.roundsLost > 0 ? "+" : ""}
                    {row.rounds - row.roundsLost}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
