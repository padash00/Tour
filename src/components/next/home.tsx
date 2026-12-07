import Link from "next/link";
import { Crown, Plus } from "lucide-react";
import { unstable_cache } from "next/cache";
import type { HomeMatch } from "@/components/public/home";
import { buttonClass, cn } from "@/components/ds";
import { money } from "@/components/twenty/money";
import { seasonLabel } from "@/components/twenty/season";
import { loadGather } from "@/lib/gather";
import { levelTitle, type Level } from "@/lib/gather-core";
import { intlLocale } from "@/lib/i18n/core";
import { getLang, getT } from "@/lib/i18n/server";
import { db } from "@/lib/supabase";
import { SEASON_PRIZES, currentSeason, eveningsOf, loadTwentyData, mixGames, seasonMinMaps } from "@/lib/twenty";
import { NOMINATIONS, ROLES, buildTwenty } from "@/lib/twenty-core";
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
    const rows = twenty.rows.map((r) => ({ ...who(r.steam_id, r.name), rating: r.rating, maps: r.maps, adr: r.adr, role: r.role }));
    const last = eveningsOf(data.games)[0] ?? null;
    return {
      season,
      need: seasonMinMaps(season),
      top: rows.slice(0, 5),
      race: [...rows].sort((a, b) => b.maps - a.maps || b.rating - a.rating).slice(0, 6),
      nominations: twenty.nominations.slice(0, 8).map((n) => ({ key: n.key, value: n.value, ...who(n.steam_id, n.name) })),
      evening: last ? { at: last.finished_at, matches: last.matches, games: mixGames(data, { code: last.code }).slice(0, 4).map((g) => ({ id: g.id, winner: g.winner, score: g.score, names: [g.teams[0].name, g.teams[1].name] })) } : null,
    };
  },
  ["next-home-mix", "v2"],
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

export async function NextHome({ live }: { live: HomeMatch[] }) {
  const [t, lang, mix, gather] = await Promise.all([getT(), getLang(), mixSummary().catch(() => null), currentGather().catch(() => null)]);
  const day = (iso: string) => new Intl.DateTimeFormat(intlLocale(lang), { day: "numeric", month: "long", timeZone: "Asia/Almaty" }).format(new Date(iso));

  return (
    <div className="nx-home">
      <h1 className="sr-only">{t("F16 Arena — главная")}</h1>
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

        {gather ? (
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
        ) : (
          <section className="nx-panel nx-dark nx-empty">
            <div>
              <h2>{t("Сбора на микс пока нет")}</h2>
              <p>{t("Когда организатор откроет запись, список появится здесь. Сыграть можно и сейчас: создайте лобби и позовите друзей.")}</p>
            </div>
            <div className="nx-actions">
              <Link href="/lobbies" className={buttonClass("primary", "lg")}>
                {t("Создать лобби")}
              </Link>
              <Link href="/tg" className="nx-ghost">
                {t("Telegram-чат")}
              </Link>
            </div>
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

        <section className="nx-panel">
          <header>
            <h2>{t("Призы сезона")}</h2>
          </header>
          {SEASON_PRIZES.map((sum, i) => (
            <div key={sum} className="nx-line">
              <span>{t("{n} место", { n: i + 1 })}</span>
              <b>{money(sum, t)}</b>
            </div>
          ))}
        </section>

        {mix?.evening && (
          <section className="nx-panel">
            <header>
              <h2>{t("Последний микс, {day}", { day: day(mix.evening.at) })}</h2>
            </header>
            {mix.evening.games.map((g) => (
              <Link key={g.id} href={`/lobbies/games/${g.id}`} className="nx-line">
                <span>
                  <strong className={g.winner === 2 ? "nx-lost" : undefined}>{g.names[0]}</strong>
                  <br />
                  <strong className={g.winner === 1 ? "nx-lost" : undefined}>{g.names[1]}</strong>
                </span>
                <b>
                  {g.score[0]}:{g.score[1]}
                </b>
              </Link>
            ))}
            <Link href="/twenty?tab=games" className={buttonClass("secondary", "sm", "mt-3")}>
              {t("Все игры")}
            </Link>
          </section>
        )}
      </div>
    </div>
  );
}
