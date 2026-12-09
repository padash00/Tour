import Link from "next/link";
import { Avatar, Button, Section, cn } from "@/components/ds";
import { DATA_TABLE, NUM_CELL } from "@/components/public/data-table";
import { analysesOfPlayer } from "@/lib/analysis";
import { intlLocale, type T } from "@/lib/i18n/core";
import { getT } from "@/lib/i18n/server";
import { mapLabel } from "@/lib/maps";
import { getTwentyProfile, MAP_MIN, seasonMinMaps, type MixMatch, type TwentyRow } from "@/lib/twenty";
import { playDayOf, type Versus } from "@/lib/twenty-core";
import { MixProfile } from "@/components/next/profile-mix";
import { getMapImages } from "@/lib/settings";
import { newUi } from "@/lib/ui-version-server";
import { DayStreak, MixTierChip, Radar, RoleChip, Streak, Trend, ratingTone } from "./bits";
import { money } from "./money";
import { PlayerAchievements, seasonLabel } from "./season";
import { whoOf } from "./tabs";

/** Сколько последних карт на графике и сколько строк истории на вкладке «Обзор» */
const CHART_MAPS = 30;
const SHORT_ROWS = 5;
/** Рекорды «за карту» — только по полноценным картам */
const RECORD_ROUNDS = 12;
const TZ = "Asia/Almaty";

const H3 = "text-micro font-semibold uppercase tracking-[0.12em] text-fg-3";

/** Общий рейтинг после каждой из последних карт: линия с заливкой, точка — карта (зелёная — победа, красная — поражение) */
function MapsChart({ points, t }: { points: MixMatch[]; t: T }) {
  if (points.length < 3) return <p className="text-meta text-fg-3">{t("График появится после третьей сыгранной карты.")}</p>;
  const W = 900;
  const H = 200;
  const pad = { l: 38, r: 44, t: 22, b: 12 };
  const values = points.map((p) => p.total);
  const lo = Math.min(0.9, Math.floor((Math.min(...values) - 0.03) * 20) / 20);
  const hi = Math.max(1.1, Math.ceil((Math.max(...values) + 0.03) * 20) / 20);
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / (points.length - 1);
  const y = (v: number) => pad.t + ((hi - v) * (H - pad.t - pad.b)) / (hi - lo);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join(" ");
  const last = points.length - 1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("Общий рейтинг после каждой из последних карт: от {a} до {b}", { a: values[0].toFixed(2), b: values[last].toFixed(2) })} className="block h-auto w-full">
      <defs>
        <linearGradient id="mix-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.28" />
          <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[lo, 1, hi].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--color-line-subtle)" strokeWidth={1} strokeDasharray={v === 1 ? "4 4" : undefined} />
          <text x={pad.l - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" className="num fill-fg-3 text-[11px]">
            {v.toFixed(2)}
          </text>
        </g>
      ))}
      <polygon points={`${x(0)},${H - pad.b} ${line} ${x(last)},${H - pad.b}`} fill="url(#mix-area)" />
      <polyline points={line} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => (
        <g key={`${p.game_id}:${p.idx}`}>
          <circle cx={x(i)} cy={y(p.total)} r={3.5} fill={p.won ? "var(--color-ok)" : "var(--color-danger)"} stroke="var(--color-surface)" strokeWidth={1.5} />
          <circle cx={x(i)} cy={y(p.total)} r={12} fill="transparent">
            <title>{`${p.map ? mapLabel(p.map) : "—"} ${p.scoreFor}:${p.scoreAgainst} · ${t("за карту {r}, общий {total}", { r: p.rating.toFixed(2), total: p.total.toFixed(2) })}`}</title>
          </circle>
        </g>
      ))}
      <text x={x(last) + 8} y={y(values[last])} dominantBaseline="middle" className="num fill-fg text-[13px] font-bold">
        {values[last].toFixed(2)}
      </text>
    </svg>
  );
}

