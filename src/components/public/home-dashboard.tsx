import Link from "next/link";
import { Gem, Play, Trophy, Users } from "lucide-react";
import { Avatar, cn } from "@/components/ds";
import { ratingTone, Trend } from "@/components/twenty/bits";
import { money } from "@/components/twenty/money";
import { seasonDaysLeft, seasonLabel } from "@/components/twenty/season";
import { intlLocale } from "@/lib/i18n/core";
import { getT } from "@/lib/i18n/server";
import { listOpenLobbies } from "@/lib/lobby";
import { mapLabel } from "@/lib/maps";
import { isPremium } from "@/lib/premium";
import { SEASON_PRIZES, currentSeason, getTwentyProfile, seasonMinMaps, twentySeasonTop } from "@/lib/twenty";
import type { Player, Tournament } from "@/lib/types";
import { getClubFeed } from "@/lib/club-feed";
import { ClubFeed } from "./club-feed";
import { DayStreak } from "@/components/twenty/bits";

/*
 * Главная вошедшего игрока — «пульт»: сезон Микса, свой статус одной строкой, три больших входа в игру,
 * справа — кто играет прямо сейчас и первые места сезона. Гость видит обычную главную с турнирами.
 */

const CHIP = "inline-flex min-h-9 items-center gap-2 rounded-control border border-line-subtle bg-surface-2 px-3 py-1.5 text-[13.5px] font-semibold text-fg";
const CHIP_LABEL = "text-[10.5px] font-bold uppercase tracking-[0.12em] text-fg-3";

function Mode({ href, icon, title, text, tone, image }: { href: string; icon: React.ReactNode; title: string; text: string; tone: string; image?: string }) {
  return (
    <Link href={href} className="group relative flex min-h-[260px] flex-1 flex-col justify-end overflow-hidden rounded-surface border border-line-subtle bg-surface-2 transition-[border-color,transform,box-shadow] duration-[var(--dur-hover)] hover:-translate-y-1 hover:border-line-strong hover:shadow-[0_18px_40px_-18px_var(--tone)]" style={{ "--tone": tone } as React.CSSProperties}>
      {/* eslint-disable-next-line @next/next/no-img-element -- снимок карты из настроек сайта */}
      {image && <img src={image} alt="" aria-hidden className="absolute inset-0 size-full object-cover opacity-70 transition-transform duration-500 group-hover:scale-105" />}
      {/* цвет режима поднимается снизу, сверху остаётся фото */}
      <span className="absolute inset-0" style={{ background: `linear-gradient(to top, ${tone} 0%, color-mix(in srgb, ${tone} 78%, transparent) 34%, color-mix(in srgb, ${tone} 18%, transparent) 62%, #00000055 100%)` }} aria-hidden />
      <span className="relative grid flex-1 place-items-center pt-6 text-white drop-shadow-[0_4px_14px_#000000a0] transition-transform duration-[var(--dur-hover)] group-hover:scale-110 [&>svg]:size-24 [&>svg]:stroke-[1.6]">{icon}</span>
      <span className="relative flex flex-col px-5 pb-5 pt-2 text-[#0b1210]">
        <span className="text-[26px] font-extrabold leading-tight tracking-[-0.02em]">{title}</span>
        <span className="mt-0.5 text-[14.5px] font-semibold leading-snug opacity-80">{text}</span>
      </span>
    </Link>
  );
}

