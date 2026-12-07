import { GameCards, ProfileCups, ProfileGuns, ProfileMaps, ProfileRivals } from "./next/profile-cup";
import Link from "next/link";
import { AdminBadge } from "@/components/admin-badge";
import { ExternalLink, Gem } from "lucide-react";
import { formatDate, mapName } from "@/lib/format";
import type { HeadToHead, PlayerAgg, WeaponStat } from "@/lib/stats";
import type { Player } from "@/lib/types";
import { isPremium, premiumLevel, premiumTenure } from "@/lib/premium";
import { fmt, ratingColor, swingColor, weaponName } from "./stats-format";
import { HeadToHeadList } from "./head-to-head";
import {
  Container,
  FaceitLevel,
  Panel,
  RowList,
  Section,
  TeamLogo,
  cn,
} from "@/components/ds";
import { DATA_TABLE, NUM_CELL } from "./public/data-table";
import { FormStrip } from "./public/form-strip";
import { AwardsRow, ProgressTable } from "./public/awards";
import type { Award } from "@/lib/awards";
import type { ProgressItem } from "@/lib/progress";
import { getT } from "@/lib/i18n/server";
import { getTwentyProfile } from "@/lib/twenty";
import { newUi } from "@/lib/ui-version-server";
import { getMapImages } from "@/lib/settings";
import { ProfileHero } from "./next/profile-hero";
import { tr, type T } from "@/lib/i18n/core";

export type MapHistoryItem = {
  key: string;
  matchId: string;
  tournament: { name: string; slug: string };
  opponent: { name: string; tag: string } | null;
  mapName: string;
  scoreFor: number;
  scoreAgainst: number;
  stats: PlayerAgg;
};

function bestMaps(history: MapHistoryItem[]) {
  const by = new Map<string, { map: string; played: number; wins: number; ratingSum: number }>();
  for (const h of history) {
    const cur = by.get(h.mapName) ?? { map: h.mapName, played: 0, wins: 0, ratingSum: 0 };
    cur.played++;
    if (h.scoreFor > h.scoreAgainst) cur.wins++;
    cur.ratingSum += h.stats.rating;
    by.set(h.mapName, cur);
  }
  return [...by.values()]
    .map((m) => ({ ...m, rating: m.ratingSum / m.played }))
    .sort((a, b) => b.rating - a.rating)
    .slice(0, 5);
}

