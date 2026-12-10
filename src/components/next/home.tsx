import { ClipGrid } from "@/components/clips/clips";
import { clipsOfGame } from "@/lib/allstar";
import { formatDateTime } from "@/lib/format";
import type { Tournament } from "@/lib/types";
import { Poster } from "./mix-games";
import Link from "next/link";
import { Crown, Plus } from "lucide-react";
import { unstable_cache } from "next/cache";
import type { HomeMatch } from "@/components/public/home";
import { Status, buttonClass, cn, tournamentStatus } from "@/components/ds";
import { money } from "@/components/twenty/money";
import { seasonLabel } from "@/components/twenty/season";
import { loadGather } from "@/lib/gather";
import { levelTitle, type Level } from "@/lib/gather-core";
import { intlLocale } from "@/lib/i18n/core";
import { getLang, getT } from "@/lib/i18n/server";
import { db } from "@/lib/supabase";
import { currentSeason, eveningsOf, loadTwentyData, mixGames, seasonMinMaps } from "@/lib/twenty";
import { NOMINATIONS, ROLES, buildTwenty } from "@/lib/twenty-core";
import { cupTeams } from "@/lib/cup-core";
import { listOpenLobbies } from "@/lib/lobby";
import { getMapImages } from "@/lib/settings";
import { HomeBanner } from "./banner";
import { NewsSlider } from "./news-slider";
import { NEWS_TAGS, listNews } from "@/lib/news";
import { PlayerCard } from "./player-card";

/*
 * Главная новой версии — рабочая страница вокруг микса: сбор или идущие матчи, лучшие сезона, гонка до зачёта,
 * призы и последний вечер. Одинакова для гостя и игрока, все цифры — из тех же источников, что у страницы «Микс».
 */

const LEVEL_ORDER: Level[] = ["cap", "S", "A", "B", "C"];

/** Всё, что главной нужно от микса, одним лёгким куском. В кэше 2 минуты, как и сам рейтинг */
const mixSummary = unstable_cache(
  async () => {
    const data = await loadTwentyData();
    const season = currentSeason();
    const twenty = buildTwenty(data.games, data.stats, { season, fixed: data.fixed });
    const who = (steam_id: string, name: string | null) => ({ steam_id, nickname: data.players[steam_id]?.nickname ?? name ?? "—", avatar_url: data.players[steam_id]?.avatar_url ?? null });
    const rows = twenty.rows.map((r) => ({ ...who(r.steam_id, r.name), rating: r.rating, maps: r.maps, adr: r.adr, role: r.role, qualified: r.qualified }));
    const last = eveningsOf(data.games)[0] ?? null;
    return {
      season,
      need: seasonMinMaps(season),
      top: rows.slice(0, 5),
      race: [...rows].sort((a, b) => b.maps - a.maps || b.rating - a.rating).slice(0, 8),
      nominations: twenty.nominations.slice(0, 8).map((n) => ({ key: n.key, value: n.value, ...who(n.steam_id, n.name) })),
      evening: last ? { at: last.finished_at, code: last.code, matches: last.matches, games: mixGames(data, { code: last.code }).slice(0, 3).map((g) => ({ ...g, teams: g.teams.map((x) => ({ ...x, players: x.players.map((p) => ({ ...p, ...who(p.steam_id, p.name) })) })) })) } : null,
    };
  },
  ["next-home-mix", "v4"],
  { revalidate: 120 },
);

/** Идущий сбор: последний открытый или закрытый список не старше трёх дней */
async function currentGather() {
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const { data } = await db().from("gathers").select("id").in("status", ["open", "locked"]).gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const g = data ? await loadGather(data.id) : null;
  if (!g) return null;
  const ids = g.entries.map((e) => e.player_id).filter((v): v is string => !!v);
  const { data: players } = ids.length ? await db().from("players").select("id, avatar_url").in("id", ids) : { data: [] };
  return { ...g, faces: new Map((players ?? []).map((p) => [p.id, p.avatar_url])) };
}