export async function HomeDashboard({ player, tournament, liveMatches = 0, mapImages = {} }: { player: Player; tournament: Tournament | null; liveMatches?: number; mapImages?: Record<string, string> }) {
  const t = await getT();
  const [profile, top, lobbies, feed] = await Promise.all([
    getTwentyProfile(player.steam_id).catch(() => null),
    twentySeasonTop().catch(() => null),
    listOpenLobbies().catch(() => []),
    getClubFeed().catch(() => []),
  ]);
  const season = currentSeason();
  const need = seasonMinMaps(season);
  const mine = profile?.season?.maps ?? 0;
  const last = profile?.matches[0] ?? null;
  const playing = lobbies.filter((l) => l.game?.status === "live");
  const gathering = lobbies.filter((l) => l.status === "waiting");
  const plus = isPremium(player.premium_until);
  const openTournament = tournament && !["finished", "cancelled"].includes(tournament.status) ? tournament : null;
  const date = (iso: string) => new Intl.DateTimeFormat(intlLocale(t.lang), { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Almaty" }).format(new Date(iso));

  return (
    <>
      {/* сезон Микса: сколько осталось, где сам игрок и призы */}
      <Link href="/twenty" className="relative grid gap-5 overflow-hidden rounded-feature border border-line-subtle bg-surface p-5 transition-colors hover:border-line-strong sm:p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <span className="absolute inset-x-0 top-0 h-1.5 bg-accent" aria-hidden />
        <div className="min-w-0">
          <span className="text-micro font-bold uppercase tracking-[0.13em] text-accent">{t("Сезон Микса · {name}", { name: seasonLabel(season, t) })}</span>
          <h1 className="mt-1 text-[24px] font-extrabold leading-tight tracking-[-0.02em] text-fg sm:text-[30px]">{t("До конца сезона — дней: {n}", { n: seasonDaysLeft(season) })}</h1>
          <p className="mt-1.5 text-[15px] text-fg-2">
            {mine >= need
              ? t("Вы в зачёте сезона: {place} место, рейтинг {r}.", { place: profile?.season?.place ?? "—", r: profile?.season?.rating.toFixed(2) ?? "—" })
              : t("В зачёт идут сыгравшие карт: {need}. У вас {mine} — осталось {left}.", { need, mine, left: need - mine })}
          </p>
          <span className="mt-3 block h-2 max-w-[420px] overflow-hidden rounded-full bg-ink/[0.08]">
            <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(3, (100 * mine) / need))}%` }} />
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {SEASON_PRIZES.map((p, i) => (
            <span key={i} className={cn("flex min-w-[112px] flex-col rounded-control border px-3.5 py-2.5", i === 0 ? "border-gold/50 bg-gold/[0.12]" : "border-line-subtle bg-surface-2")}>
              <span className={cn("text-micro font-bold uppercase tracking-[0.1em]", i === 0 ? "text-gold" : "text-fg-3")}>{t("{n} место", { n: i + 1 })}</span>
              <span className="num mt-0.5 text-[20px] font-extrabold leading-none text-fg">{money(p, t)}</span>
            </span>
          ))}
        </div>
      </Link>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="ds-card flex flex-col rounded-surface border border-line-subtle bg-surface p-4 sm:p-5" aria-label={t("Мой статус и режимы игры")}>
          <div className="flex flex-wrap gap-2">
            {profile ? (
              <>
                <Link href={`/players/${player.steam_id}?tab=mix`} className={cn(CHIP, "hover:border-line-strong")}>
                  <span className={CHIP_LABEL}>{t("Рейтинг Микса")}</span>
                  <span className={cn("num rounded-chip px-2 py-0.5 text-[14px] font-extrabold", ratingTone(profile.row.rating))}>{profile.row.rating.toFixed(2)}</span>
                  <Trend value={profile.row.trend} t={t} />
                  <DayStreak n={profile.row.dayStreak} t={t} />
                </Link>
                <span className={CHIP}>
                  <span className={CHIP_LABEL}>{t("Место")}</span>
                  <span className="num">{t("{place} из {total}", { place: profile.place, total: profile.total })}</span>
                </span>
              </>
            ) : (
              <span className={CHIP}>
                <span className={CHIP_LABEL}>{t("Рейтинг Микса")}</span>
                {t("появится после двух карт")}
              </span>
            )}
            {last && (
              <Link href={`/lobbies/games/${last.game_id}`} className={cn(CHIP, "hover:border-line-strong")}>
                <span className={CHIP_LABEL}>{t("Последний матч")}</span>
                <span className={cn("num grid size-6 place-items-center rounded-[6px] text-[11px] font-bold", last.won ? "bg-ok/[0.14] text-ok" : "bg-danger/[0.12] text-danger")}>{last.won ? "W" : "L"}</span>
                <span className="num">
                  {last.scoreFor} : {last.scoreAgainst}
                </span>
                {last.map && <span className="text-fg-2">{mapLabel(last.map)}</span>}
              </Link>
            )}
            <Link href="/me/settings/premium" className={cn(CHIP, "hover:border-line-strong", plus && "border-premium/45")}>
              <Gem className={cn("size-3.5", plus ? "text-premium" : "text-fg-3")} aria-hidden />
              <span className={cn(CHIP_LABEL, plus && "text-premium")}>PLUS</span>
              {plus ? t("до {date}", { date: date(player.premium_until!) }) : t("не оформлена")}
            </Link>
          </div>

          <div className="mt-4 grid flex-1 gap-3 sm:grid-cols-3">
            <Mode
              href="/lobbies"
              icon={<Play />}
              tone="var(--color-accent)"
              image={mapImages.de_mirage}
              title={t("Играть")}
              text={gathering.length ? t("Лобби набирают игроков: {n}", { n: gathering.length }) : t("Создайте лобби — 5 на 5 или 2 на 2")}
            />
            <Mode href="/twenty" icon={<Users />} tone="var(--color-premium)" image={mapImages.de_inferno} title={t("Микс")} text={t("Большие лобби, рейтинг и призы сезона")} />
            <Mode
              href={openTournament ? `/tournaments/${openTournament.slug}` : "/tournaments"}
              icon={<Trophy />}
              tone="var(--color-gold)"
              image={mapImages.de_dust2}
              title={t("Турниры")}
              text={openTournament ? openTournament.name : t("Ближайший турнир объявим здесь")}
            />
          </div>
        </section>

        <div className="grid content-start gap-5 sm:grid-cols-2 xl:grid-cols-1">
          <section className="ds-card rounded-surface border border-line-subtle bg-surface p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[17px] font-extrabold text-fg">{t("Сейчас играют")}</h2>
              {playing.length + liveMatches > 0 && (
                <span className="inline-flex items-center gap-1.5 text-[12px] font-extrabold tracking-[0.08em] text-live">
                  <span className="size-2 animate-pulse rounded-full bg-live" aria-hidden />
                  LIVE
                </span>
              )}
            </div>
            {playing.length ? (
              <div className="mt-3 divide-y divide-line-subtle">
                {playing.slice(0, 4).map((l) => (
                  <Link key={l.code} href="/lobbies" className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0 hover:text-accent">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-bold text-fg">{t("Лобби {name}", { name: l.host.nickname })}</span>
                      <span className="block truncate text-meta text-fg-3">{l.game?.map ? mapLabel(l.game.map) : "—"}</span>
                    </span>
                    <span className="num text-[18px] font-extrabold text-fg">
                      {l.game!.team1_score} : {l.game!.team2_score}
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-[14px] text-fg-3">
                {liveMatches > 0 ? t("Идут матчи турнира: {n} — они ниже на странице.", { n: liveMatches }) : gathering.length ? t("Игр пока нет, но лобби уже собираются: {n}.", { n: gathering.length }) : t("Сейчас никто не играет. Создайте лобби — остальные увидят его здесь.")}
              </p>
            )}
            <Link href="/lobbies" className="mt-4 inline-flex h-9 items-center rounded-control bg-accent px-3.5 text-[14px] font-bold text-accent-ink transition-colors hover:bg-accent-strong">
              {gathering.length ? t("Войти в лобби") : t("Создать лобби")}
            </Link>
          </section>

          {top && top.rows.length > 0 && (
            <section className="ds-card rounded-surface border border-line-subtle bg-surface p-5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-[17px] font-extrabold text-fg">{t("Топ сезона")}</h2>
                <Link href="/twenty" className="text-meta font-semibold text-accent hover:underline">
                  {t("Весь рейтинг")}
                </Link>
              </div>
              <div className="mt-3 divide-y divide-line-subtle">
                {top.rows.map((r, i) => (
                  <Link key={r.steam_id} href={`/players/${r.steam_id}`} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span className={cn("num w-4 text-center font-extrabold", i === 0 ? "text-gold" : "text-fg-3")}>{i + 1}</span>
                    <Avatar src={r.avatar_url} name={r.nickname} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-bold text-fg">{r.nickname}</span>
                      {!r.qualified && <span className="block text-micro text-fg-3">{t("до зачёта карт: {n}", { n: Math.max(1, need - r.maps) })}</span>}
                    </span>
                    <span className={cn("num rounded-chip px-2 py-0.5 text-[14px] font-extrabold", ratingTone(r.rating))}>{r.rating.toFixed(2)}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      <ClubFeed items={feed} t={t} />
    </>
  );
}
