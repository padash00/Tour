"use client";

import { cn } from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import type { ViewCup } from "@/lib/lobby-view";

/**
 * Таблица лиги (круговая большого лобби) как в футболе: место, команда, игры, победы, поражения, раунды, разница, очки, форма.
 * Одна и та же в комнате сбора и на странице лиги. rosters — ники игроков команды (на странице лиги).
 */
export function LeagueTable({ cup, rosters }: { cup: ViewCup; rosters?: string[][] }) {
  const t = useT();
  if (!cup.table) return null;
  const all = cup.rounds.flatMap((r) => r.matches.map((m) => ({ ...m, round: r.round })));
  const hasFinal = all.some((m) => m.final);
  const done = all.filter((m) => !m.final && m.state === "done");
  const form = (team: number) =>
    done
      .filter((m) => m.a === team || m.b === team)
      .sort((x, y) => x.round - y.round)
      .slice(-5)
      .map((m) => ({ won: m.winner === team, key: m.id }));
  const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  return (
    <div className="nx-cup-scroll">
      <table className="ds-table nx-league-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{t("Команда")}</th>
            <th title={t("Игры")}>{t("И")}</th>
            <th title={t("Победы")}>{t("В")}</th>
            <th title={t("Поражения")}>{t("П")}</th>
            <th>{t("Раунды")}</th>
            <th>{t("Разница")}</th>
            <th>{t("Очки")}</th>
            <th>{t("Форма")}</th>
          </tr>
        </thead>
        <tbody>
          {cup.table.map((row, i) => {
            const diff = row.rounds - row.roundsLost;
            const names = rosters?.[row.team]?.filter(Boolean) ?? [];
            return (
              <tr key={row.team} className={cn(i === 0 && "nx-league-lead", hasFinal && i === 1 && "nx-league-second")}>
                <td>{i + 1}</td>
                <td>
                  <strong>{cup.names[row.team]}</strong>
                  {names.length > 0 && <small>{names.join(", ")}</small>}
                </td>
                <td>{row.played}</td>
                <td>{row.wins}</td>
                <td>{row.played - row.wins}</td>
                <td>
                  {row.rounds}:{row.roundsLost}
                </td>
                <td className={cn(diff > 0 && "nx-up", diff < 0 && "nx-down")}>{sign(diff)}</td>
                <td>
                  <b>{row.points}</b>
                </td>
                <td>
                  <span className="nx-form">
                    {form(row.team).map((f) => (
                      <i key={f.key} data-won={f.won || undefined}>
                        {f.won ? t("В") : t("П")}
                      </i>
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
