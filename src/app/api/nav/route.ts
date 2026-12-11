import { unstable_cache } from "next/cache";
import { NextResponse } from "next/server";
import { buildTwenty } from "@/lib/twenty-core";
import { currentSeason, loadTwentyData, mixGames } from "@/lib/twenty";

/*
 * Живые пластины в меню шапки: три последние игры Микса и тройка сезона. Только то, что и так открыто на странице
 * «Микс»; одинаково для всех — CDN держит ответ 2 минуты, меню спрашивает его при первом открытии.
 */
export type NavData = {
  games: { id: string; map: string | null; /** серия: «BO3»; одна карта — null */ series: string | null; names: [string, string]; score: [number, number] }[];
  top: { steam_id: string; nickname: string; avatar: string | null; rating: number }[];
};

const navData = unstable_cache(
  async (): Promise<NavData> => {
    const data = await loadTwentyData();
    const rows = buildTwenty(data.games, data.stats, { season: currentSeason(), fixed: data.fixed }).rows;
    return {
      games: mixGames(data).slice(0, 3).map((g) => {
        const last = g.maps.at(-1);
        // одна карта — счёт по раундам, серия — по картам
        const score: [number, number] = g.maps.length === 1 && last ? [last.team1_score, last.team2_score] : g.score;
        return { id: g.id, map: last?.map ?? null, series: g.maps.length > 1 ? `BO${Math.max(...g.score) * 2 - 1}` : null, names: [g.teams[0].name, g.teams[1].name], score };
      }),
      top: rows.slice(0, 3).map((r) => ({ steam_id: r.steam_id, nickname: data.players[r.steam_id]?.nickname ?? r.name ?? "—", avatar: data.players[r.steam_id]?.avatar_url ?? null, rating: r.rating })),
    };
  },
  ["nav", "v2"],
  { revalidate: 120 },
);

export async function GET() {
  const data = await navData().catch(() => ({ games: [], top: [] }) as NavData);
  return NextResponse.json(data, { headers: { "Cache-Control": "public, max-age=0, s-maxage=120, stale-while-revalidate=300" } });
}
