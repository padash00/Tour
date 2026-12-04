import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";
import { redirect } from "next/navigation";
import { getFeaturedTournament } from "@/lib/data";
import { db } from "@/lib/supabase";
import { listOpenLobbies, type GameMap, type GameTeam } from "@/lib/lobby";
import { playersNeeded } from "@/lib/lobby-settings";
import { getClubFeed, getDayTop, getSeasonBoard, recentClipThumbs } from "@/lib/club-feed";
import { LiveRefresh } from "@/components/live-refresh";
import { ClipsPanel, ClubLivePanel, DayTopPanel, FeedPanel, SeasonPanel, type TvGame } from "@/components/tv/club-panels";
import { TvEmpty } from "@/components/tv/panels";
import { TvShell, type TvPanel } from "@/components/tv/tv-shell";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Режим ТВ"), robots: { index: false } };
}

type GameRow = { id: string; best_of: number; team1: GameTeam; team2: GameTeam; team1_score: number; team2_score: number; maps: GameMap[]; settings: { cup_of?: { code?: string } | null }; lobby: { code: string } | null };

/**
 * Короткий адрес для телевизора в клубе. Идёт турнир (или его check-in) — открывает экран турнира.
 * В обычный вечер — экраны клуба: идущие игры лобби, лучшие за день, сезон Микса, лента и хайлайты.
 * /tv?club=1 — экраны клуба в любом случае.
 */
export default async function TvPage(props: PageProps<"/tv">) {
  const sp = await props.searchParams;
  const tournament = await getFeaturedTournament();
  if (tournament && (tournament.status === "live" || tournament.status === "checkin") && sp.club !== "1") redirect(`/tournaments/${tournament.slug}/tv`);

  const t = await getT();
  const [gamesRes, lobbies, dayTop, season, feed, clips] = await Promise.all([
    db().from("lobby_games").select("id, best_of, team1, team2, team1_score, team2_score, maps, settings, lobby:lobbies!lobby_games_lobby_id_fkey(code)").eq("status", "live").order("started_at").limit(4),
    listOpenLobbies().catch(() => []),
    getDayTop().catch(() => null),
    getSeasonBoard().catch(() => null),
    getClubFeed().catch(() => []),
    recentClipThumbs().catch(() => []),
  ]);
  const games: TvGame[] = ((gamesRes.data ?? []) as unknown as GameRow[]).map((g) => {
    const map = g.maps.find((m) => m.status === "live") ?? g.maps.find((m) => m.status === "pending") ?? g.maps[g.maps.length - 1];
    return { id: g.id, team1: g.team1.name, team2: g.team2.name, score1: map?.team1_score ?? 0, score2: map?.team2_score ?? 0, map: map?.map ?? null, series: g.best_of > 1 ? `${g.team1_score}:${g.team2_score}` : null, code: g.settings.cup_of?.code ?? g.lobby?.code ?? "" };
  });
  const gathering = lobbies.filter((l) => l.status === "waiting" && l.visibility === "public").map((l) => ({ code: l.code, host: l.host.nickname, pool: l.pool, need: playersNeeded(l.settings) }));

  const panels: TvPanel[] = [];
  if (games.length || gathering.length) panels.push({ key: "live", title: games.length ? "Сейчас играют" : "Лобби набирают игроков", node: <ClubLivePanel games={games} gathering={gathering} /> });
  if (dayTop?.rows.length) panels.push({ key: "day", title: "Лучшие сегодня · от двух карт", node: <DayTopPanel rows={dayTop.rows} /> });
  if (season?.rows.length) panels.push({ key: "season", title: "Сезон Микса · рейтинг", node: <SeasonPanel rows={season.rows} /> });
  if (feed.length) panels.push({ key: "feed", title: "Лента клуба", node: <FeedPanel items={feed} t={t} /> });
  if (clips.length >= 3) panels.push({ key: "clips", title: "Хайлайты", node: <ClipsPanel clips={clips} /> });
  if (!panels.length) panels.push({ key: "soon", title: "F16 Arena", node: <TvEmpty title="Игр пока нет" text="Создайте лобби на tournament.f16-arena.kz — игра появится на этом экране" /> });

  return (
    <>
      <LiveRefresh intervalMs={15000} />
      <TvShell tournament="F16 Arena · клуб" panels={panels} />
    </>
  );
}
