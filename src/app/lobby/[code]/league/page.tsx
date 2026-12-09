import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Crown } from "lucide-react";
import { Container, buttonClass } from "@/components/ds";
import { LeagueLive } from "@/components/next/league-live";
import { LeagueTable } from "@/components/next/league-table";
import { PageHead } from "@/components/next/page-head";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";
import { cupOf } from "@/lib/cup";
import { getLobbyByCode } from "@/lib/lobby";
import { buildLobbyView } from "@/lib/lobby-view";
import { getT } from "@/lib/i18n/server";
import { mapLabel } from "@/lib/maps";
import { db } from "@/lib/supabase";

export async function generateMetadata(props: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const t = await getT();
  const { code } = await props.params;
  return { title: t("Лига {code}", { code }) };
}
export const dynamic = "force-dynamic";

/**
 * Лига (круговая большого лобби) на всю страницу, как футбольная таблица: места, игры, победы, раунды, разница, очки,
 * форма; шахматка «кто с кем каким счётом»; все туры. Обновляется сама, когда заканчивается матч.
 */
export default async function LeaguePage(props: { params: Promise<{ code: string }> }) {
  const t = await getT();
  const { code } = await props.params;
  const player = await getCurrentPlayer();
  const [view, lobby] = await Promise.all([buildLobbyView(code, player, { admin: isAdmin(player) }), getLobbyByCode(code)]);
  const cup = view?.cup;
  const raw = lobby ? cupOf(lobby) : null;
  if (!view || !cup || cup.format !== "round" || !cup.table || !raw) notFound();

  // составы: ники игроков каждой команды
  const ids = raw.rosters.flat();
  const { data: people } = ids.length ? await db().from("players").select("id, nickname, steam_id").in("id", ids) : { data: [] };
  const nick = new Map((people ?? []).map((p) => [p.id, p]));

  const all = cup.rounds.flatMap((r) => r.matches.map((m) => ({ ...m, round: r.round, title: r.title })));
  const league = all.filter((m) => !m.final);
  const final = all.find((m) => m.final) ?? null;
  const done = league.filter((m) => m.state === "done");
  const total = league.filter((m) => !m.skipped).length;
  // счёт раундов матча: сумма по картам (у BO1 — счёт карты)
  const rounds = (m: { maps: { a: number; b: number }[] }): [number, number] | null => (m.maps.length ? [m.maps.reduce((s, x) => s + x.a, 0), m.maps.reduce((s, x) => s + x.b, 0)] : null);
  const vs = (a: number, b: number) => league.find((m) => (m.a === a && m.b === b) || (m.a === b && m.b === a)) ?? null;
  const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const order = cup.table.map((r) => r.team);
  const leader = cup.table[0];
  const championBy = final ? t("победитель финала") : t("первый в таблице");

  return (
    <Container className="pb-16 pt-6">
      <LeagueLive code={code} />
      <PageHead
        title={t("Лига")}
        map={league.find((m) => m.maps[0])?.maps[0]?.map ?? "de_mirage"}
        stats={[
          { value: `${done.length}/${total}`, label: t("матчей сыграно") },
          { value: cup.names.length, label: t("команд") },
          { value: leader ? sign(leader.rounds - leader.roundsLost) : "—", label: t("разница лидера") },
        ]}
      />

      <div className="nx-part nx-league-top">
        {cup.state === "done" && cup.champion !== null ? (
          <p className="nx-league-champ">
            <Crown aria-hidden /> {t("Чемпион — {name}", { name: cup.names[cup.champion] })} <small>({championBy})</small>
          </p>
        ) : (
          <p className="nx-league-champ">{final ? t("После круга первые двое играют финал BO3") : t("Чемпион — первый в таблице после всех матчей")}</p>
        )}
        <Link href={`/lobby/${code}`} className={buttonClass("secondary", "md")}>
          {t("В комнату лобби")}
        </Link>
      </div>

      <section className="nx-part nx-panel" aria-label={t("Таблица")}>
        <header>
          <h2>{t("Таблица")}</h2>
          <p>{t("Победа — 3 очка. При равенстве очков: разница карт, затем разница раундов, затем личная встреча.")}</p>
        </header>
        <LeagueTable cup={cup} rosters={raw.rosters.map((team) => team.map((id) => nick.get(id)?.nickname ?? ""))} />
      </section>

      <section className="nx-part nx-panel" aria-label={t("Шахматка")}>
        <header>
          <h2>{t("Кто с кем")}</h2>
          <p>{t("Счёт раундов с точки зрения команды в строке.")}</p>
        </header>
        <div className="nx-cup-scroll">
          <table className="ds-table nx-league-grid">
            <thead>
              <tr>
                <th />
                {order.map((team) => (
                  <th key={team} title={cup.names[team]}>
                    {cup.names[team]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {order.map((a) => (
                <tr key={a}>
                  <th>{cup.names[a]}</th>
                  {order.map((b) => {
                    if (a === b) return <td key={b} className="nx-league-self" />;
                    const m = vs(a, b);
                    const r = m ? rounds(m) : null;
                    const mine = r && m ? (m.a === a ? r : ([r[1], r[0]] as [number, number])) : null;
                    const state = !m ? "—" : m.state === "done" ? null : m.state === "playing" ? t("идёт") : m.state === "cancelled" ? (m.skipped ? t("снят") : t("отменён")) : t("ждёт");
                    return (
                      <td key={b} data-won={m?.state === "done" ? (m.winner === a ? "1" : "0") : undefined}>
                        {state ?? (mine ? `${mine[0]}:${mine[1]}` : m!.winner === a ? t("В") : t("П"))}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="nx-part nx-panel" aria-label={t("Туры")}>
        <header>
          <h2>{t("Туры")}</h2>
        </header>
        <div className="nx-league-rounds">
          {cup.rounds.map((r) => (
            <div key={r.round}>
              <h3>{t(r.title)}</h3>
              <ul>
                {r.matches.map((m) => {
                  const sc = rounds(m);
                  const href = m.code ? `/lobby/${m.code}` : m.game ? `/lobbies/games/${m.game}` : null;
                  return (
                    <li key={m.id} data-state={m.state}>
                      <span data-won={m.winner !== null && m.winner === m.a ? "1" : undefined} title={m.a === null ? undefined : cup.names[m.a]}>{m.a === null ? "?" : cup.names[m.a]}</span>
                      <b>{sc ? `${sc[0]}:${sc[1]}` : m.state === "playing" ? t("идёт") : m.state === "cancelled" ? (m.skipped ? t("снят") : t("отменён")) : "–"}</b>
                      <span data-won={m.winner !== null && m.winner === m.b ? "1" : undefined} title={m.b === null ? undefined : cup.names[m.b]}>{m.b === null ? "?" : cup.names[m.b]}</span>
                      <small>
                        {m.maps.map((x) => mapLabel(x.map)).join(", ")}
                        {href && (
                          <>
                            {" · "}
                            <Link href={href}>{m.code ? t("комната") : t("статистика")}</Link>
                          </>
                        )}
                      </small>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </Container>
  );
}
