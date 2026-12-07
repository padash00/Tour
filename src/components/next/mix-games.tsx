import Link from "next/link";
import { EmptyState, buttonClass, cn } from "@/components/ds";
import type { Who } from "@/components/twenty/tabs";
import { formatDate, formatTime } from "@/lib/format";
import type { T } from "@/lib/i18n/core";
import { mapLabel } from "@/lib/maps";
import { MIX_GAMES_SHOWN, type MixGame, type MixTeam } from "@/lib/twenty";

/* Вкладка «Игры» новой версии: вечер — панель, матч — афиша: составы лицами по бокам, счёт на фото карты посередине. */

function Face({ src, name }: { src: string | null; name: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
  return src ? <img src={src.replace(/_medium\.jpg$/, "_full.jpg")} alt="" loading="lazy" /> : <span className="nx-g-letter">{name.slice(0, 1).toUpperCase()}</span>;
}

function Side({ team, won, best, who, t }: { team: MixTeam; won: boolean; /** лучший по убийствам за матч */ best: string | null; who: Who; t: T }) {
  return (
    <div className={cn("nx-g-side", won && "nx-g-won")}>
      <h4>
        <span>{team.name}</span>
        {won && <em>{t("Победа")}</em>}
      </h4>
      <ul>
        {team.players.map((p) => {
          const { nickname, avatar_url } = who(p.steam_id, p.name);
          return (
            <li key={p.steam_id} className={cn(p.steam_id === best && "nx-g-best")}>
              <Link href={`/players/${p.steam_id}`} title={p.steam_id === best ? `${nickname}: ${t("больше всех убийств в матче")}` : nickname}>
                <Face src={avatar_url} name={nickname} />
                <strong>{nickname}</strong>
                <b>
                  {p.kills}
                  <small>–{p.deaths}</small>
                </b>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Матч афишей: составы по бокам, счёт на фото карты */
export function Poster({ g, who, images, t }: { g: MixGame; who: Who; images: Record<string, string>; t: T }) {
  const top = [...g.teams[0].players, ...g.teams[1].players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)[0];
  const photo = g.maps.map((m) => images[m.map]).find(Boolean);
  return (
    <article className="nx-game">
      <Side team={g.teams[0]} won={g.winner === 1} best={top?.steam_id ?? null} who={who} t={t} />
      <Link href={`/lobbies/games/${g.id}`} className="nx-g-mid" aria-label={`${t("Статистика матча")}: ${g.teams[0].name} ${g.score[0]}:${g.score[1]} ${g.teams[1].name}`}>
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
          <img src={photo} alt="" loading="lazy" />
        )}
        <span>{g.finished_at ? formatTime(g.finished_at, t.lang) : ""}</span>
        <b>
          <i className={cn(g.winner === 1 && "on")}>{g.score[0]}</i>:<i className={cn(g.winner === 2 && "on")}>{g.score[1]}</i>
        </b>
        <ul>
          {g.maps.map((m, i) => (
            <li key={i}>
              {mapLabel(m.map)}{" "}
              <strong>
                {m.team1_score}:{m.team2_score}
              </strong>
            </li>
          ))}
        </ul>
        <span className="nx-g-more">{t("Статистика матча")}</span>
      </Link>
      <Side team={g.teams[1]} won={g.winner === 2} best={top?.steam_id ?? null} who={who} t={t} />
    </article>
  );
}

/** Кто за вечер сделал больше всех убийств — по тем же цифрам, что показаны в афишах */
function leaderOf(list: MixGame[]) {
  const sum = new Map<string, { steam_id: string; name: string | null; kills: number; deaths: number }>();
  for (const p of list.flatMap((g) => g.teams.flatMap((x) => x.players))) {
    const s = sum.get(p.steam_id) ?? sum.set(p.steam_id, { steam_id: p.steam_id, name: p.name, kills: 0, deaths: 0 }).get(p.steam_id)!;
    s.kills += p.kills;
    s.deaths += p.deaths;
  }
  return [...sum.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)[0] ?? null;
}

export function MixGames({ games, total, who, images, evening, t }: { games: MixGame[]; total: number; who: Who; images: Record<string, string>; /** страница одного вечера: ссылка на его рейтинг не нужна */ evening: boolean; t: T }) {
  if (!games.length) return <EmptyState title={t("Игр пока нет")} text={t("Здесь появятся сыгранные матчи: кто с кем играл и с каким счётом.")} />;
  // вечер — день и лобби; игры уже идут от свежей к старой
  const nights = new Map<string, MixGame[]>();
  for (const g of games) {
    const key = `${g.day}|${g.code ?? ""}`;
    (nights.get(key) ?? nights.set(key, []).get(key)!).push(g);
  }
  return (
    <div className="nx-part nx-nights">
      {total > games.length && <p className="nx-note">{t("Показаны последние {n} из {m}", { n: MIX_GAMES_SHOWN, m: total })}</p>}
      {[...nights].map(([key, list]) => {
        const { day, code } = list[0];
        const lead = leaderOf(list);
        const p = lead && who(lead.steam_id, lead.name);
        return (
          <section key={key} className="nx-night" aria-label={formatDate(day, t.lang)}>
            <header>
              <div>
                <h3>{formatDate(day, t.lang)}</h3>
                <p>
                  {code ? `${t("Лобби")} #${code}` : t("Отдельные игры на банк")} · {t("матчей: {n}", { n: list.length })}
                </p>
              </div>
              {lead && p && (
                <Link href={`/players/${lead.steam_id}`} className="nx-lead">
                  <Face src={p.avatar_url} name={p.nickname} />
                  <span>
                    <small>{t("Больше всех убийств за вечер")}</small>
                    <strong>{p.nickname}</strong>
                  </span>
                  <b>{lead.kills}</b>
                </Link>
              )}
              {code && !evening && (
                <Link href={`/twenty?lobby=${code}`} className={buttonClass("secondary", "md")}>
                  {t("Рейтинг вечера")}
                </Link>
              )}
            </header>
            {list.map((g) => (
              <Poster key={g.id} g={g} who={who} images={images} t={t} />
            ))}
          </section>
        );
      })}
    </div>
  );
}