function WeaponList({ weapons, t }: { weapons: WeaponStat[]; t: T }) {
  if (!weapons.length) return <p className="text-[14px] text-fg-3">{t("Появится после первых убийств на наших серверах.")}</p>;
  const merged = new Map<string, WeaponStat>();
  for (const w of weapons) {
    const name = weaponName(w.weapon, t);
    const cur = merged.get(name) ?? { weapon: name, kills: 0, hs: 0 };
    cur.kills += w.kills;
    cur.hs += w.hs;
    merged.set(name, cur);
  }
  const list = [...merged.values()].sort((a, b) => b.kills - a.kills);
  const total = Math.max(1, list.reduce((sum, w) => sum + w.kills, 0));
  return (
    <div className="divide-y divide-line-subtle">
      {list.slice(0, 8).map((w) => (
        <div key={w.weapon} className="py-3 last:pb-0">
          <div className="flex items-center gap-3">
            <span className="flex-1 truncate font-semibold text-fg">{w.weapon}</span>
            <span className="num text-meta text-fg-3">HS {fmt.pct((100 * w.hs) / Math.max(1, w.kills))}</span>
            <span className="num w-24 text-right text-meta text-fg-2">
              {w.kills} <span className="text-fg-3">· {fmt.pct((100 * w.kills) / total)}</span>
            </span>
          </div>
          <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-ink/[0.06]">
            <div className="h-full rounded-full bg-accent/70" style={{ width: `${(100 * w.kills) / list[0].kills}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export async function PlayerProfile({
  player,
  team,
  actions,
  agg,
  history = [],
  tournaments = 0,
  awards = [],
  progress = [],
  weapons = [],
  h2h = [],
  tabs,
  body,
  top,
  facts = [],
}: {
  player: Player;
  team: { name: string; tag: string; logo_url: string | null } | null;
  actions?: React.ReactNode;
  agg?: PlayerAgg | null;
  history?: MapHistoryItem[];
  tournaments?: number;
  awards?: Award[];
  progress?: ProgressItem[];
  weapons?: WeaponStat[];
  h2h?: HeadToHead[];
  /** переключатель вкладок под шапкой профиля */
  tabs?: React.ReactNode;
  /** содержимое другой вкладки: показывается вместо статистики */
  body?: React.ReactNode;
  /** блок над статистикой турниров на вкладке «Обзор» (хайлайты, микс) */
  top?: React.ReactNode;
  /** строки «История игр» в карточке слева */
  facts?: { label: string; value: React.ReactNode; href?: string }[];
}) {
  const t = await getT();
  // новая версия: вместо боковой колонки — шапка во всю ширину
  const isNew = await newUi();
  const [mix, images] = isNew ? await Promise.all([getTwentyProfile(player.steam_id).catch(() => null), getMapImages()]) : [null, {} as Record<string, string>];
  const main = [
    { label: "F16 Rating", value: agg ? fmt.r(agg.rating) : "—", cls: agg ? ratingColor(agg.rating) : "text-fg-3" },
    { label: "K/D", value: agg ? agg.kd.toFixed(2) : "—", cls: "text-fg" },
    { label: "ADR", value: agg ? fmt.d1(agg.adr) : "—", cls: "text-fg" },
    { label: "KAST", value: agg ? fmt.pct(agg.kast) : "—", cls: "text-fg" },
    { label: "Swing", value: agg ? fmt.swing(agg.swing) : "—", cls: swingColor(agg?.swing ?? null) },
    { label: t("Карты"), value: String(agg?.maps ?? 0), cls: "text-fg" },
  ];
  // рамка карточки — по уровню подписки: чем дольше стаж, тем заметнее цвет (Subscriber → Gold → Platinum → Diamond → Legend)
  const plus = isPremium(player.premium_until) ? premiumLevel(premiumTenure(player.premium_days, player.premium_until)).level : null;
  const maps = bestMaps(history);
  const form = history.slice(0, 5).map((h) => (h.scoreFor > h.scoreAgainst ? "W" : "L") as "W" | "L");
  const won = history.filter((h) => h.scoreFor > h.scoreAgainst).length;

  const info: { label: string; value: React.ReactNode }[] = [
    {
      label: t("Команда"),
      value: team ? (
        <Link href={`/teams/${team.tag}`} className="inline-flex items-center gap-2 hover:text-accent">
          <TeamLogo src={team.logo_url} tag={team.tag} size="xs" />
          {team.name}
        </Link>
      ) : (
        <span className="text-fg-3">{t("Без команды")}</span>
      ),
    },
    ...(player.country ? [{ label: t("Страна"), value: player.country }] : []),
    { label: t("На платформе"), value: t("с {date}", { date: formatDate(player.created_at, t.lang) }) },
    {
      label: "FACEIT",
      value: player.faceit_nickname ? (
        <a href={`https://www.faceit.com/ru/players/${player.faceit_nickname}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-accent">
          <FaceitLevel level={player.faceit_level} />
          <span className="num">{player.faceit_elo ?? "—"}</span> ELO
        </a>
      ) : (
        <span className="text-fg-3">{t("не найден")}</span>
      ),
    },
    ...(player.profile_url
      ? [
          {
            label: "Steam",
            value: (
              <a href={player.profile_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-accent">
                <span className="max-w-[150px] truncate">{player.steam_nickname || t("профиль")}</span> <ExternalLink className="size-3.5 shrink-0" aria-hidden />
              </a>
            ),
          },
        ]
      : []),
  ];

  const tournamentCard = (
    <div className="ds-card rounded-surface border border-line-subtle bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div>
          <div className="text-micro font-semibold uppercase tracking-[0.14em] text-accent">{t("Турниры F16 Arena")}</div>
          <div className="mt-1 text-meta text-fg-3">
            {agg ? t("Карт: {maps} · матчей: {matches} · турниров: {n}", { maps: agg.maps, matches: agg.matches, n: tournaments }) : t("Статистика появится после первого матча на F16 Arena.")}
          </div>
        </div>
        <div>
          <div className="text-micro font-semibold uppercase tracking-[0.14em] text-fg-3 lg:text-right">{t("Форма · последние карты")}</div>
          {form.length ? (
            <div className="mt-2 flex items-center gap-3">
              <FormStrip results={form} />
              <span className="num text-meta text-fg-2">
                <span className="text-ok">{won}W</span> · <span className="text-danger">{history.length - won}L</span>
              </span>
            </div>
          ) : (
            <p className="mt-2 text-meta text-fg-3">{t("Первая карта на F16 Arena впереди.")}</p>
          )}
        </div>
      </div>
      <div className="mt-5 grid grid-cols-3 gap-2 md:grid-cols-6">
        {main.map((item) => (
          <div key={item.label} className="rounded-control bg-surface-4/60 px-3 py-3 shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
            <div className={cn("num text-[24px] font-bold leading-none tracking-[-0.02em] sm:text-[28px]", item.cls)}>{item.value}</div>
            <div className="mt-2 text-micro uppercase tracking-[0.1em] text-fg-3">{item.label}</div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <Container width="wide" className="py-6 sm:py-8">
      {isNew && (
        <ProfileHero
          player={player}
          mix={mix}
          plus={plus ? { label: plus.label, color: plus.color } : null}
          admin={!!player.is_admin}
          photo={images[mix?.row.best?.map ?? "de_mirage"] ?? null}
          actions={actions}
          info={[...info, ...facts.map((f) => ({ label: f.label, value: f.href ? <Link href={f.href} scroll={false}>{f.value}</Link> : f.value }))]}
          t={t}
        />
      )}
      <div className={isNew ? "nx-prof-body" : "grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-8"}>
        {/* слева — карточка игрока: кто это, как связаться, сколько сыграно. На большом экране остаётся на месте при прокрутке */}
        {!isNew && (
          <aside className="lg:sticky lg:top-20">
            <div className={`ds-card rounded-feature border bg-surface ${plus ? "" : "border-line-subtle"}`} style={plus ? { borderColor: plus.color, boxShadow: `0 0 0 1px ${plus.color}, 0 0 ${plus.days >= 180 ? 44 : plus.days >= 30 ? 34 : 28}px -6px ${plus.color}` } : undefined}>
              <div className="relative aspect-[4/3] overflow-hidden rounded-t-[calc(var(--radius-feature)-1px)] bg-surface-3 lg:aspect-square">
                {player.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={player.avatar_url.replace(/_medium\.jpg$/, "_full.jpg")} alt="" className="absolute inset-0 size-full object-cover" />
                ) : (
                  <span className="absolute inset-0 grid place-items-center text-[96px] font-bold text-fg-4">{player.nickname.slice(0, 1).toUpperCase()}</span>
                )}
                {plus && plus.days >= 30 && <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3" style={{ background: `linear-gradient(to top, color-mix(in srgb, ${plus.color} 55%, transparent), transparent)` }} aria-hidden />}
                {player.faceit_level ? (
                  <span className="absolute right-3 top-3 rounded-full bg-black/55 p-1 backdrop-blur-sm">
                    <FaceitLevel level={player.faceit_level} />
                  </span>
                ) : null}
              </div>
              <div className="px-5 pt-4">
                {player.is_admin && <div className="mb-1.5"><AdminBadge className="h-[22px] px-2 text-[11px]" /></div>}
                {plus ? (
                  <div className={`inline-flex items-center gap-1.5 rounded-chip px-2 py-0.5 text-micro font-extrabold uppercase tracking-[0.1em] ${plus.days >= 30 ? "text-[#14110a]" : "bg-premium text-premium-ink"}`} style={plus.days >= 30 ? { background: plus.color } : undefined} title={t("Подписчик F16")}>
                    <Gem className="size-3.5" aria-hidden />PLUS · {plus.label}</div>
                ) : (
                  <div className="text-micro font-semibold uppercase tracking-[0.14em] text-accent">{t("Игрок F16 Arena")}</div>
                )}
                <h1 className="mt-0.5 truncate text-[28px] font-bold leading-tight tracking-[-0.02em] text-fg">{player.nickname}</h1>
              </div>
              {actions && <div className="flex flex-col items-start gap-3 border-b border-line-subtle px-5 py-4">{actions}</div>}
              <dl className="divide-y divide-line-subtle px-5 text-[14px]">
                {info.map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="shrink-0 text-meta text-fg-3">{row.label}</dt>
                    <dd className="min-w-0 truncate text-right font-medium text-fg">{row.value}</dd>
                  </div>
                ))}
              </dl>
            </div>

            {facts.length > 0 && (
              <div className="mt-4">
                <div className="px-1 text-micro font-semibold uppercase tracking-[0.14em] text-fg-3">{t("История игр")}</div>
                <div className="row-list mt-2 flex flex-col gap-1.5">
                  {facts.map((f) =>
                    f.href ? (
                      <Link key={f.label} href={f.href} scroll={false} className="flex items-center justify-between gap-3 px-4 py-3 text-[14px]">
                        <span className="font-semibold text-fg">{f.label}</span>
                        <span className="num text-fg-2">{f.value}</span>
                      </Link>
                    ) : (
                      <div key={f.label} className="flex items-center justify-between gap-3 px-4 py-3 text-[14px]">
                        <span className="font-semibold text-fg">{f.label}</span>
                        <span className="num text-fg-2">{f.value}</span>
                      </div>
                    ),
                  )}
                </div>
              </div>
            )}
          </aside>
        )}

        <div className="min-w-0">
          {tabs}
          <div className="mt-5 space-y-6">
            {body ?? (
              isNew ? (
                <div className="nx-prof-parts">
                  {top}
                  {agg && <ProfileCups agg={agg} progress={progress} awards={awards} t={t} />}
                  {history.length > 0 && (
                    <section>
                      <div className="nx-over-title">
                        <h2>{t("Последние игры на турнирах")}</h2>
                      </div>
                      <GameCards
                        t={t}
                        games={history.slice(0, 10).map((h) => ({
                          key: h.key,
                          href: `/matches/${h.matchId}`,
                          photo: images[h.mapName] ?? null,
                          won: h.scoreFor > h.scoreAgainst,
                          score: `${h.scoreFor}:${h.scoreAgainst}`,
                          title: h.opponent?.name ?? "—",
                          sub: `${mapName(h.mapName)} · ${h.tournament.name}`,
                          stats: [
                            [fmt.r(h.stats.rating), t("рейтинг")],
                            [`${h.stats.kills}–${h.stats.deaths}`, t("У/С")],
                            [String(Math.round(h.stats.adr)), "ADR"],
                          ],
                        }))}
                      />
                    </section>
                  )}
                  <ProfileMaps maps={maps} images={images} t={t} />
                  <ProfileGuns weapons={weapons} t={t} />
                  <ProfileRivals items={h2h} t={t} />
                </div>
              ) : (
                <>
                  {agg && tournamentCard}

                  {top}

                  {!agg && tournamentCard}

                  {agg && (
                    <Section title={t("Карьера")}>
                      <div className="grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4 lg:grid-cols-6">
                        {[
                          [tr("Убийства"), agg.kills],
                          [tr("Смерти"), agg.deaths],
                          [tr("Ассисты"), agg.assists],
                          ["Entry", agg.firstKills + agg.firstDeaths ? `${agg.firstKills}/${agg.firstDeaths}` : "—"],
                          [tr("Клатчи"), agg.firstKills + agg.firstDeaths ? agg.clutches : "—"],
                          [tr("Трейды"), agg.trades],
                          ["3K+", agg.k3 + agg.k4 + agg.k5],
                          ["Ace", agg.k5],
                          [tr("Турниров"), tournaments],
                          [tr("Матчей"), agg.matches],
                          [tr("Раундов"), agg.rounds],
                        ].map(([label, value]) => (
                          <div key={String(label)}>
                            <div className="text-micro uppercase tracking-[0.12em] text-fg-3">{t(String(label))}</div>
                            <div className="num mt-1 text-[18px] font-semibold text-fg">{value}</div>
                          </div>
                        ))}
                      </div>
                    </Section>
                  )}

                  {progress.length > 0 && (
                    <Section title={t("Прогресс по турнирам")}>
                      <Panel padded={false} className="overflow-hidden">
                        <ProgressTable items={progress} />
                      </Panel>
                    </Section>
                  )}

                  {history.length > 0 && (
                    <Section title={t("Последние матчи")} className="min-w-0">
                      <div className="overflow-x-auto rounded-surface border border-line-subtle bg-surface">
                        <table className={cn(DATA_TABLE, "min-w-[600px]")}>
                          <thead>
                            <tr>
                              <th>{t("Соперник")}</th>
                              <th>{t("Карта")}</th>
                              <th className="!text-right">{t("Счёт")}</th>
                              <th className="!text-right">K–D</th>
                              <th className="!text-right">ADR</th>
                              <th className="!text-right">Rating</th>
                            </tr>
                          </thead>
                          <tbody>
                            {history.map((h) => (
                              <tr key={h.key}>
                                <td>
                                  <Link href={`/matches/${h.matchId}`} className="font-semibold text-fg transition-colors hover:text-accent">
                                    {h.opponent?.name ?? "—"}
                                  </Link>
                                  <div className="text-micro text-fg-3">{h.tournament.name}</div>
                                </td>
                                <td>{mapName(h.mapName)}</td>
                                <td className={cn(NUM_CELL, h.scoreFor > h.scoreAgainst ? "text-ok" : "text-danger")}>
                                  {h.scoreFor}:{h.scoreAgainst}
                                </td>
                                <td className={NUM_CELL}>
                                  {h.stats.kills}–{h.stats.deaths}
                                </td>
                                <td className={NUM_CELL}>{fmt.d1(h.stats.adr)}</td>
                                <td className={cn(NUM_CELL, "font-semibold", ratingColor(h.stats.rating))}>{fmt.r(h.stats.rating)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Section>
                  )}

                  <div className="grid gap-6 lg:grid-cols-2">
                    {maps.length > 0 && (
                      <Section title={t("Лучшие карты")}>
                        <RowList>
                          {maps.map((m) => (
                            <div key={m.map} className="flex min-h-14 items-center gap-4 px-4 py-2.5">
                              <span className="flex-1 font-semibold text-fg">{mapName(m.map)}</span>
                              <span className="num text-meta text-fg-3">{t("{wins}/{played} побед", { wins: m.wins, played: m.played })}</span>
                              <span className={cn("num w-12 text-right font-semibold", ratingColor(m.rating))}>{fmt.r(m.rating)}</span>
                            </div>
                          ))}
                        </RowList>
                      </Section>
                    )}
                    <Section title={t("Достижения")}>
                      <AwardsRow awards={awards} />
                    </Section>
                  </div>

                  {(weapons.length > 0 || h2h.length > 0) && (
                    <div className="grid gap-6 lg:grid-cols-2">
                      <Section title={t("Оружие")}>
                        <WeaponList weapons={weapons} t={t} />
                      </Section>
                      <Section title={t("Личные встречи")}>
                        <HeadToHeadList items={h2h} />
                      </Section>
                    </div>
                  )}
                </>
              )
            )}
          </div>
        </div>
      </div>
    </Container>
  );
}
