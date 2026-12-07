import type { Metadata } from "next";
import { AdminBadge } from "@/components/admin-badge";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/supabase";
import { getGame } from "@/lib/lobby";
import { demoFileName, getMatchDemos } from "@/lib/demos";
import { DemoPanel } from "@/components/next/demos";
import { clipsOfGame } from "@/lib/allstar";
import { ClipGrid } from "@/components/clips/clips";
import { mapLabel } from "@/lib/maps";
import { MODES } from "@/lib/modes";
import { getT } from "@/lib/i18n/server";
import { formatDateTime } from "@/lib/format";
import { getMapImages } from "@/lib/settings";
import { RATING3_FROM, featsOf, ratingOf, seasonOf, type Sub3 } from "@/lib/twenty-core";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";
import { getTwentyProfile } from "@/lib/twenty";
import { feedText } from "@/lib/club-feed-text";
import { MapThumb } from "@/components/lobby/settings";
import { DATA_TABLE } from "@/components/public/data-table";
import { NavSection } from "@/components/shell/nav-section";
import { Avatar, Button, Container, Panel, cn } from "@/components/ds";
import { PlusBadge } from "@/components/plus-badge";
import { isPremium } from "@/lib/premium";
import { MatchHero, MatchMvp, MatchSquads, type HeroTeam, type Squad } from "@/components/next/match-page";
import { newUi } from "@/lib/ui-version-server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

export async function generateMetadata(props: PageProps<"/lobbies/games/[id]">): Promise<Metadata> {
  const { id } = await props.params;
  const game = UUID.test(id) ? await getGame(id) : null;
  const t = await getT();
  return { title: game ? `${game.team1.name} ${game.team1_score}:${game.team2_score} ${game.team2.name}` : t("Комната матча") };
}

type Raw = Record<string, unknown> | null;
type Stat = {
  map_number: number;
  steam_id: string;
  team: number;
  name: string | null;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  headshot_kills: number;
  rounds_played: number;
  kast: number;
  mvp: number;
  clutch_wins: number;
  first_kills: number;
  raw: Raw;
};
type SideFact = { kills?: number; deaths?: number; swing?: number; ekills?: number; edeaths?: number; multi?: number; eco?: number };
type Fact = { map_number: number; steam_id: string; rounds: number; kast: number; first_kills: number; first_deaths: number; trade_kills: number; flash_assists: number | null; sides: { CT?: SideFact; T?: SideFact } | null };

/** Итог игрока за матч (или за одну карту): суммы по картам и производные цифры */
type Line = {
  steam_id: string;
  team: number;
  name: string | null;
  rounds: number;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  hs: number;
  kast: number;
  mvp: number;
  firstKills: number;
  firstDeaths: number;
  trades: number;
  clutches: number;
  /** выигранные клатчи 1 на 1 … 1 на 5 */
  v: [number, number, number, number, number];
  k2: number;
  k3: number;
  k4: number;
  k5: number;
  utility: number;
  flashed: number;
  flashAssists: number;
  plants: number;
  defuses: number;
  swingSum: number;
  swingRounds: number;
  e3: Sub3;
  rating: number;
};

const zero3 = (): Sub3 => ({ rounds: 0, kills: 0, deaths: 0, assists: 0, damage: 0, kast: 0, kastRounds: 0, clutches: 0, swing: 0, ekills: 0, edeaths: 0, multi: 0, duels: 0 });

function buildLines(stats: Stat[], facts: Map<string, Fact>, swingOn: boolean): Line[] {
  const by = new Map<string, Line>();
  for (const s of stats) {
    const n = (k: string) => Number(s.raw?.[k] ?? 0) || 0;
    const f = facts.get(`${s.map_number}:${s.steam_id}`);
    let l = by.get(s.steam_id);
    if (!l) {
      l = { steam_id: s.steam_id, team: s.team, name: s.name, rounds: 0, kills: 0, deaths: 0, assists: 0, damage: 0, hs: 0, kast: 0, mvp: 0, firstKills: 0, firstDeaths: 0, trades: 0, clutches: 0, v: [0, 0, 0, 0, 0], k2: 0, k3: 0, k4: 0, k5: 0, utility: 0, flashed: 0, flashAssists: 0, plants: 0, defuses: 0, swingSum: 0, swingRounds: 0, e3: zero3(), rating: 0 };
      by.set(s.steam_id, l);
    }
    // KAST и первые убийства — из лога раундов, если MatchZy их не прислал
    const kast = s.kast || Math.min(f?.kast ?? 0, s.rounds_played);
    l.rounds += s.rounds_played;
    l.kills += s.kills;
    l.deaths += s.deaths;
    l.assists += s.assists;
    l.damage += s.damage;
    l.hs += s.headshot_kills;
    l.kast += kast;
    l.mvp += s.mvp;
    l.firstKills += s.first_kills || (f?.first_kills ?? 0);
    l.firstDeaths += n("first_deaths_t") + n("first_deaths_ct") || (f?.first_deaths ?? 0);
    l.trades += n("trade_kills") || (f?.trade_kills ?? 0);
    l.clutches += s.clutch_wins;
    for (let i = 0; i < 5; i++) l.v[i] += n(`1v${i + 1}`);
    l.k2 += n("2k");
    l.k3 += n("3k");
    l.k4 += n("4k");
    l.k5 += n("5k");
    l.utility += n("utility_damage");
    l.flashed += n("enemies_flashed");
    l.flashAssists += n("flash_assists") || (f?.flash_assists ?? 0);
    l.plants += n("bomb_plants");
    l.defuses += n("bomb_defuses");
    // Swing и поправка на экономику — из лога раундов; лог мог потерять хвост карты, поэтому суммы растягиваем на сыгранные раунды
    const ct = f?.sides?.CT ?? {};
    const tt = f?.sides?.T ?? {};
    if (f && (ct.swing != null || tt.swing != null)) {
      const sum = (k: keyof SideFact) => (ct[k] ?? 0) + (tt[k] ?? 0);
      const stretch = f.rounds > 0 ? s.rounds_played / f.rounds : 1;
      const swing = sum("swing") * stretch;
      l.swingSum += swing;
      l.swingRounds += s.rounds_played;
      if (swingOn) {
        const e = l.e3;
        e.rounds += s.rounds_played;
        e.kills += s.kills;
        e.deaths += s.deaths;
        e.assists += s.assists;
        e.damage += s.damage;
        e.kast += kast;
        e.kastRounds += s.rounds_played;
        e.clutches += s.clutch_wins;
        e.swing += swing;
        e.ekills += sum("kills") > 0 ? (s.kills * sum("ekills")) / sum("kills") : s.kills;
        e.edeaths += sum("deaths") > 0 ? (s.deaths * sum("edeaths")) / sum("deaths") : s.deaths;
        e.multi += sum("multi") * stretch;
        e.duels += sum("eco");
      }
    }
  }
  for (const l of by.values()) {
    l.rating = ratingOf({ rounds: l.rounds, kills: l.kills, deaths: l.deaths, assists: l.assists, damage: l.damage, kast: l.kast, clutches: l.clutches, kastRounds: l.rounds, e3: l.e3 });
  }
  return [...by.values()];
}