/** Когда играл: 13 недель, клетка — игровой день, чем ярче — тем больше карт */
function Activity({ matches, t }: { matches: MixMatch[]; t: T }) {
  const WEEKS = 13;
  const byDay = new Map<string, number>();
  for (const m of matches) if (m.at) byDay.set(playDayOf(m.at), (byDay.get(playDayOf(m.at)) ?? 0) + 1);
  const today = new Date(`${playDayOf(new Date().toISOString())}T00:00:00Z`);
  // последняя колонка — текущая неделя, строки — с понедельника
  const monday = new Date(today);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 7 * (WEEKS - 1));
  const cols = Array.from({ length: WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const day = new Date(monday);
      day.setUTCDate(day.getUTCDate() + w * 7 + d);
      const iso = day.toISOString().slice(0, 10);
      return { iso, n: byDay.get(iso) ?? 0, future: day > today };
    }),
  );
  const fmtDay = new Intl.DateTimeFormat(intlLocale(t.lang), { day: "numeric", month: "long", timeZone: "UTC" });
  const fmtMonth = new Intl.DateTimeFormat(intlLocale(t.lang), { month: "short", timeZone: "UTC" });
  const days = cols.flat().filter((c) => c.n > 0);
  const tone = (n: number) => (n >= 6 ? "bg-accent" : n >= 3 ? "bg-accent/70" : n >= 1 ? "bg-accent/40" : "bg-ink/[0.06]");
  const week = [t("пн"), "", t("ср"), "", t("пт"), "", t("вс")];
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={H3}>{t("Активность")}</h3>
        <span className="num text-micro text-fg-3">{t("за 13 недель: игровых дней {d}, карт {n}", { d: days.length, n: days.reduce((s, c) => s + c.n, 0) })}</span>
      </div>
      <div className="mt-3 flex gap-1.5 overflow-x-auto">
        <div className="flex flex-col gap-1 pt-[18px]">
          {week.map((w, i) => (
            <span key={i} className="h-3.5 w-5 text-[10px] leading-[14px] text-fg-3">{w}</span>
          ))}
        </div>
        {cols.map((col, w) => {
          const first = new Date(`${col[0].iso}T00:00:00Z`);
          const label = w === 0 || first.getUTCDate() <= 7 ? fmtMonth.format(first) : "";
          return (
            <div key={col[0].iso} className="flex flex-col gap-1">
              <span className="h-3.5 whitespace-nowrap text-[10px] leading-[14px] text-fg-3" style={{ width: 14 }}>{label}</span>
              {col.map((c) => (
                <span
                  key={c.iso}
                  title={c.future ? undefined : c.n ? t("{day}: карт {n}", { day: fmtDay.format(new Date(`${c.iso}T00:00:00Z`)), n: c.n }) : t("{day}: не играл", { day: fmtDay.format(new Date(`${c.iso}T00:00:00Z`)) })}
                  className={cn("size-3.5 rounded-[3px]", c.future ? "opacity-0" : tone(c.n))}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Показатели «на раунд» и доли: за всё время и за идущий сезон. Прочерк — лог раундов для этих игр не вёлся */
function advanced(r: TwentyRow, t: T): [string, string][] {
  const rounds = Math.max(1, r.rounds);
  const duels = r.entries + r.entryDeaths;
  return [
    [t("Рейтинг"), r.rating.toFixed(2)],
    ["K/D", r.kd.toFixed(2)],
    ["ADR", r.adr.toFixed(1)],
    ["KAST", r.kast > 0 ? `${r.kast.toFixed(1)}%` : "—"],
    [t("Убийств в голову"), `${r.hsPct.toFixed(1)}%`],
    [t("Первые дуэли выиграны"), duels ? `${((100 * r.entries) / duels).toFixed(1)}%` : "—"],
    [t("Размены за раунд"), duels ? (r.trades / rounds).toFixed(2) : "—"],
    [t("Урон гранатами за раунд"), (r.utility / rounds).toFixed(1)],
    [t("Ослеплено врагов за раунд"), (r.flashed / rounds).toFixed(2)],
    ["Swing", r.swing != null ? `${r.swing > 0 ? "+" : ""}${r.swing.toFixed(2)}` : "—"],
  ];
}

/**
 * Игрок в «Миксе»: рейтинг и его график, средние цифры и рекорды, история по картам, карты, стиль, напарники, активность.
 * full — вся история (вкладка «Микс»), иначе последние карты; own — свой профиль: у карты есть ссылка на её разбор.
 * Нет игр — блока нет.
 */
export async function PlayerTwenty({ steamId, empty = null, full = false, own = false }: { steamId: string; empty?: React.ReactNode; full?: boolean; own?: boolean }) {
  const profile = await getTwentyProfile(steamId).catch((e) => {
    console.error("twenty profile", e);
    return null;
  });
  if (!profile) return empty;
  const t = await getT();
  const isNew = await newUi();
  const { row, relations: rel, season, matches } = profile;
  const who = whoOf(profile.players);
  const top = Math.max(1.3, ...row.byMap.map((c) => c.rating));

  // разборы карт игрока: имя файла демки содержит номер игры на сервере и номер карты
  const analysis = new Map<string, string>();
  if (own) {
    const list = await analysesOfPlayer(steamId).catch(() => []);
    for (const a of list) {
      const m = /_(\d{6,})_map(\d+)_/.exec(a.source ?? "");
      if (m && !analysis.has(`${m[1]}:${m[2]}`)) analysis.set(`${m[1]}:${m[2]}`, a.id);
    }
  }

  const chart = matches.slice(0, CHART_MAPS).reverse();
  const chartWins = chart.filter((m) => m.won).length;
  const delta = chart.length >= 3 ? chart[chart.length - 1].total - chart[0].total : 0;
  const mapWins = matches.filter((m) => m.won).length;
  const solid = matches.filter((m) => m.rounds >= RECORD_ROUNDS);
  const best = <K extends "rating" | "kills" | "adr" | "hsPct">(k: K) => (solid.length ? Math.max(...solid.map((m) => m[k])) : null);
  const bestKd = solid.length ? Math.max(...solid.map((m) => (m.deaths ? m.kills / m.deaths : m.kills))) : null;
  const tiles: { label: string; value: string; best: string | null; tone?: string }[] = [
    { label: t("Рейтинг"), value: row.rating.toFixed(2), best: best("rating")?.toFixed(2) ?? null },
    { label: "K/D", value: row.kd.toFixed(2), best: bestKd?.toFixed(2) ?? null },
    { label: "ADR", value: row.adr.toFixed(1), best: best("adr")?.toFixed(1) ?? null },
    { label: t("Убийств за карту"), value: (row.kills / Math.max(1, row.maps)).toFixed(1), best: best("kills")?.toFixed(0) ?? null },
    { label: t("В голову"), value: `${Math.round(row.hsPct)}%`, best: null },
    { label: t("Побед на картах"), value: matches.length ? `${Math.round((100 * mapWins) / matches.length)}%` : "—", best: null },
  ];

  const allAdv = advanced(row, t);
  const seasonAdv = season ? advanced(season.row, t) : null;
  const hasLog = row.entries + row.entryDeaths > 0;
  const totals: [string, string | number][] = [
    [t("Убийства"), row.kills],
    [t("Смерти"), row.deaths],
    [t("Ассисты"), row.assists],
    [t("Убийства из AWP"), hasLog ? row.weapons.awp ?? 0 : "—"],
    [t("Первые убийства в раунде"), hasLog ? row.entries : "—"],
    [t("Выигранные клатчи"), row.clutches],
    [t("Раунды с тремя и более убийствами"), row.multi],
    [t("Эйсы"), row.aces],
    ["MVP", row.mvp],
    [t("Сыграно раундов"), row.rounds],
    [t("Лучшая серия побед"), row.bestStreak],
    [t("Игровых дней подряд — лучшая серия"), row.bestDayStreak ?? "—"],
  ];

  const shown = full ? matches : matches.slice(0, SHORT_ROWS);
  const fmtDate = new Intl.DateTimeFormat(intlLocale(t.lang), { day: "numeric", month: "short", timeZone: TZ });
  const fmtTime = new Intl.DateTimeFormat(intlLocale(t.lang), { hour: "2-digit", minute: "2-digit", timeZone: TZ });

  const person = (label: string, hint: string, v: Versus | null, lost: boolean) => {
    if (!v) return null;
    const p = who(v.steam_id);
    return (
      <Link href={`/players/${v.steam_id}`} className="flex items-center gap-3 rounded-control border border-line-subtle bg-shell/60 px-3 py-2.5 transition-colors hover:border-line-strong" title={hint}>
        <Avatar src={p.avatar_url} name={p.nickname} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-micro font-semibold uppercase tracking-[0.1em] text-fg-3">{label}</span>
          <span className="block truncate text-[14px] font-semibold text-fg">{p.nickname}</span>
        </span>
        <span className="num shrink-0 text-meta text-fg-2">{lost ? t("поражений {n} из {m}", { n: v.games - v.wins, m: v.games }) : t("побед {n} из {m}", { n: v.wins, m: v.games })}</span>
      </Link>
    );
  };

  if (isNew)
    return (
      <MixProfile
        steamId={steamId}
        row={row}
        matches={matches}
        place={profile.place}
        total={profile.total}
        wide={full}
        images={await getMapImages()}
        who={(id) => who(id)}
        people={[
          { label: t("Лучший напарник"), hint: t("С кем в одной команде выигрывает чаще всего"), v: rel.partner, lost: false },
          { label: t("Неудобный соперник"), hint: t("Кому проигрывает чаще всего"), v: rel.nemesis, lost: true },
          { label: t("Любимый соперник"), hint: t("Кого обыгрывает чаще всего"), v: rel.victim, lost: false },
        ]}
        analysis={(m) => {
          const id = analysis.get(`${profile.mz[m.game_id]}:${m.idx}`);
          return id ? `/analysis/${id}/player/${steamId}` : null;
        }}
        when={(iso) => `${fmtDate.format(new Date(iso))}, ${fmtTime.format(new Date(iso))}`}
        totals={totals}
        rates={{
          head: [t("Всё время"), ...(seasonAdv ? [t("Сезон")] : [])],
          rows: allAdv.map(([label, v], i) => [label, v, ...(seasonAdv ? [seasonAdv[i][1]] : [])]),
          note: seasonAdv ? t("Сезон — {name}, карт: {n}.", { name: seasonLabel(season!.key, t), n: season!.maps }) : null,
        }}
        extra={
          <>
            <Activity matches={matches} t={t} />
            <PlayerAchievements items={profile.achievements} t={t} />
          </>
        }
        t={t}
      />
    );

  const historyBlock = (
        <div className="mt-8">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className={H3}>{full ? t("История матчей") : t("Недавние матчи")}</h3>
            {!full && matches.length > SHORT_ROWS && (
              <Link href={`/players/${steamId}?tab=mix`} scroll={false} className="text-meta font-semibold text-accent hover:underline">
                {t("Вся история")}
              </Link>
            )}
          </div>
          {/* телефон: карточки вместо таблицы — счёт, рейтинг и убийства видны без прокрутки вбок */}
          <div className="mt-3 flex flex-col gap-1.5 sm:hidden">
            {shown.map((m) => {
              const aid = analysis.get(`${profile.mz[m.game_id]}:${m.idx}`);
              return (
                <div key={`${m.game_id}:${m.idx}`} className={cn("rounded-control border border-l-[3px] border-line-subtle bg-surface px-3 py-2.5", m.won ? "border-l-ok" : "border-l-danger")}>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-semibold text-fg">{m.map ? mapLabel(m.map) : "—"}</span>
                    <span className="num font-semibold text-fg">
                      <span className={m.won ? "text-ok" : "text-danger"}>{m.scoreFor}</span> : {m.scoreAgainst}
                    </span>
                    <span className={cn("num inline-flex min-w-[52px] justify-center rounded-chip px-2 py-0.5 text-[14px] font-bold", m.rating >= 1.15 ? "bg-ok/15 text-ok" : m.rating < 0.85 ? "bg-danger/[0.12] text-danger" : ratingTone(m.rating))}>{m.rating.toFixed(2)}</span>
                  </div>
                  <div className="num mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-fg-3">
                    <span>{m.at ? fmtDate.format(new Date(m.at)) : "—"}</span>
                    <span className="text-fg-2">{m.kills} / {m.deaths} / {m.assists}</span>
                    <span>ADR {m.adr.toFixed(0)}</span>
                    <span className="ml-auto flex gap-3 font-semibold">
                      {aid && (
                        <Link href={`/analysis/${aid}/player/${steamId}`} className="text-accent">
                          {t("Разбор")}
                        </Link>
                      )}
                      <Link href={`/lobbies/games/${m.game_id}`} className="text-fg-2">
                        {t("Игра")}
                      </Link>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-3 hidden overflow-x-auto rounded-surface border border-line-subtle bg-surface sm:block">
            <table className={cn(DATA_TABLE, "min-w-[720px]")}>
              <thead>
                <tr>
                  <th>{t("Дата")}</th>
                  <th>{t("Результат")}</th>
                  <th>{t("Карта")}</th>
                  <th className="!text-right">{t("Рейтинг")}</th>
                  <th className="!text-right">{t("У / С / А")}</th>
                  <th className="!text-right">K/D</th>
                  <th className="!text-right">ADR</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((m) => {
                  const aid = analysis.get(`${profile.mz[m.game_id]}:${m.idx}`);
                  return (
                    <tr key={`${m.game_id}:${m.idx}`}>
                      <td className={cn("whitespace-nowrap border-l-[3px]", m.won ? "!border-l-ok" : "!border-l-danger")}>
                        <span className="font-semibold text-fg">{m.at ? fmtDate.format(new Date(m.at)) : "—"}</span>
                        <span className="num ml-2 text-micro text-fg-3">{m.at ? fmtTime.format(new Date(m.at)) : ""}</span>
                      </td>
                      <td className="whitespace-nowrap">
                        <span className={cn("num mr-2 inline-grid size-6 place-items-center rounded-[6px] text-[11px] font-bold", m.won ? "bg-ok/[0.14] text-ok" : "bg-danger/[0.12] text-danger")}>{m.won ? "W" : "L"}</span>
                        <span className="num font-semibold text-fg">
                          <span className={m.won ? "text-ok" : "text-danger"}>{m.scoreFor}</span> : {m.scoreAgainst}
                        </span>
                      </td>
                      <td className="whitespace-nowrap font-medium text-fg">{m.map ? mapLabel(m.map) : "—"}</td>
                      <td className="text-right">
                        <span className={cn("num inline-flex min-w-[52px] justify-center rounded-chip px-2 py-0.5 text-[14px] font-bold", m.rating >= 1.15 ? "bg-ok/15 text-ok" : m.rating < 0.85 ? "bg-danger/[0.12] text-danger" : ratingTone(m.rating))}>{m.rating.toFixed(2)}</span>
                      </td>
                      <td className={cn(NUM_CELL, "whitespace-nowrap")}>
                        {m.kills} / {m.deaths} / {m.assists}
                      </td>
                      <td className={NUM_CELL}>{(m.deaths ? m.kills / m.deaths : m.kills).toFixed(2)}</td>
                      <td className={NUM_CELL}>{m.adr.toFixed(1)}</td>
                      <td className="whitespace-nowrap text-right text-meta font-semibold">
                        {aid && (
                          <Link href={`/analysis/${aid}/player/${steamId}`} className="mr-4 text-accent hover:underline">
                            {t("Разбор")}
                          </Link>
                        )}
                        <Link href={`/lobbies/games/${m.game_id}`} className="text-fg-2 hover:text-accent">
                          {t("Игра")}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
  );

  return (
    <div>
      <Section
        title={t("Микс · {place} место из {total}", { place: profile.place, total: profile.total })}
        description={t("Игры на банк и большие лобби. В статистику турниров не входят.")}
        action={
          <Button href={`/twenty?tab=style&a=${steamId}`} variant="secondary" size="sm">
            {t("Сравнить в Миксе")}
          </Button>
        }
      >
        {/* рейтинг и его движение */}
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className={cn("num rounded-control px-3.5 py-2 text-[36px] font-extrabold leading-none", ratingTone(row.rating))}>{row.rating.toFixed(2)}</span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <MixTierChip tier={row.tier} t={t} />
                <RoleChip role={row.role} t={t} />
                <Streak n={row.streak} t={t} />
                <DayStreak n={row.dayStreak} t={t} />
                <Trend value={row.trend} t={t} />
              </div>
              <div className="num mt-1 text-meta text-fg-3">{t("Карт: {maps} · побед {wins} из {matches}", { maps: row.maps, wins: row.wins, matches: row.matches })}</div>
            </div>
          </div>
          {season && (
            <Link href="/twenty" className="rounded-control border border-line-subtle bg-shell/60 px-3 py-2 transition-colors hover:border-line-strong">
              <span className="block text-micro font-semibold uppercase tracking-[0.1em] text-fg-3">{t("Сезон · {name}", { name: seasonLabel(season.key, t) })}</span>
              <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-[14px] font-semibold text-fg">
                {season.qualified ? t("{n} место", { n: season.place }) : t("до зачёта осталось карт: {n}", { n: Math.max(1, seasonMinMaps(season.key) - season.maps) })}
                <span className="num text-fg-3">{season.rating.toFixed(2)}</span>
                {season.prize != null && <span className="num rounded-chip bg-gold/20 px-1.5 py-0.5 text-micro font-bold text-gold">{money(season.prize, t)}</span>}
              </span>
            </Link>
          )}
        </div>

        <div className="mt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className={H3}>{t("Рейтинг за последние карты: {n}", { n: chart.length })}</h3>
            {chart.length >= 3 && (
              <span className="num flex items-center gap-3 text-meta">
                <span className={cn("font-semibold", delta > 0.004 ? "text-ok" : delta < -0.004 ? "text-danger" : "text-fg-3")}>
                  {delta > 0 ? "+" : delta < 0 ? "−" : ""}
                  {Math.abs(delta).toFixed(2)}
                </span>
                <span>
                  <span className="font-semibold text-ok">{t("{n} побед", { n: chartWins })}</span>
                  <span className="text-fg-3"> / </span>
                  <span className="font-semibold text-danger">{t("{n} поражений", { n: chart.length - chartWins })}</span>
                </span>
              </span>
            )}
          </div>
          {/* на телефоне график не сжимается до нечитаемого — прокручивается вбок */}
          <div className="mt-2 overflow-x-auto">
            <div className="min-w-[560px]">
              <MapsChart points={chart} t={t} />
            </div>
          </div>
          <p className="mt-1 text-micro text-fg-3">{t("Линия — общий рейтинг после каждой карты, пунктир — средний игрок, 1.00. Точка — карта: зелёная — победа, красная — поражение.")}</p>
        </div>

        {/* средние цифры и личные рекорды */}
        <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {tiles.map((x) => (
            <div key={x.label} className="rounded-control bg-surface-4/60 px-3 py-3 shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
              <div className="num text-[24px] font-bold leading-none tracking-[-0.02em] text-fg">{x.value}</div>
              <div className="mt-2 text-micro uppercase tracking-[0.1em] text-fg-3">{x.label}</div>
              <div className="num mt-1 h-4 text-micro text-fg-3">{x.best != null && t("рекорд за карту: {v}", { v: x.best })}</div>
            </div>
          ))}
        </div>

        {/* на «Обзоре» последние карты идут сразу под цифрами; вся история (вкладка «Микс») — в конце, чтобы не отодвигать карты и стиль */}
        {!full && historyBlock}

        {/* карты · стиль · свои и чужие */}
        <div className="mt-8 grid grid-cols-1 gap-8 border-t border-line-subtle pt-6 md:grid-cols-2 2xl:grid-cols-[minmax(0,1fr)_minmax(0,300px)_minmax(0,1fr)]">
          <div className="min-w-0">
            <h3 className={H3}>{t("По картам")}</h3>
            <div className="mt-3 divide-y divide-line-subtle">
              {row.byMap.map((c) => (
                <div key={c.map} className={cn("py-2.5", c.maps < MAP_MIN && "opacity-60")}>
                  <div className="flex items-center gap-3">
                    <span className="flex-1 truncate font-semibold text-fg">
                      {mapLabel(c.map)}
                      {row.best?.map === c.map && <span className="ml-2 rounded-chip bg-gold/[0.14] px-1.5 py-0.5 text-micro font-semibold text-gold">{t("коронная")}</span>}
                    </span>
                    <span className="num text-meta text-fg-3">{t("{wins}/{played} побед", { wins: c.wins, played: c.maps })}</span>
                    <span className="num w-12 text-right font-semibold text-fg">{c.rating.toFixed(2)}</span>
                  </div>
                  <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-ink/[0.06]">
                    <div className={cn("h-full rounded-full", c.rating >= 1 ? "bg-accent/70" : "bg-fg-4")} style={{ width: `${Math.max(4, Math.min(100, (100 * c.rating) / top))}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-micro text-fg-3">{t("Бледные строки — одна игра на карте.")}</p>
          </div>

          <div className="min-w-0">
            <h3 className={H3}>{t("Стиль игры")}</h3>
            {row.radar ? (
              <div className="mt-3">
                <Radar t={t} size={260} series={[{ name: who(steamId, row.name).nickname, values: row.radar }]} />
              </div>
            ) : (
              <p className="mt-3 text-meta text-fg-3">{t("Роль и паутинка стиля появятся после трёх сыгранных карт.")}</p>
            )}
          </div>

          <div className="min-w-0 space-y-5">
            {row.sides && (
              <div>
                <h3 className={H3}>{t("Стороны")}</h3>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {([["ct", t("Защита"), "text-side-ct"], ["t", t("Атака"), "text-side-t"]] as const).map(([key, label, tone]) => {
                    const s = row.sides![key];
                    return (
                      <div key={key} className="rounded-control border border-line-subtle px-3 py-2.5">
                        <div className={cn("text-micro font-bold uppercase tracking-[0.1em]", tone)}>{label}</div>
                        <div className="num mt-1 text-[18px] font-extrabold leading-none text-fg">K/D {s.kd.toFixed(2)}</div>
                        <div className="num mt-1.5 text-micro text-fg-3">{t("раундов выиграно: {n}%", { n: s.rounds ? Math.round((100 * s.wins) / s.rounds) : 0 })}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <dl className="grid grid-cols-3 gap-2 text-center">
              {[
                [t("Клатчи"), row.clutches],
                ["3K+", row.multi],
                ["Ace", row.aces],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-control border border-line-subtle px-2 py-2.5">
                  <dd className="num text-[20px] font-extrabold leading-none text-fg">{value}</dd>
                  <dt className="mt-1.5 text-micro uppercase tracking-[0.1em] text-fg-3">{label}</dt>
                </div>
              ))}
            </dl>
            <div>
              <h3 className={H3}>{t("Свои и чужие")}</h3>
              {rel.partner || rel.nemesis || rel.victim ? (
                <div className="mt-3 flex flex-col gap-2">
                  {person(t("Лучший напарник"), t("С кем в одной команде выигрывает чаще всего"), rel.partner, false)}
                  {person(t("Неудобный соперник"), t("Кому проигрывает чаще всего"), rel.nemesis, true)}
                  {person(t("Любимый соперник"), t("Кого обыгрывает чаще всего"), rel.victim, false)}
                </div>
              ) : (
                <p className="mt-3 text-meta text-fg-3">{t("Напарник и соперники появятся после пяти матчей с одним и тем же игроком.")}</p>
              )}
            </div>
          </div>
        </div>

        {/* полная статистика: суммы за всё время и показатели «всё время / сезон» */}
        <div className="mt-8 grid grid-cols-1 gap-8 border-t border-line-subtle pt-6 lg:grid-cols-2">
          <div className="min-w-0">
            <h3 className={H3}>{t("Всего за всё время")}</h3>
            <dl className="mt-3 divide-y divide-line-subtle">
              {totals.map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-4 py-2.5 text-[14px]">
                  <dt className="text-fg-2">{label}</dt>
                  <dd className="num font-semibold text-fg">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="min-w-0">
            <h3 className={H3}>{t("Показатели")}</h3>
            <table className="mt-3 w-full text-[14px]">
              <thead>
                <tr className="text-micro uppercase tracking-[0.1em] text-fg-3">
                  <th className="pb-1 text-left font-semibold" />
                  <th className="pb-1 text-right font-semibold">{t("Всё время")}</th>
                  {seasonAdv && <th className="w-24 pb-1 text-right font-semibold">{t("Сезон")}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {allAdv.map(([label, value], i) => (
                  <tr key={label}>
                    <td className="py-2.5 text-fg-2">{label}</td>
                    <td className="num py-2.5 text-right font-semibold text-fg">{value}</td>
                    {seasonAdv && <td className="num py-2.5 text-right text-fg-2">{seasonAdv[i][1]}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {seasonAdv && <p className="mt-2 text-micro text-fg-3">{t("Сезон — {name}, карт: {n}.", { name: seasonLabel(season!.key, t), n: season!.maps })}</p>}
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-8 border-t border-line-subtle pt-6 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          <Activity matches={matches} t={t} />
          <PlayerAchievements items={profile.achievements} t={t} />
        </div>

        {full && <div className="border-t border-line-subtle">{historyBlock}</div>}
      </Section>
    </div>
  );
}