function Face({ src, name }: { src: string | null | undefined; name: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
  return src ? <img src={src} alt="" className="nx-face" loading="lazy" /> : <span className="nx-face">{name.slice(0, 1).toUpperCase()}</span>;
}

export async function NextHome({ live, featured, approved }: { live: HomeMatch[]; /** главный турнир: идёт, набирает команды или последний сыгранный */ featured: Tournament | null; approved: number }) {
  const [t, lang, mix, gather, lobbies, images, news] = await Promise.all([getT(), getLang(), mixSummary().catch(() => null), currentGather().catch(() => null), listOpenLobbies().catch(() => []), getMapImages(), listNews(8).catch(() => [])]);
  // микс, который набирает или играет; комнаты отдельных матчей большого лобби сюда не входят
  const open = lobbies.filter((l) => (l.settings.pot || cupTeams(l.settings.players) > 0) && !l.settings.cup_of);
  const lobby = open.find((l) => l.status === "waiting") ?? open[0] ?? null;
  const photo = images[lobby?.game?.map ?? lobby?.settings.maps[0] ?? "de_ancient"] ?? Object.values(images)[0] ?? null;
  const faces = new Map((mix?.evening?.games ?? []).flatMap((g) => g.teams.flatMap((x) => x.players.map((p) => [p.steam_id, { nickname: p.nickname, avatar_url: p.avatar_url }] as const))));
  const clips = (await Promise.all((mix?.evening?.games ?? []).slice(0, 2).map((g) => clipsOfGame({ lobbyGameId: g.id }).catch(() => [])))).flat();
  const day = (iso: string) => new Intl.DateTimeFormat(intlLocale(lang), { day: "numeric", month: "long", timeZone: "Asia/Almaty" }).format(new Date(iso));

  return (
    <div className="nx-home">
      <h1 className="sr-only">{t("F16 Arena — главная")}</h1>
      {news.length > 0 && (
        <NewsSlider
          slides={news.map((n, i) => ({
            id: n.id,
            title: n.title,
            // весь текст одной строкой: пункты списка через «·», карточка обрежет до трёх строк
            text: n.body
              .replace(/:\s*\n\s*[•\-–]\s+/g, ": ")
              .replace(/[;.]?\s*\n\s*[•\-–]\s+/g, " · ")
              .replace(/\s*\n+\s*/g, " "),
            tag: NEWS_TAGS[n.tag] ?? NEWS_TAGS.site,
            date: day(n.published_at),
            // без своего снимка — фото карты из пула, по кругу
            image: n.images?.[0] ?? Object.values(images)[i % Math.max(1, Object.keys(images).length)] ?? null,
          }))}
        />
      )}
      <HomeBanner lobby={lobby} season={mix?.season ?? currentSeason()} image={photo} quiet={gather?.info.status === "open"} leaders={mix?.top.filter((p) => p.qualified).slice(0, 3)} t={t} />
      <div className="nx-col">
        {live.length > 0 && (
          <section className="nx-panel nx-dark">
            <header>
              <h2>
                <span className="nx-dot" /> {t("Матчи идут")}
              </h2>
            </header>
            <div className="nx-live">
              {live.slice(0, 4).map((m) => (
                <Link key={m.id} href={`/matches/${m.id}`}>
                  <span>{m.team1?.name ?? "—"}</span>
                  <b>
                    {m.team1_score ?? 0}:{m.team2_score ?? 0}
                  </b>
                  <span>{m.team2?.name ?? "—"}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {gather && (
          <section className="nx-panel nx-dark nx-gather">
            <header>
              <div>
                <h2>{gather.info.title}</h2>
                <p>{[gather.info.starts_text, gather.info.fee > 0 && t("взнос {sum}", { sum: money(gather.info.fee, t) })].filter(Boolean).join(" · ")}</p>
              </div>
              <b className="nx-count">{t("{n} из {total}", { n: gather.layout.filled, total: gather.layout.total })}</b>
            </header>
            {LEVEL_ORDER.map((l) => (
              <div key={l} className="nx-level">
                <span className={`nx-badge nx-badge-${l}`}>{l === "cap" ? <Crown className="size-4" /> : l}</span>
                <strong>{t(levelTitle(l))}</strong>
                <ul style={{ gridTemplateColumns: `repeat(${gather.layout.main[l].length}, minmax(0, 1fr))` }}>
                  {gather.layout.main[l].map((e, i) => {
                    // имя из Telegram на сайте не показываем: только ник тех, кто привязал профиль
                    const name = e?.nickname ?? t("Игрок");
                    return e ? (
                      <li key={e.id} title={name}>
                        <Face src={e.player_id ? gather.faces.get(e.player_id) : null} name={name} />
                        <span>{name}</span>
                      </li>
                    ) : (
                      <li key={`free-${i}`} className="nx-free" title={t("Свободное место")}>
                        <Plus className="size-4" />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            <footer>
              {gather.info.status === "open" ? (
                <Link href="/tg" className={buttonClass("primary", "md")}>
                  {t("Записаться в Telegram")}
                </Link>
              ) : (
                <span className="nx-note">{t("Запись закрыта, скоро начинаем")}</span>
              )}
            </footer>
          </section>
        )}

        {mix && mix.top.length > 0 && (
          <section>
            <div className="nx-title">
              <h2>{t("Лучшие в сезоне: {season}", { season: seasonLabel(mix.season, t) })}</h2>
              <Link href="/twenty" className={buttonClass("secondary", "sm")}>
                {t("Весь рейтинг")}
              </Link>
            </div>
            <div className="nx-cards">
              {mix.top.map((p, i) => (
                <PlayerCard key={p.steam_id} p={{ ...p, role: p.role ? t(ROLES[p.role].label) : null }} place={i} labels={{ adr: "ADR", maps: t("карт") }} />
              ))}
            </div>
          </section>
        )}

        {mix && mix.nominations.length > 0 && (
          <section className="nx-noms">
            {mix.nominations.map((n) => (
              <Link key={n.key} href={`/players/${n.steam_id}`} className="nx-panel" title={t(NOMINATIONS[n.key].hint)}>
                <span>{t(NOMINATIONS[n.key].label)}</span>
                <b>{n.value}</b>
                <span className="nx-who">
                  <Face src={n.avatar_url} name={n.nickname} />
                  <strong>{n.nickname}</strong>
                </span>
              </Link>
            ))}
          </section>
        )}
      </div>

      <div className="nx-col">
        {mix && mix.race.length > 0 && (
          <section className="nx-panel">
            <header>
              <h2>{t("Гонка до зачёта")}</h2>
              <span>{t("{n} карт", { n: mix.need })}</span>
            </header>
            {mix.race.map((p) => (
              <Link key={p.steam_id} href={`/players/${p.steam_id}`} className={cn("nx-race", p.maps >= mix.need && "nx-done")}>
                <span className="nx-who">
                  <Face src={p.avatar_url} name={p.nickname} />
                  <strong>{p.nickname}</strong>
                </span>
                <b>{p.maps}</b>
                <i style={{ gridTemplateColumns: `repeat(${mix.need}, 1fr)` }} aria-hidden>
                  {Array.from({ length: mix.need }, (_, k) => (
                    <u key={k} className={k < p.maps ? "on" : undefined} />
                  ))}
                </i>
              </Link>
            ))}
            <p className="nx-note">{t("Призы получают те, кто сыграл за месяц от {n} карт.", { n: mix.need })}</p>
          </section>
        )}
      </div>

      {mix?.evening && (
        <section className="nx-home-wide">
          <div className="nx-title">
            <h2>{t("Последний микс, {day}", { day: day(mix.evening.at) })}</h2>
            <Link href="/twenty?tab=games" className={buttonClass("secondary", "sm")}>
              {t("Все игры")}
            </Link>
          </div>
          {mix.evening.games.map((g) => (
            <Poster key={g.id} g={{ ...g, teams: [g.teams[0], g.teams[1]] }} who={(id, name) => faces.get(id) ?? { nickname: name ?? id, avatar_url: null }} images={images} t={t} />
          ))}
        </section>
      )}

      {clips.length > 0 && (
        <section className="nx-home-wide">
          <div className="nx-title">
            <h2>{t("Хайлайты вечера")}</h2>
          </div>
          <ClipGrid clips={clips.slice(0, 4)} where="matchResults" showPlayer />
        </section>
      )}

      {featured && (
        <section className="nx-home-wide">
          <div className="nx-title">
            <h2>{featured.status === "finished" ? t("Последний турнир") : t("Турнир")}</h2>
            <Link href="/tournaments" className={buttonClass("secondary", "sm")}>
              {t("Все турниры")}
            </Link>
          </div>
          <div className="nx-cups">
            <Link href={`/tournaments/${featured.slug}`} className="nx-cup-card">
              {featured.cover_url && (
                // eslint-disable-next-line @next/next/no-img-element -- обложка турнира
                <img src={featured.cover_url} alt="" />
              )}
              <Status info={tournamentStatus[featured.status]} size="sm" />
              <div>
                <div>
                  <h2>{featured.name}</h2>
                  <p>{[featured.is_lan ? "LAN" : t("Онлайн"), featured.location].filter(Boolean).join(" · ")}</p>
                  <dl>
                    {featured.starts_at && (
                      <div>
                        <dt>{t("Начало")}</dt>
                        <dd>{formatDateTime(featured.starts_at, lang)}</dd>
                      </div>
                    )}
                    <div>
                      <dt>{t("Команды")}</dt>
                      <dd>
                        {approved}/{featured.max_teams}
                      </dd>
                    </div>
                  </dl>
                </div>
                <span className={buttonClass("secondary", "md")}>{t("Открыть")}</span>
              </div>
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
