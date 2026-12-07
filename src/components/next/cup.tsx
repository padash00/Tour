import Link from "next/link";
import { cn } from "@/components/ds";
import { BracketHover } from "@/components/competition/bracket-hover";
import { THIRD_PLACE_TITLE, hasPlayIn, roundTitle } from "@/lib/bracket";
import { formatDateTime } from "@/lib/format";
import type { T } from "@/lib/i18n/core";
import { mapLabel } from "@/lib/maps";
import type { MatchWithTeams } from "@/lib/matches";
import type { Team } from "@/lib/types";

/* Матчи турнира афишами, сетка с финалом посередине и регламент — новая версия. Данные те же, что у прежней. */

function Logo({ team }: { team: Team | null }) {
  // eslint-disable-next-line @next/next/no-img-element -- логотип команды
  return team?.logo_url ? <img src={team.logo_url} alt="" className="nx-tlogo" loading="lazy" /> : <span className="nx-tlogo">{team?.tag.slice(0, 4).toUpperCase() ?? "?"}</span>;
}

/** Счёт для показа: в BO1 — раунды карты (13:7 говорит больше, чем 1:0), в серии — карты */
export function shownScore(m: MatchWithTeams): [number, number] {
  const map = m.best_of === 1 && !m.is_walkover ? m.live_maps?.find((x) => x.status !== "pending") : null;
  return map ? [map.team1_score, map.team2_score] : [m.team1_score, m.team2_score];
}

const STATUS = (m: MatchWithTeams, t: T) => (m.status === "live" ? t("Идёт") : m.status === "veto" ? t("Выбор карт") : m.status === "ready" ? t("Сервер готов") : null);

// ───────────────────────── афиши

