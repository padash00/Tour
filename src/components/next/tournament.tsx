import Link from "next/link";
import { Crown } from "lucide-react";
import type { ReactNode } from "react";
import { Status, cn, tournamentStatus } from "@/components/ds";
import { SocialDownloads } from "@/components/social-downloads";
import { fmt } from "@/components/stats-format";
import type { T } from "@/lib/i18n/core";
import type { MatchWithTeams } from "@/lib/matches";
import type { Placement, TournamentRecap } from "@/lib/recap";
import type { Tournament } from "@/lib/types";
import { CupPosters, shownScore } from "./cup";
import { MatchMvp } from "./match-page";

/* Турнир в новой версии: афиша с обложкой целиком, итоги, команды. Расчёты и действия — прежние. */

const big = (src: string | null | undefined) => src?.replace(/_medium\.jpg$/, "_full.jpg") ?? null;

function Pic({ src, name, cls }: { src: string | null | undefined; name: string; cls: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- аватар Steam или логотип команды
  return src ? <img src={src} alt="" className={cls} loading="lazy" /> : <span className={cls}>{name.slice(0, cls === "nx-tlogo" ? 4 : 1).toUpperCase()}</span>;
}

const STAGE: Record<Tournament["status"], number> = { draft: -1, registration: 0, registration_closed: 1, checkin: 1, live: 2, finished: 4, cancelled: -1 };

export function TournamentHero({ t, facts, info, note, children, tx }: { t: Tournament; /** режим, сетка, место */ facts: string; info: { k: string; v: ReactNode }[]; note: string; /** главное действие */ children: ReactNode; tx: T }) {
  const at = STAGE[t.status];
  return (
    <section className="nx-part nx-cuphead">
      <div className="nx-cuphead-top">
        <div>
          <Status info={tournamentStatus[t.status]} size="sm" />
          <h1>{t.name}</h1>
          <p>{facts}</p>
          <dl>
            {info.map((x) => (
              <div key={x.k}>
                <dt>{x.k}</dt>
                <dd>{x.v}</dd>
              </div>
            ))}
          </dl>
          <div className="nx-actions">{children}</div>
          <p>{note}</p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- обложка турнира */}
        <img src={t.cover_url ?? "/home/tournament.jpg"} alt="" />
      </div>
      {at >= 0 && (
        <ol className="nx-steps">
          {[tx("Регистрация"), "Check-in", tx("Игры"), tx("Финал")].map((x, i) => (
            <li key={x} className={cn(i < at && "nx-past", i === at && "nx-now")} aria-current={i === at ? "step" : undefined}>
              {x}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ───────────────────────── итоги

const solo = (p: Placement) => (!!p.team.is_solo && !p.team.private_tournament_id) || (p.roster.length === 1 && p.roster[0].nickname === p.team.name);
const hrefOf = (p: Placement) => (solo(p) && p.roster[0] ? `/players/${p.roster[0].steam_id}` : `/teams/${encodeURIComponent(p.team.tag)}`);
const logoOf = (p: Placement) => (solo(p) ? big(p.roster[0]?.avatar_url) : p.team.logo_url);

function Roster({ p }: { p: Placement }) {
  if (solo(p)) return null;
  return (
    <ul>
      {p.roster.map((m) => (
        <li key={m.id}>
          <Link href={`/players/${m.steam_id}`}>
            <Pic src={big(m.avatar_url)} name={m.nickname} cls="nx-cut" />
            <strong>{m.nickname}</strong>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function TournamentResults({ recap, matches, images, imageBase, tx }: { recap: TournamentRecap; matches: MatchWithTeams[]; images: Record<string, string>; imageBase: string; tx: T }) {
  const { placements, quarterPlaces, nominations, championPath, mvp, leaders, longestMap, closestMap, totals } = recap;
  const champion = placements.find((p) => p.place === "1");
  if (!champion) return <p className="nx-part nx-panel">{tx("Итоги появятся после финала")}</p>;
  const podium = placements.filter((p) => p.place !== "1" && p.place !== "4");
  const fourth = placements.find((p) => p.place === "4");
  // автоматическая номинация MVP повторяет блок ниже — отдельно показываем только решение судей
  const noms = nominations.filter((n) => !(mvp && n.key === "mvp" && n.source !== "judges"));
  const mvpBonus = nominations.find((n) => n.key === "mvp")?.bonus ?? null;
  const record = (p: Placement) => `${tx("серии")} ${p.record.wins}–${p.record.losses} · ${tx("карты")} ${p.record.mapWins}–${p.record.mapLosses}`;
  const rest = [...(fourth ? [{ place: "4", team: fourth.team, note: tx("проиграли матч за 3-е место") }] : []), ...quarterPlaces.map((q) => ({ place: q.place, team: q.team, note: q.walkover ? tx("тех. поражение") : tx("1/4 финала: {a}:{b}", { a: q.won, b: q.lost }) }))];
  const byId = new Map(matches.map((m) => [m.id, m]));
  // счёт со стороны чемпиона: в BO1 — раунды карты
  const pathScore = (s: (typeof championPath)[number]) => {
    const m = byId.get(s.matchId);
    if (!m || s.walkover) return s.walkover ? tx("тех.") : s.score;
    const [a, b] = shownScore(m);
    return m.team1_id === champion.team.id ? `${a}:${b}` : `${b}:${a}`;
  };
  const records = [longestMap && { label: tx("Самая длинная карта"), h: longestMap }, closestMap && { label: tx("Самая упорная карта"), h: closestMap }].filter((x) => !!x);
  // матч может держать оба рекорда — афиша одна, подпись общая
  const recordMatches = [...new Map(records.map((r) => [r.h.match.id, byId.get(r.h.match.id) ?? r.h.match])).values()];
  return (
    <div className="nx-part nx-tab">
      <div className="nx-champ-wrap">
        <section className="nx-champ">
          <div className="nx-champ-main">
            <p>
              <Crown className="size-6" aria-hidden /> {tx("Чемпион")}
            </p>
            <div className="nx-champ-team">
              <Pic src={logoOf(champion)} name={champion.team.tag} cls="nx-tlogo" />
              <h2>
                <Link href={hrefOf(champion)}>{champion.team.name}</Link>
              </h2>
            </div>
            <Roster p={champion} />
          </div>
          <div className="nx-champ-side">
            <div>
              <p>{tx("серии")}</p>
              <b>
                {champion.record.wins}–{champion.record.losses}
              </b>
            </div>
            <div>
              <p>{tx("карты")}</p>
              <b>
                {champion.record.mapWins}–{champion.record.mapLosses}
              </b>
            </div>
          </div>
        </section>
        {championPath.length > 0 && (
          <ol className="nx-path" aria-label={tx("Путь чемпиона")}>
            {championPath.map((s) => (
              <li key={s.matchId}>
                <Link href={`/matches/${s.matchId}`}>
                  <Pic src={s.opponent?.logo_url} name={s.opponent?.tag ?? "—"} cls="nx-tlogo" />
                  <div className="min-w-0">
                    <small>{s.stage}</small>
                    <strong>{s.opponent?.name ?? "—"}</strong>
                  </div>
                  <b>{pathScore(s)}</b>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </div>

      <section className="nx-seconds">
        {podium.map((p) => (
          <article key={`${p.place}-${p.team.id}`}>
            <span>{p.place}</span>
            <Link href={hrefOf(p)}>
              <Pic src={logoOf(p)} name={p.team.tag} cls="nx-tlogo" />
              <div>
                <h3>{p.team.name}</h3>
                <p>{record(p)}</p>
              </div>
            </Link>
            <Roster p={p} />
          </article>
        ))}
      </section>

      {mvp && (
        <MatchMvp
          title={[tx("MVP турнира"), mvpBonus].filter(Boolean).join(" · ")}
          card={{ steam_id: mvp.steam_id, nickname: mvp.player?.nickname ?? mvp.name, avatar_url: big(mvp.player?.avatar_url), rating: mvp.rating, maps: mvp.maps, adr: mvp.adr, role: mvp.team?.name ?? null }}
          labels={{ adr: "ADR", maps: tx("карт") }}
          cells={[["K/D", mvp.kd], ["HS%", mvp.hsPct], ["KAST", mvp.kast]].map(([l, v]) => [l === "K/D" ? (v as number).toFixed(2) : `${Math.round(v as number)}%`, l as string] as [string, string]).concat(mvp.swing != null ? [[fmt.swing(mvp.swing), "Swing"]] : [])}
          leaders={leaders.slice(0, 4).map((l) => ({ label: l.label, value: l.value, nick: l.name, avatar: l.player?.avatar_url ?? null, steam_id: l.player?.steam_id ?? "" }))}
        />
      )}

      {noms.length > 0 && (
        <section className="nx-heroes" aria-label={tx("Номинации")}>
          {noms.map((n) => (
            <article key={n.key} className="nx-hero-nom">
              {n.player?.avatar_url || n.team?.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element -- аватар Steam или логотип команды
                <img src={big(n.player?.avatar_url) ?? n.team!.logo_url!} alt="" loading="lazy" />
              ) : (
                <span>{n.name.slice(0, 1).toUpperCase()}</span>
              )}
              <div>
                <em>{tx(n.title)}</em>
                <strong>{n.player ? <Link href={`/players/${n.player.steam_id}`}>{n.name}</Link> : n.name}</strong>
                <p>{[n.team?.name, n.source === "judges" ? tx("решение судей") : null, n.value].filter(Boolean).join(" · ")}</p>
                {n.bonus && <p>{n.bonus}</p>}
              </div>
            </article>
          ))}
        </section>
      )}

      {rest.length > 0 && (
        <section className="nx-others" aria-label={tx("Остальные места")}>
          {rest.map((x) => (
            <Link key={x.team.id} href={`/teams/${encodeURIComponent(x.team.tag)}`}>
              <b>{x.place}</b>
              <Pic src={x.team.logo_url} name={x.team.tag} cls="nx-tlogo" />
              <div>
                <strong>{x.team.name}</strong>
                <small>{x.note}</small>
              </div>
            </Link>
          ))}
        </section>
      )}

      <dl className="nx-totals" aria-label={tx("Турнир в цифрах")}>
        {(
          [
            [totals.teams, "команда", "команды", "команд"],
            [totals.matches, "матч", "матча", "матчей"],
            [totals.maps, "карта", "карты", "карт"],
            [totals.rounds, "раунд", "раунда", "раундов"],
            [totals.kills, "убийство", "убийства", "убийств"],
          ] as const
        ).map(([v, one, few, many]) => (
          <div key={many}>
            <dt>{tx.plural(v, one, few, many)}</dt>
            <dd>{v.toLocaleString("ru-RU")}</dd>
          </div>
        ))}
      </dl>

      {recordMatches.length > 0 && <CupPosters matches={recordMatches} stage={(m) => records.filter((r) => r.h.match.id === m.id).map((r) => r.label).join(" · ")} images={images} t={tx} />}
      <SocialDownloads base={imageBase} title={tx("Картинка итогов")} text={tx("Пьедестал, MVP и лидеры — для поста, сторис или превью ссылки.")} />
    </div>
  );
}