const per = (a: number, b: number) => (b > 0 ? a / b : 0);
const f2 = (x: number) => x.toFixed(2);
const f1 = (x: number) => x.toFixed(1);

type Col = { key: string; label: string; hint?: string; value: (l: Line) => string; tone?: (l: Line) => string | undefined };
const signed = (x: number) => (x > 0 ? "text-ok" : x < 0 ? "text-danger" : "text-fg-3");

export default async function LobbyGamePage(props: PageProps<"/lobbies/games/[id]">) {
  const t = await getT();
  const { id } = await props.params;
  if (!UUID.test(id)) notFound();
  const game = await getGame(id);
  if (!game) notFound();
  const sp = await props.searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  // какую карту показываем: 0 — весь матч
  const mapParam = Number(one("map"));
  const onlyMap = Number.isInteger(mapParam) && mapParam >= 1 && mapParam <= game.maps.length ? mapParam : 0;
  const tab = one("tab") === "stats" ? "stats" : "overview";
  const VIEWS = ["general", "extended", "entry", "trades", "clutch"] as const;
  const view = (VIEWS as readonly string[]).includes(one("view")) ? (one("view") as (typeof VIEWS)[number]) : "general";
  const flat = one("sort") === "players";

  const [{ data: lobby }, { data: rows }, { data: factRows }, images, demoInfo] = await Promise.all([
    db().from("lobbies").select("code, status").eq("id", game.lobby_id).maybeSingle(),
    db().from("lobby_player_stats").select("map_number, steam_id, team, name, kills, deaths, assists, damage, headshot_kills, rounds_played, kast, mvp, clutch_wins, first_kills, raw").eq("game_id", game.id),
    // факты по раундам из лога сервера (у старых игр их нет) — Swing, первые смерти, размены
    db().from("lobby_round_facts").select("map_number, steam_id, rounds, kast, first_kills, first_deaths, trade_kills, flash_assists, sides").eq("game_id", game.id),
    getMapImages(),
    // демо сыгранных карт лежат на серверном ПК — ссылки как на странице турнирного матча
    getMatchDemos(game.matchzy_id).catch(() => ({ demos: [], online: false })),
  ]);
  const demos = demoInfo.demos.filter((d) => game.maps[d.mapNumber - 1]?.status === "finished");
  // хайлайты Allstar: лучшие моменты игроков этой игры
  const gameClips = await clipsOfGame({ lobbyGameId: game.id }, isAdmin(await getCurrentPlayer())).catch(() => []);
  const allStats = (rows ?? []) as unknown as Stat[];
  const facts = new Map(((factRows ?? []) as unknown as Fact[]).map((f) => [`${f.map_number}:${f.steam_id}`, f]));
  // номера карт в статистике идут с нуля или с единицы — приводим к порядку карт серии
  const base = allStats.length ? Math.min(...allStats.map((row) => row.map_number)) : 0;
  const stats = onlyMap ? allStats.filter((row) => row.map_number - base + 1 === onlyMap) : allStats;
  const swingOn = seasonOf(game.finished_at ?? new Date().toISOString()) >= RATING3_FROM;
  const lines = buildLines(stats, facts, swingOn);
  const cup = game.settings.cup_of;

  const roster = [...game.team1.players, ...game.team2.players];
  const nickOf = new Map(roster.map((player) => [player.steam_id, player.nickname]));
  const steamIds = [...new Set([...roster.map((p) => p.steam_id), ...lines.map((l) => l.steam_id)])];
  const { data: people } = steamIds.length ? await db().from("players").select("steam_id, avatar_url, faceit_elo, premium_until, is_admin").in("steam_id", steamIds) : { data: [] };
  const person = new Map((people ?? []).map((p) => [p.steam_id, p]));
  const plus = (steamId: string) => isPremium(person.get(steamId)?.premium_until);
  const adm = (steamId: string) => !!person.get(steamId)?.is_admin;
  const nameOf = (l: { steam_id: string; name?: string | null }) => nickOf.get(l.steam_id) ?? l.name ?? l.steam_id;

  const winner = game.winner;
  const byRating = (a: Line, b: Line) => b.rating - a.rating || b.kills - a.kills;
  const teamLines = (team: 1 | 2) => lines.filter((l) => l.team === team).sort(byRating);
  const headMap = (onlyMap ? game.maps[onlyMap - 1] : game.maps[0])?.map ?? "de_mirage";
  const hasSwing = lines.some((l) => l.swingRounds > 0);

  // адрес этой же страницы с другими параметрами (пустое значение параметр убирает)
  const href = (patch: Record<string, string | number | null>) => {
    const q = new URLSearchParams();
    const cur: Record<string, string | number | null> = { tab: tab === "stats" ? "stats" : null, map: onlyMap || null, view: view === "general" ? null : view, sort: flat ? "players" : null, ...patch };
    for (const [k, v] of Object.entries(cur)) if (v) q.set(k, String(v));
    const s = q.toString();
    return `/lobbies/games/${game.id}${s ? `?${s}` : ""}`;
  };

  const teamAvg = (team: 1 | 2) => {
    const list = teamLines(team);
    const sum = (f: (l: Line) => number) => list.reduce((acc, l) => acc + f(l), 0);
    const elos = (team === 1 ? game.team1 : game.team2).players.map((p) => person.get(p.steam_id)?.faceit_elo ?? 0).filter(Boolean);
    return {
      elo: elos.length ? Math.round(elos.reduce((a, b) => a + b, 0) / elos.length) : null,
      rating: list.length ? sum((l) => l.rating) / list.length : 0,
      kd: per(sum((l) => l.kills), sum((l) => l.deaths)),
      adr: list.length ? sum((l) => per(l.damage, l.rounds)) / list.length : 0,
    };
  };

  const ratingCell = (l: Line) => (
    <span className={cn("num inline-block min-w-[46px] rounded-[6px] px-2 py-0.5 text-center font-semibold", l.rating >= 1.15 ? "bg-ok/15 text-ok" : l.rating < 0.9 ? "bg-danger/10 text-danger" : "bg-ink/[0.06] text-fg")}>{f2(l.rating)}</span>
  );

  const columns: Record<(typeof VIEWS)[number], Col[]> = {
    general: [
      ...(hasSwing ? [{ key: "swing", label: "Swing", hint: t("Средний вклад в шанс победы раунда, п.п. за раунд"), value: (l: Line) => (l.swingRounds ? `${l.swingSum >= 0 ? "+" : ""}${f2(per(100 * l.swingSum, l.swingRounds))}%` : "—"), tone: (l: Line) => (l.swingRounds ? signed(l.swingSum) : undefined) }] : []),
      { key: "k", label: t("У"), hint: t("Убийства"), value: (l) => String(l.kills) },
      { key: "d", label: t("С"), hint: t("Смерти"), value: (l) => String(l.deaths) },
      { key: "a", label: t("А"), hint: t("Помощь в убийстве"), value: (l) => String(l.assists) },
      { key: "adr", label: "ADR", hint: t("Средний урон за раунд"), value: (l) => f1(per(l.damage, l.rounds)) },
      { key: "kd", label: t("У/С"), hint: t("Убийств на смерть"), value: (l) => f2(per(l.kills, Math.max(1, l.deaths))) },
      { key: "kr", label: t("У/Р"), hint: t("Убийств за раунд"), value: (l) => f2(per(l.kills, l.rounds)) },
      { key: "hs", label: t("ХШ"), hint: t("Убийства в голову"), value: (l) => String(l.hs) },
      { key: "hsp", label: t("ХШ %"), value: (l) => `${f1(per(100 * l.hs, l.kills))}%` },
      { key: "k5", label: t("5к"), value: (l) => String(l.k5) },
      { key: "k4", label: t("4к"), value: (l) => String(l.k4) },
      { key: "k3", label: t("3к"), value: (l) => String(l.k3) },
      { key: "k2", label: t("2к"), value: (l) => String(l.k2) },
      { key: "mvp", label: "MVP", value: (l) => String(l.mvp) },
    ],
    extended: [
      { key: "kast", label: "KAST", hint: t("Доля раундов с убийством, помощью, выживанием или разменом"), value: (l) => (l.kast ? `${f1(per(100 * l.kast, l.rounds))}%` : "—") },
      { key: "dmg", label: t("Урон"), value: (l) => String(l.damage) },
      { key: "util", label: t("Урон гранатами"), value: (l) => String(l.utility) },
      { key: "flashed", label: t("Ослепил врагов"), value: (l) => String(l.flashed) },
      { key: "fa", label: t("Флеш-ассисты"), value: (l) => String(l.flashAssists) },
      { key: "plants", label: t("Установки бомбы"), value: (l) => String(l.plants) },
      { key: "defuses", label: t("Разминирования"), value: (l) => String(l.defuses) },
      { key: "rounds", label: t("Раундов"), value: (l) => String(l.rounds) },
    ],
    entry: [
      { key: "fk", label: t("Первые убийства"), value: (l) => String(l.firstKills) },
      { key: "fd", label: t("Первые смерти"), value: (l) => String(l.firstDeaths) },
      { key: "fdiff", label: "±", value: (l) => `${l.firstKills - l.firstDeaths > 0 ? "+" : ""}${l.firstKills - l.firstDeaths}`, tone: (l) => signed(l.firstKills - l.firstDeaths) },
      { key: "fwin", label: t("Выиграно первых дуэлей"), value: (l) => (l.firstKills + l.firstDeaths ? `${Math.round(per(100 * l.firstKills, l.firstKills + l.firstDeaths))}%` : "—") },
      { key: "fshare", label: t("Раундов с первой дуэлью"), value: (l) => `${Math.round(per(100 * (l.firstKills + l.firstDeaths), l.rounds))}%` },
    ],
    trades: [
      { key: "tr", label: t("Размены"), hint: t("Убийства в отместку за только что погибшего своего"), value: (l) => String(l.trades) },
      { key: "trr", label: t("Разменов за раунд"), value: (l) => f2(per(l.trades, l.rounds)) },
      { key: "trk", label: t("Доля от убийств"), value: (l) => `${Math.round(per(100 * l.trades, l.kills))}%` },
      { key: "ast", label: t("Помощь"), value: (l) => String(l.assists) },
      { key: "fa2", label: t("Флеш-ассисты"), value: (l) => String(l.flashAssists) },
    ],
    clutch: [
      { key: "cl", label: t("Клатчей выиграно"), value: (l) => String(l.clutches) },
      ...([0, 1, 2, 3, 4] as const).map((i) => ({ key: `v${i}`, label: `1v${i + 1}`, value: (l: Line) => String(l.v[i]) })),
    ],
  };
  const VIEW_LABEL: Record<(typeof VIEWS)[number], string> = { general: t("Общее"), extended: t("Расширенное"), entry: t("Энтри"), trades: t("Размены"), clutch: t("Клатчи") };

  const playerCell = (l: { steam_id: string; name?: string | null; team?: number }) => (
    <Link href={`/players/${l.steam_id}`} className="flex min-w-0 items-center gap-2.5 font-medium text-fg hover:text-accent">
      <Avatar src={person.get(l.steam_id)?.avatar_url} name={nameOf(l)} size="sm" />
      <span className="truncate">{nameOf(l)}</span>
      {adm(l.steam_id) && <AdminBadge compact />}
      {plus(l.steam_id) && <PlusBadge compact />}
    </Link>
  );

  const statTable = (list: Line[], withTeam: boolean) => (
    <Panel padded={false} className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className={cn(DATA_TABLE, "min-w-[820px]")}>
          <thead>
            <tr>
              <th>{t("Игрок")}</th>
              <th className="!text-right">ELO</th>
              <th className="!text-right">{t("Рейтинг")}</th>
              {columns[view].map((c) => (
                <th key={c.key} className="!text-right" title={c.hint}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={3 + columns[view].length} className="px-4 py-6 text-center text-fg-3">{t("Статистики нет")}</td>
              </tr>
            )}
            {list.map((l) => (
              <tr key={l.steam_id}>
                <td>
                  <div className="flex items-center gap-2">
                    {withTeam && <span className={cn("size-2 shrink-0 rounded-full", l.team === 1 ? "bg-warn" : "bg-steel")} aria-hidden />}
                    {playerCell(l)}
                  </div>
                </td>
                <td className="num text-right text-fg-2">{person.get(l.steam_id)?.faceit_elo ?? "—"}</td>
                <td className="text-right">{ratingCell(l)}</td>
                {columns[view].map((c) => (
                  <td key={c.key} className={cn("num text-right", c.tone?.(l))}>{c.value(l)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );

  // «Твой итог» — тому, кто сам играл в этом матче: место, цифры, чем отличился и как сдвинулся рейтинг Микса
  const viewer = game.status === "finished" && !onlyMap ? await getCurrentPlayer() : null;
  const mine = viewer ? (lines.find((l) => l.steam_id === viewer.steam_id) ?? null) : null;
  const myPlace = mine ? [...lines].sort(byRating).findIndex((l) => l.steam_id === mine.steam_id) + 1 : 0;
  const myFeats = mine
    ? allStats
        .filter((row) => row.steam_id === mine.steam_id)
        .sort((a, b) => a.map_number - b.map_number)
        .flatMap((row) => {
          const line = buildLines([row], facts, swingOn)[0];
          const map = game.maps[row.map_number - base]?.map ?? null;
          return featsOf({ kills: row.kills, rounds_played: row.rounds_played, k5: Number(row.raw?.["5k"] ?? 0) || 0, clutch_wins: row.clutch_wins, damage: row.damage, headshot_kills: row.headshot_kills, rating: line?.rating ?? 0 }).map((f) => ({ ...f, map, label: null }));
        })
    : [];
  // рейтинг Микса до и после этой игры; профиль лежит в кэше до двух минут — сразу после игры сдвига может ещё не быть
  const myMix = mine && (game.settings.pot || cup) ? await getTwentyProfile(mine.steam_id).catch(() => null) : null;
  const mixIdx = myMix ? myMix.matches.findIndex((m) => m.game_id === game.id) : -1;
  const mixAfter = mixIdx >= 0 ? myMix!.matches[mixIdx].total : null;
  const mixBefore = mixIdx >= 0 ? (myMix!.matches.slice(mixIdx).find((m) => m.game_id !== game.id)?.total ?? null) : null;
  const myClip = mine ? gameClips.find((c) => c.steamId === mine.steam_id) : undefined;

  // лидеры матча
  const top = (f: (l: Line) => number) => [...lines].sort((a, b) => f(b) - f(a))[0];
  const mvp = lines.length ? [...lines].sort((a, b) => (winner ? Number(b.team === winner) - Number(a.team === winner) : 0) || byRating(a, b))[0] : null;
  const leaders: { who: Line; value: string; label: string }[] = lines.length
    ? [
        { who: top((l) => l.kills), value: String(top((l) => l.kills).kills), label: t("Больше всех убийств") },
        { who: top((l) => l.damage), value: String(top((l) => l.damage).damage), label: t("Наибольший урон") },
        { who: top((l) => per(l.kast, l.rounds)), value: `${f1(per(100 * top((l) => per(l.kast, l.rounds)).kast, top((l) => per(l.kast, l.rounds)).rounds))}%`, label: "KAST" },
        { who: top((l) => l.firstKills), value: String(top((l) => l.firstKills).firstKills), label: t("Первые убийства") },
      ]
    : [];

  const overviewTeam = (team: 1 | 2) => {
    const squad = team === 1 ? game.team1 : game.team2;
    const byId = new Map(lines.map((l) => [l.steam_id, l]));
    const list = [...squad.players].sort((a, b) => (byId.get(b.steam_id)?.rating ?? 0) - (byId.get(a.steam_id)?.rating ?? 0));
    return (
      <div>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <span className="text-title text-fg">{t("Игроки")}</span>
          <span className="truncate text-meta text-fg-3">{squad.name}{squad.bots.length > 0 ? ` · ${t("+ {n} бот(а)", { n: squad.bots.length })}` : ""}</span>
        </div>
        <div className="space-y-1.5">
          {list.map((p) => {
            const l = byId.get(p.steam_id);
            const cells: [string, string][] = l
              ? [
                  [f2(l.rating), t("Рейтинг")],
                  [`${l.kills}/${l.deaths}/${l.assists}`, t("У/С/А")],
                  [f2(per(l.kills, Math.max(1, l.deaths))), t("У/С")],
                  [f2(per(l.kills, l.rounds)), t("У/Р")],
                  [f1(per(l.damage, l.rounds)), "ADR"],
                  [`${Math.round(per(100 * l.hs, l.kills))}%`, t("ХШ")],
                  [l.kast ? `${Math.round(per(100 * l.kast, l.rounds))}%` : "—", "KAST"],
                  ...(hasSwing ? ([[l.swingRounds ? `${l.swingSum >= 0 ? "+" : ""}${f1(per(100 * l.swingSum, l.swingRounds))}%` : "—", "Swing"]] as [string, string][]) : []),
                  [String(l.mvp), "MVP"],
                ]
              : [];
            return (
              <div key={p.steam_id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control border bg-surface px-3 py-2", mvp?.steam_id === p.steam_id ? "border-accent/50" : plus(p.steam_id) ? "border-premium/45" : "border-line-subtle")}>
                <Avatar src={person.get(p.steam_id)?.avatar_url} name={p.nickname} size="sm" />
                <div className="w-[150px] shrink-0">
                  <div className="flex items-center gap-2">
                    <Link href={`/players/${p.steam_id}`} className={cn("min-w-0 truncate text-[14px] font-semibold hover:text-accent", plus(p.steam_id) ? "text-premium" : "text-fg")}>{p.nickname}</Link>
                    {adm(p.steam_id) && <AdminBadge />}
                    {plus(p.steam_id) && <PlusBadge />}
                    {mvp?.steam_id === p.steam_id && <span className="rounded-[5px] bg-accent/15 px-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-accent">MVP</span>}
                  </div>
                  <div className="num text-[11px] text-fg-3" title="FACEIT ELO">ELO {person.get(p.steam_id)?.faceit_elo ?? "—"}</div>
                </div>
                {cells.length > 0 ? (
                  <div className="grid min-w-[300px] flex-1 gap-x-2" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}>
                    {cells.map(([value, label], i) => (
                      <div key={label} className="text-center">
                        <div className={cn("num text-[13px] font-semibold", i === 0 ? (l && l.rating >= 1.15 ? "text-ok" : l && l.rating < 0.9 ? "text-danger" : "text-fg") : "text-fg")}>{value}</div>
                        <div className="text-[10px] uppercase tracking-[0.04em] text-fg-3">{label}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="text-[12px] text-fg-3">{t("Статистики нет")}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const headTeam = (team: 1 | 2) => {
    const squad = team === 1 ? game.team1 : game.team2;
    const avg = teamAvg(team);
    const right = team === 2;
    return (
      <div className={cn("min-w-0", right ? "text-left" : "text-right")}>
        <div className={cn("h-4 text-[11px] font-bold uppercase tracking-[0.18em] text-accent", winner !== team && "invisible")}>{t("Победитель")}</div>
        <div className={cn("mt-1 truncate text-[20px] font-bold text-white [text-shadow:0_1px_8px_rgb(0_0_0/0.6)] sm:text-[28px]", winner && winner !== team && "opacity-70")}>{squad.name}</div>
        {lines.length > 0 && (
          <div className={cn("num mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-white/80", right ? "justify-start" : "justify-end")}>
            {avg.elo != null && <span>ELO {avg.elo}</span>}
            <span>{t("Рейтинг")} {f2(avg.rating)}</span>
            <span>{t("У/С")} {f2(avg.kd)}</span>
            <span>ADR {f1(avg.adr)}</span>
          </div>
        )}
      </div>
    );
  };

  const tabLink = (key: "overview" | "stats", label: string) => (
    <Link href={href({ tab: key === "stats" ? "stats" : null })} scroll={false} aria-current={tab === key ? "page" : undefined} className={cn("border-b-2 px-1 pb-3 pt-1 text-[14px] font-semibold uppercase tracking-[0.08em] transition-colors", tab === key ? "border-accent text-accent" : "border-transparent text-fg-3 hover:text-fg")}>
      {label}
    </Link>
  );

  const isNew = await newUi();
  const links = (
    <>
      {cup?.code && (
        <Button href={`/twenty?lobby=${cup.code}`} variant="ghost" size="sm">{t("Рейтинг игроков этого лобби")}</Button>
      )}
      {/* матч большого лобби играется в своей комнате, и после игры она закрыта: возвращаем к сетке большого лобби.
          У обычного лобби ссылка есть, пока оно открыто */}
      {cup?.code ? (
        <Button href={`/lobby/${cup.code}`} variant="secondary" size="sm">{t("К сетке · лобби #{code}", { code: cup.code })}</Button>
      ) : (
        lobby?.code && lobby.status !== "closed" && (
          <Button href={`/lobby/${lobby.code}`} variant="secondary" size="sm">{t("В лобби #{code}", { code: lobby.code })}</Button>
        )
      )}
    </>
  );
  const heroTeam = (team: 1 | 2): HeroTeam => {
    const avg = teamAvg(team);
    return { name: (team === 1 ? game.team1 : game.team2).name, score: team === 1 ? game.team1_score : game.team2_score, won: winner === team, facts: lines.length ? [avg.elo != null && `ELO ${avg.elo}`, `${t("Рейтинг")} ${f2(avg.rating)}`, `ADR ${f1(avg.adr)}`].filter(Boolean).join(" · ") : "" };
  };
  const squadOf = (team: 1 | 2): Squad => {
    const squad = team === 1 ? game.team1 : game.team2;
    const byId = new Map(lines.map((l) => [l.steam_id, l]));
    const shown = onlyMap ? game.maps[onlyMap - 1] : null;
    return {
      name: squad.name,
      won: shown ? (team === 1 ? shown.team1_score > shown.team2_score : shown.team2_score > shown.team1_score) : winner === team,
      score: shown ? (team === 1 ? shown.team1_score : shown.team2_score) : team === 1 ? game.team1_score : game.team2_score,
      bots: squad.bots.length > 0 ? t("+ {n} бот(а)", { n: squad.bots.length }) : null,
      rows: [...squad.players]
        .sort((a, b) => (byId.get(b.steam_id)?.rating ?? 0) - (byId.get(a.steam_id)?.rating ?? 0))
        .map((p) => {
          const l = byId.get(p.steam_id);
          return {
            steam_id: p.steam_id,
            nick: p.nickname,
            avatar: person.get(p.steam_id)?.avatar_url ?? null,
            elo: person.get(p.steam_id)?.faceit_elo ?? null,
            marks: [mvp?.steam_id === p.steam_id && "MVP", adm(p.steam_id) && t("Админ"), plus(p.steam_id) && "Plus"].filter((x): x is string => !!x),
            rating: l?.rating ?? null,
            cells: l
              ? [
                  `${l.kills}/${l.deaths}/${l.assists}`,
                  f2(per(l.kills, Math.max(1, l.deaths))),
                  f1(per(l.damage, l.rounds)),
                  `${Math.round(per(100 * l.hs, l.kills))}%`,
                  l.kast ? `${Math.round(per(100 * l.kast, l.rounds))}%` : "—",
                  ...(hasSwing ? [l.swingRounds ? `${l.swingSum >= 0 ? "+" : ""}${f1(per(100 * l.swingSum, l.swingRounds))}%` : "—"] : []),
                  String(l.mvp),
                ]
              : null,
          };
        }),
    };
  };

  return (
    <Container width="match" className="space-y-4 pb-12 pt-5">
      {/* игра на банк и матч большого лобби — это «Микс», а не раздел «Лобби» */}
      <NavSection href={game.settings.pot || cup ? "/twenty" : null} />
      {isNew ? (
        <>
          <div className="nx-m-top">
            <h1 className="sr-only">{`${game.team1.name} ${game.team1_score}:${game.team2_score} ${game.team2.name}`}</h1>
            <nav className="ds-tabs" aria-label={t("Разделы комнаты матча")}>
              <div className="flex">
                {(["overview", "stats"] as const).map((key) => (
                  <Link key={key} href={href({ tab: key === "stats" ? "stats" : null })} scroll={false} aria-current={tab === key ? "page" : undefined} className="inline-flex items-center">
                    {key === "stats" ? t("Статистика") : t("Обзор")}
                  </Link>
                ))}
              </div>
            </nav>
            <div className="flex flex-wrap gap-2">
              {tab === "overview" && demos.length > 0 && (
                <Button href="#demo" variant="secondary" size="sm">
                  {t("Скачать демо")}
                </Button>
              )}
              {links}
            </div>
          </div>
          <MatchHero
            teams={[heroTeam(1), heroTeam(2)]}
            note={[`BO${game.best_of}`, game.finished_at ? formatDateTime(game.finished_at, t.lang) : game.status === "cancelled" ? t("Матч отменён.") : t("Матч ещё идёт.")].join(" · ")}
            maps={[
              { key: "all", label: t("Весь матч"), score: null, image: null, href: href({ map: null }), active: !onlyMap },
              ...game.maps.flatMap((m, i) => (m.status === "pending" ? [] : [{ key: String(i), label: mapLabel(m.map), score: `${m.team1_score}:${m.team2_score}`, image: images[m.map] ?? null, href: href({ map: i + 1 }), active: onlyMap === i + 1 }])),
            ]}
            t={t}
          />
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line-subtle">
            <h1 className="pb-3 text-title font-semibold text-fg">{t("Комната матча")}</h1>
            <nav className="flex gap-8" aria-label={t("Разделы комнаты матча")}>
              {tabLink("overview", t("Обзор"))}
              {tabLink("stats", t("Статистика"))}
            </nav>
            <div className="flex flex-wrap gap-2 pb-3">
              {links}
            </div>
          </div>

          {/* шапка: команды и счёт на фоне карты */}
          <MapThumb map={headMap} image={images[headMap]} className="rounded-surface border border-line-subtle">
            {/* тёмная подложка: шапка лежит на фото карты, белый текст должен читаться и в светлой теме */}
            <div className="relative bg-black/55 px-4 py-6 sm:px-8 sm:py-8">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-medium text-white/85">
                <span>{t(MODES[game.settings.mode].label)} · BO{game.best_of} · {t("Неофициальный матч")}</span>
                <span>{game.finished_at ? formatDateTime(game.finished_at, t.lang) : game.status === "cancelled" ? t("Матч отменён.") : t("Матч ещё идёт.")}</span>
              </div>
              <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 sm:gap-10">
                {headTeam(1)}
                <div className="num flex items-baseline gap-3 text-[52px] font-extrabold italic leading-none text-white [text-shadow:0_2px_12px_rgb(0_0_0/0.7)] sm:text-[84px]">
                  <span className={cn(winner === 1 && "text-[#7CFF4F]", winner === 2 && "opacity-60")}>{game.team1_score}</span>
                  <span className="text-white/60">:</span>
                  <span className={cn(winner === 2 && "text-[#7CFF4F]", winner === 1 && "opacity-60")}>{game.team2_score}</span>
                </div>
                {headTeam(2)}
              </div>
            </div>
          </MapThumb>
        </>
      )}

      {mine && (
        <section aria-label={t("Твой итог")} className={cn("flex flex-wrap items-center gap-x-6 gap-y-3 rounded-surface border bg-surface px-4 py-3.5 sm:px-5", winner === mine.team ? "border-ok/45" : "border-line-subtle")}>
          <div className="min-w-[120px]">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-accent">{t("Твой итог")}</div>
            <div className={cn("text-[20px] font-extrabold leading-tight", winner === mine.team ? "text-ok" : winner ? "text-danger" : "text-fg")}>{winner === mine.team ? t("Победа") : winner ? t("Поражение") : t("Ничья")}</div>
            <div className="text-meta text-fg-3">{t("{place} место из {total} по рейтингу", { place: myPlace, total: lines.length })}</div>
          </div>
          <div className="text-center">
            <div className={cn("num rounded-control px-3 py-1.5 text-[26px] font-extrabold leading-none", mine.rating >= 1.15 ? "bg-ok/15 text-ok" : mine.rating < 0.9 ? "bg-danger/10 text-danger" : "bg-ink/[0.06] text-fg")}>{f2(mine.rating)}</div>
            <div className="mt-1 text-[10px] uppercase tracking-[0.04em] text-fg-3">{t("Рейтинг F16")}</div>
          </div>
          {(
            [
              [`${mine.kills}/${mine.deaths}/${mine.assists}`, t("У/С/А")],
              [f1(per(mine.damage, mine.rounds)), "ADR"],
              [`${Math.round(per(100 * mine.hs, mine.kills))}%`, t("ХШ")],
            ] as [string, string][]
          ).map(([value, label]) => (
            <div key={label} className="text-center">
              <div className="num text-[17px] font-bold text-fg">{value}</div>
              <div className="text-[10px] uppercase tracking-[0.04em] text-fg-3">{label}</div>
            </div>
          ))}
          {mixAfter != null && (
            <div className="text-center" title={t("Общий рейтинг в Миксе до этой игры и после неё")}>
              <div className="num text-[17px] font-bold text-fg">
                {mixBefore != null && <span className="text-fg-3">{f2(mixBefore)} → </span>}
                {f2(mixAfter)}
                {mixBefore != null && Math.abs(mixAfter - mixBefore) >= 0.005 && <span className={cn("ml-1.5 text-[13px]", mixAfter > mixBefore ? "text-ok" : "text-danger")}>{mixAfter > mixBefore ? "+" : "−"}{f2(Math.abs(mixAfter - mixBefore))}</span>}
              </div>
              <div className="text-[10px] uppercase tracking-[0.04em] text-fg-3">{t("Рейтинг Микса")}</div>
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            {myFeats.map((f, i) => (
              <span key={i} className="rounded-chip bg-gold/[0.14] px-2 py-1 text-[12.5px] font-semibold text-gold">{feedText(f, t)}</span>
            ))}
            {myClip && <Button href={href({ clip: myClip.id })} scroll={false} variant="secondary" size="sm">{t("Мой хайлайт")}</Button>}
            <Button href={`/players/${mine.steam_id}?tab=mix`} variant="ghost" size="sm">{t("Мой профиль")}</Button>
          </div>
        </section>
      )}

      {/* карты серии: нажатие — цифры только за эту карту */}
      {!isNew && (
        <div className="flex flex-wrap items-center gap-2">
          <Button href={href({ map: null })} scroll={false} variant={onlyMap ? "secondary" : "primary"} size="sm">{t("Весь матч")}</Button>
          {/* карта, до которой серия не дошла (2:0 в BO3), в сыгранном матче не показывается: статистики по ней нет */}
          {game.maps.map((map, i) =>
            map.status === "pending" && game.status !== "live" && game.status !== "waiting" && game.status !== "veto" ? null : (
              <Button key={i} href={href({ map: i + 1 })} scroll={false} variant={onlyMap === i + 1 ? "primary" : "secondary"} size="sm">
                {mapLabel(map.map)}{map.status !== "pending" ? ` ${map.team1_score}:${map.team2_score}` : ""}
              </Button>
            ),
          )}
        </div>
      )}

      {tab === "overview" ? (
        <div className="space-y-4">
          {/* составы рядом, на всю ширину: цифры каждого игрока в одну строку */}
          {isNew ? (
            <>
              {mvp && (
                <MatchMvp
                  title={onlyMap ? t("Лучший игрок карты") : t("Лучший игрок матча")}
                  card={{ steam_id: mvp.steam_id, nickname: nameOf(mvp), avatar_url: person.get(mvp.steam_id)?.avatar_url?.replace(/_medium\.jpg$/, "_full.jpg") ?? null, rating: mvp.rating, maps: mvp.kills, adr: per(mvp.damage, mvp.rounds), role: (mvp.team === 1 ? game.team1 : game.team2).name }}
                  labels={{ adr: "ADR", maps: t("убийств") }}
                  cells={[
                    [`${mvp.kills}/${mvp.deaths}/${mvp.assists}`, t("У/С/А")],
                    [`${Math.round(per(100 * mvp.hs, mvp.kills))}%`, t("ХШ")],
                    [mvp.kast ? `${Math.round(per(100 * mvp.kast, mvp.rounds))}%` : "—", "KAST"],
                    [String(mvp.clutches), t("Клатчи")],
                  ]}
                  leaders={leaders.map((x) => ({ label: x.label, value: x.value, nick: nameOf(x.who), avatar: person.get(x.who.steam_id)?.avatar_url ?? null, steam_id: x.who.steam_id }))}
                />
              )}
              <MatchSquads
                squads={[squadOf(1), squadOf(2)]}
                columns={[{ label: t("У/С/А"), hint: t("Убийства, смерти, помощь") }, { label: t("У/С"), hint: t("Убийств на смерть") }, { label: "ADR", hint: t("Средний урон за раунд") }, { label: t("ХШ"), hint: t("Убийства в голову") }, { label: "KAST", hint: t("Доля раундов с убийством, помощью, выживанием или разменом") }, ...(hasSwing ? [{ label: "Swing", hint: t("Средний вклад в шанс победы раунда, п.п. за раунд") }] : []), { label: "MVP" }]}
                t={t}
              />
            </>
          ) : (
            <div className="grid items-start gap-4 xl:grid-cols-2">
              {overviewTeam(1)}
              {overviewTeam(2)}
            </div>
          )}
          {/* сервер, карты серии и демо — одной полосой под составами */}
          {isNew ? (
            <DemoPanel
              online={demoInfo.online}
              items={demos.map((d) => {
                const map = game.maps[d.mapNumber - 1].map;
                return {
                  key: d.file,
                  label: `${mapLabel(map)}${d.parts > 1 ? `, ${t("ч. {n}", { n: d.part })}` : ""}`,
                  image: images[map] ?? null,
                  size: t("{n} МБ", { n: Math.max(1, Math.round(d.size / 1e6)) }),
                  href: `/lobbies/games/${game.id}/demo?f=${encodeURIComponent(d.file)}`,
                  file: demoFileName(game.matchzy_id!, d.mapNumber, map, d.part, d.parts),
                };
              })}
            />
          ) : (
            <div className="grid items-stretch gap-3 lg:grid-cols-[220px_minmax(0,1fr)_minmax(0,1fr)]">
              <div className="rounded-surface border border-line-subtle bg-surface px-4 py-3">
                <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-fg-3">{t("Сервер")}</div>
                <div className="mt-1 text-[14px] font-medium text-fg">F16 Arena · {t("сервер клуба")}</div>
                <Link href={href({ tab: "stats" })} className="mt-2 inline-block text-[13px] font-semibold text-accent hover:underline">{t("Статистика матча")} →</Link>
              </div>
              <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.max(1, game.maps.filter((m) => m.status !== "pending").length)}, minmax(0, 1fr))` }}>
                {game.maps.map((map, i) =>
                  map.status === "pending" ? null : (
                    <Link key={i} href={href({ map: onlyMap === i + 1 ? null : i + 1 })} scroll={false}>
                      <MapThumb map={map.map} image={images[map.map]} className={cn("h-full min-h-[72px] rounded-surface border transition-colors", onlyMap === i + 1 ? "border-accent" : "border-line-subtle hover:border-line-strong")}>
                        <span className="absolute bottom-2 left-3 text-[14px] font-semibold">{mapLabel(map.map)}</span>
                        <span className="num absolute right-3 top-2 text-[18px] font-semibold">{map.team1_score}:{map.team2_score}</span>
                      </MapThumb>
                    </Link>
                  ),
                )}
              </div>
              <div className="rounded-surface border border-line-subtle bg-surface px-4 py-3">
                <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-accent">{t("Смотреть демо")}</div>
                {demos.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                    {demos.map((d) => {
                      const label = `${mapLabel(game.maps[d.mapNumber - 1].map)}${d.parts > 1 ? ` · ${t("ч. {n}", { n: d.part })}` : ""}`;
                      return demoInfo.online ? (
                        <a key={d.file} href={`/lobbies/games/${game.id}/demo?f=${encodeURIComponent(d.file)}`} rel="nofollow" className="font-medium text-fg hover:text-accent">
                          {label} · {t("{n} МБ", { n: Math.max(1, Math.round(d.size / 1e6)) })}
                        </a>
                      ) : (
                        <span key={d.file} className="text-fg-4">{label} — {t("сервер выключен")}</span>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-1 text-[13px] text-fg-3">{t("Демо появятся после карты.")}</div>
                )}
                <p className="mt-1.5 text-[11px] leading-snug text-fg-3">
                  {t("Демо хранятся 7 дней после игры.")}{" "}
                  {t("Открыть в CS2: положите файл в папку game\\csgo и введите в консоли playdemo имя_файла.")}
                </p>
              </div>
            </div>
          )}
          {gameClips.length > 0 && (
            <div>
              {isNew ? <h2 className="ds-h2 mb-3 mt-8">{t("Хайлайты матча")}</h2> : <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-accent">{t("Хайлайты матча")}</div>}
              <ClipGrid clips={gameClips} where="matchResults" showPlayer openId={one("clip") || null} className="lg:grid-cols-5" />
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {mvp && (
            <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-surface border border-accent/40 bg-surface px-4 py-3">
                <Avatar src={person.get(mvp.steam_id)?.avatar_url} name={nameOf(mvp)} size="md" />
                <div className="min-w-[110px] flex-1">
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-accent">★ MVP {onlyMap ? t("карты") : t("матча")}</div>
                  <Link href={`/players/${mvp.steam_id}`} className="block truncate text-[18px] font-bold leading-tight text-fg hover:text-accent">{nameOf(mvp)}</Link>
                </div>
                {(
                  [
                    [`${mvp.kills}/${mvp.deaths}/${mvp.assists}`, t("У/С/А")],
                    [f1(per(mvp.damage, mvp.rounds)), "ADR"],
                    [`${f1(per(100 * mvp.hs, mvp.kills))}%`, t("ХШ %")],
                    [mvp.swingRounds ? `${mvp.swingSum >= 0 ? "+" : ""}${f2(per(100 * mvp.swingSum, mvp.swingRounds))}%` : mvp.kast ? `${f1(per(100 * mvp.kast, mvp.rounds))}%` : "—", mvp.swingRounds ? "Swing" : "KAST"],
                  ] as [string, string][]
                ).map(([value, label]) => (
                  <div key={label} className="text-right">
                    <div className="num text-[15px] font-semibold text-fg">{value}</div>
                    <div className="text-[10px] uppercase tracking-[0.04em] text-fg-3">{label}</div>
                  </div>
                ))}
                <div className="text-right">
                  <div className="num text-[26px] font-bold leading-none text-accent">{f2(mvp.rating)}</div>
                  <div className="mt-0.5 text-[10px] uppercase tracking-[0.04em] text-fg-3">{t("Рейтинг F16")}</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
                {leaders.map((x) => (
                  <div key={x.label} className="flex items-center gap-2.5 rounded-control border border-line-subtle bg-surface px-3 py-2">
                    <span className={cn("h-8 w-1 shrink-0 rounded-full", x.who.team === 1 ? "bg-warn" : "bg-steel")} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="num text-[17px] font-bold leading-tight text-fg">{x.value}</div>
                      <div className="truncate text-[11px] text-fg-3">{x.label}</div>
                      <div className="truncate text-[12px] font-medium text-fg-2">{nameOf(x.who)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {VIEWS.map((v) => (
                <Button key={v} href={href({ view: v === "general" ? null : v })} scroll={false} variant={view === v ? "primary" : "ghost"} size="sm">{VIEW_LABEL[v]}</Button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button href={href({ sort: null })} scroll={false} variant={flat ? "ghost" : "secondary"} size="sm">{t("По командам")}</Button>
              <Button href={href({ sort: "players" })} scroll={false} variant={flat ? "secondary" : "ghost"} size="sm">{t("По игрокам")}</Button>
            </div>
          </div>

          {flat ? (
            statTable([...lines].sort(byRating), true)
          ) : (
            ([1, 2] as const).map((team) => {
              const squad = team === 1 ? game.team1 : game.team2;
              const avg = teamAvg(team);
              return (
                <section key={team} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className={cn("num text-[22px] font-bold", winner === team ? "text-accent" : "text-fg-2")}>{team === 1 ? game.team1_score : game.team2_score}</span>
                      <span className={cn("size-2.5 rounded-full", team === 1 ? "bg-warn" : "bg-steel")} aria-hidden />
                      <span className="text-title font-semibold text-fg">{squad.name}</span>
                    </div>
                    <div className="num flex flex-wrap gap-x-4 text-meta text-fg-3">
                      {avg.elo != null && <span>{t("Среднее команды")}: ELO {avg.elo}</span>}
                      <span>{t("Рейтинг")} {f2(avg.rating)}</span>
                    </div>
                  </div>
                  {statTable(teamLines(team), false)}
                </section>
              );
            })
          )}
          <p className="text-meta text-fg-3">
            {t("Рейтинг F16 — свой аналог рейтинга HLTV: средний игрок около 1.00.")}{" "}
            {hasSwing ? t("Swing — на сколько процентных пунктов игрок в среднем менял шанс своей команды выиграть раунд.") : ""}
          </p>
        </div>
      )}
    </Container>
  );
}