export function CupPosters({ matches, stage, images, lead = false, t }: { matches: MatchWithTeams[]; stage: (m: MatchWithTeams) => string; images: Record<string, string>; /** первый матч — крупно, на всю ширину */ lead?: boolean; t: T }) {
  return (
    <div className="nx-part nx-ties">
      {matches.map((m, i) => {
        const played = m.status === "live" || m.status === "finished";
        const [a, b] = shownScore(m);
        const maps = (m.live_maps ?? []).filter((x) => x.status !== "pending").sort((x, y) => x.map_number - y.map_number);
        const photo = maps.map((x) => images[x.map_name]).find(Boolean);
        const won = (id: string | null) => m.status === "finished" && !!id && m.winner_id === id;
        const now = STATUS(m, t);
        const when = m.status === "finished" ? m.finished_at : m.scheduled_at;
        const side = (team: Team | null, id: string | null) => (
          <span className={cn("nx-tie-side", m.status === "finished" && !won(id) && "nx-tie-out")}>
            <Logo team={team} />
            <strong>{team?.name ?? "TBD"}</strong>
          </span>
        );
        return (
          <Link key={m.id} href={`/matches/${m.id}`} className={cn("nx-tie", lead && i === 0 && "nx-tie-lead", m.status === "live" && "nx-tie-live")}>
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
              <img src={photo} alt="" loading="lazy" className="nx-tie-photo" />
            )}
            <span className="nx-tie-top">
              <b>{stage(m)}</b>
              <span>{[`BO${m.best_of}`, when && formatDateTime(when, t.lang)].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="nx-tie-main">
              {side(m.team1, m.team1_id)}
              <span className="nx-tie-score">
                {played ? (
                  <b>
                    <i className={cn(won(m.team1_id) && "on")}>{a}</i>:<i className={cn(won(m.team2_id) && "on")}>{b}</i>
                  </b>
                ) : (
                  <b>VS</b>
                )}
              </span>
              {side(m.team2, m.team2_id)}
            </span>
            <span className="nx-tie-maps">
              {now && <em>{now}</em>}
              {m.is_walkover ? t("Техническая победа") : maps.map((x) => (m.best_of === 1 ? mapLabel(x.map_name) : `${mapLabel(x.map_name)} ${x.team1_score}:${x.team2_score}`)).join(" · ")}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

// ───────────────────────── сетка

/** Место в сетке: команды, счёт. data-node и data-team нужны подсветке пути команды */
function Node({ m, hints, t }: { m: MatchWithTeams; hints: Map<string, string>; t: T }) {
  const bye = m.is_walkover && (!m.team1_id || !m.team2_id);
  const played = m.status === "live" || m.status === "finished";
  const score = shownScore(m);
  const now = STATUS(m, t);
  return (
    <Link href={`/matches/${m.id}`} data-node="" className={cn("nx-bn", m.status === "live" && "nx-bn-live")} title={t("Матч {n}", { n: m.number })}>
      {now && <em>{now}</em>}
      {([1, 2] as const).map((n) => {
        const team = n === 1 ? m.team1 : m.team2;
        const won = m.status === "finished" && !!team && m.winner_id === team.id;
        return (
          <span key={n} data-team={team?.id} className={cn("nx-bn-team", won && "nx-bn-won", m.status === "finished" && !won && "nx-bn-out")}>
            {team ? <Logo team={team} /> : <i aria-hidden />}
            <strong>{team?.name ?? (bye ? t("без соперника") : (hints.get(`${m.id}:${n}`) ?? "—"))}</strong>
            {played && !bye && <b>{score[n - 1]}</b>}
          </span>
        );
      })}
    </Link>
  );
}

type Draw = { left: MatchWithTeams; right: MatchWithTeams; final: MatchWithTeams; third: MatchWithTeams | null; before: MatchWithTeams[]; main: MatchWithTeams[]; rounds: number[]; total: number; playIn: boolean };

/** Сетку с финалом посередине можно собрать только для олимпийской системы на 8 или 16 команд; остальное рисует прежний вид */
export function centeredDraw(matches: MatchWithTeams[]): Draw | null {
  if (matches.some((m) => m.bracket === "lower" || m.bracket === "grand_final")) return null;
  const upper = matches.filter((m) => m.bracket === "upper");
  const playIn = hasPlayIn(upper);
  const main = playIn ? upper.filter((m) => m.round > 1) : upper;
  const rounds = [...new Set(main.map((m) => m.round))].sort((a, b) => a - b);
  if (rounds.length < 3 || rounds.length > 4) return null;
  const last = main.filter((m) => m.round === rounds.at(-1));
  const semis = main.filter((m) => m.winner_to_match === last[0]?.id).sort((a, b) => a.position - b.position);
  if (last.length !== 1 || semis.length !== 2) return null;
  return { final: last[0], left: semis[0], right: semis[1], third: matches.find((m) => m.bracket === "third_place") ?? null, before: playIn ? upper.filter((m) => m.round === 1 && m.team1_id && m.team2_id) : [], main, rounds, total: rounds.at(-1)!, playIn };
}

export function CupBracket({ draw, t }: { draw: Draw; t: T }) {
  const { left, right, final, third, before, main, rounds, total, playIn } = draw;
  const hints = new Map<string, string>();
  for (const f of [...before, ...main]) {
    if (f.winner_to_match && f.winner_to_slot) hints.set(`${f.winner_to_match}:${f.winner_to_slot}`, t("победитель матча {n}", { n: f.number }));
    if (f.loser_to_match && f.loser_to_slot) hints.set(`${f.loser_to_match}:${f.loser_to_slot}`, t("проигравший матча {n}", { n: f.number }));
  }
  const name = (r: number) => roundTitle("upper", r, total, 0, t, playIn);
  // ветка: матчи, из которых пришли сюда, и сам матч; правая половина зеркальна
  const branch = (m: MatchWithTeams) => {
    const from = main.filter((x) => x.winner_to_match === m.id).sort((a, b) => a.position - b.position);
    return (
      <div className="nx-br" key={m.id}>
        {from.length > 0 && <div className={cn("nx-br-from", from.length === 2 && "nx-br-two")}>{from.map(branch)}</div>}
        <div className="nx-br-node">
          <Node m={m} hints={hints} t={t} />
        </div>
      </div>
    );
  };
  const champion = final.status === "finished" ? (final.winner_id === final.team1_id ? final.team1 : final.team2) : null;
  const heads = rounds.slice(0, -1).map(name);
  return (
    <BracketHover>
      <div className="nx-part nx-cupbr" style={{ "--cols": heads.length * 2 + 1 } as React.CSSProperties}>
        {before.length > 0 && (
          <div className="nx-br-before">
            <h3>{t("Отборочные")}</h3>
            {before.map((m) => (
              <Node key={m.id} m={m} hints={hints} t={t} />
            ))}
          </div>
        )}
        <div className="nx-br-heads" aria-hidden>
          {[...heads, name(total), ...[...heads].reverse()].map((h, i) => (
            <span key={i} className={cn(i === heads.length && "nx-now")}>
              {h}
            </span>
          ))}
        </div>
        <div className="nx-br-body">
          <div className="nx-br-half">{branch(left)}</div>
          <div className="nx-br-mid">
            {champion ? (
              <Link href={`/teams/${encodeURIComponent(champion.tag)}`} className="nx-br-champ" data-team={champion.id}>
                <Logo team={champion} />
                <span>{t("Чемпион")}</span>
                <strong>{champion.name}</strong>
              </Link>
            ) : (
              <p className="nx-br-champ">
                <strong>{name(total)}</strong>
              </p>
            )}
            <Node m={final} hints={hints} t={t} />
            {third && (
              <div className="nx-br-third">
                <h3>{t(THIRD_PLACE_TITLE)}</h3>
                <Node m={third} hints={hints} t={t} />
              </div>
            )}
          </div>
          <div className="nx-br-half nx-br-right">{branch(right)}</div>
        </div>
      </div>
    </BracketHover>
  );
}

// ───────────────────────── как выбирали карты

export function VetoStrip({ steps, images, t }: { steps: { id: string; map: string; taken: boolean; text: string }[]; images: Record<string, string>; t: T }) {
  if (!steps.length) return null;
  return (
    <section className="nx-part">
      <div className="nx-over-title">
        <h2>{t("Как выбирали карты")}</h2>
      </div>
      <ol className="nx-pool nx-veto">
        {steps.map((s) => (
          <li key={s.id} className={cn(s.taken && "nx-taken")}>
            {images[s.map] && (
              // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
              <img src={images[s.map]} alt="" loading="lazy" />
            )}
            <strong>
              {mapLabel(s.map)}
              <small>{s.text}</small>
            </strong>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ───────────────────────── регламент

type Chapter = { n: string; title: string; lines: string[] };

/** Текст регламента пишут сплошняком: «1. ОБЩИЕ ПОЛОЖЕНИЯ», «1.1. …», «— …». Разбираем на главы и пункты, слова не меняем */
function parseRules(text: string) {
  const intro: string[] = [];
  const chapters: Chapter[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const head = line.match(/^(\d{1,2})\.\s+(\D.*)$/);
    if (head && head[2] === head[2].toUpperCase() && head[2].length < 90) chapters.push({ n: head[1], title: head[2].charAt(0) + head[2].slice(1).toLowerCase(), lines: [] });
    else (chapters.at(-1)?.lines ?? intro).push(line);
  }
  return { intro, chapters };
}

export function CupRules({ text, t }: { text: string; t: T }) {
  const { intro, chapters } = parseRules(text);
  if (!chapters.length) return <div className="nx-part nx-panel prose-f16">{text}</div>;
  const facts = intro.map((x) => x.match(/^([^:]{3,60}):\s+(.+)$/)).filter((x) => !!x);
  const plain = intro.filter((x) => !/^([^:]{3,60}):\s+(.+)$/.test(x));
  return (
    <div className="nx-part nx-rules">
      <nav aria-label={t("Правила")}>
        {chapters.map((c) => (
          <a key={c.n} href={`#rule-${c.n}`}>
            <b>{c.n}</b>
            {c.title}
          </a>
        ))}
      </nav>
      <div>
        {intro.length > 0 && (
          <header>
            {plain.map((x, i) => (
              <p key={i}>{x}</p>
            ))}
            <dl>
              {facts.map((f) => (
                <div key={f[1]}>
                  <dt>{f[1]}</dt>
                  <dd>{f[2]}</dd>
                </div>
              ))}
            </dl>
          </header>
        )}
        {chapters.map((c) => (
          <section key={c.n} id={`rule-${c.n}`}>
            <h2>
              <b>{c.n}</b>
              {c.title}
            </h2>
            {c.lines.map((line, i) => {
              const p = line.match(/^(\d{1,2}(?:\.\d{1,2})+)\.?\s+(.+)$/);
              if (p)
                return (
                  <p key={i} className="nx-rule">
                    <b>{p[1]}</b>
                    <span>{p[2]}</span>
                  </p>
                );
              const li = line.match(/^[—–•-]\s*(.+)$/);
              return (
                <p key={i} className={cn("nx-rule-sub", li && "nx-rule-li")}>
                  {li ? li[1] : line}
                </p>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
