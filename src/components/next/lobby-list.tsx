import Link from "next/link";
import { Lock } from "lucide-react";
import { buttonClass, cn } from "@/components/ds";
import { cupTeams } from "@/lib/cup-core";
import { formatDate } from "@/lib/format";
import type { T } from "@/lib/i18n/core";
import type { listOpenLobbies } from "@/lib/lobby";
import { playersNeeded } from "@/lib/lobby-settings";
import { mapLabel } from "@/lib/maps";
import { MODES } from "@/lib/modes";
import { db } from "@/lib/supabase";
import { GameCards } from "./profile-cup";

type Item = Awaited<ReturnType<typeof listOpenLobbies>>[number];

/** Открытые лобби афишами: фото карты, кто собирает, лица и сколько мест осталось */
export function LobbyPosters({ lobbies, images, t }: { lobbies: Item[]; images: Record<string, string>; t: T }) {
  return (
    <div className="nx-part nx-lobs">
      {lobbies.map((l) => {
        const map = l.game?.map ?? l.settings.maps[0] ?? "de_mirage";
        const need = playersNeeded(l.settings);
        const now = l.settings.pot || cupTeams(l.settings.players) > 0 ? l.pool : l.players;
        const live = l.game?.status === "live";
        return (
          <Link key={l.code} href={`/lobby/${l.code}`}>
            {images[map] && (
              // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
              <img src={images[map]} alt="" className="nx-lobs-photo" />
            )}
            <span className="nx-lobs-top">
              <em className={cn(l.game && "nx-busy")}>{live ? t("Идёт игра") : l.game ? t("Готовятся") : t("Набор")}</em>
              <span>
                {l.visibility !== "public" && <Lock className="inline size-4" aria-label={l.visibility === "closed" ? t("Вход по паролю") : t("Приватное")} />} #{l.code}
              </span>
            </span>
            <strong>{l.host.nickname}</strong>
            <small>{[MODES[l.settings.mode].label.replace(" на ", "×"), `BO${l.settings.best_of}`, l.settings.maps.length > 1 && !l.game ? t("карт на выбор: {n}", { n: l.settings.maps.length }) : mapLabel(map), l.settings.network === "lan" ? "LAN" : t("Интернет")].join(" · ")}</small>
            <span className="nx-lobs-faces" aria-hidden>
              {l.members.slice(0, 10).map((m, i) =>
                m.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                  <img key={i} src={m.avatar_url} alt="" />
                ) : (
                  <span key={i}>{m.nickname.slice(0, 1).toUpperCase()}</span>
                ),
              )}
            </span>
            <span className="nx-lobs-foot">
              <b>{live ? `${l.game!.team1_score}:${l.game!.team2_score}` : `${now}/${need}`}</b>
              <span className={buttonClass(l.game || now >= need ? "secondary" : "primary", "md")}>{l.game ? t("Смотреть") : now >= need ? t("Открыть") : t("Войти")}</span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

type Played = { id: string; team1: { name: string }; team2: { name: string }; team1_score: number; team2_score: number; maps: { map: string }[]; finished_at: string | null; lobby: { visibility: string; settings: { pot?: boolean; cup_of?: unknown; players?: number } } };

const monthAgo = () => new Date(Date.now() - 30 * 86_400_000).toISOString();

/** Что играли в обычных лобби за месяц: только открытые, без микса и закрытых комнат */
export async function RecentLobbyGames({ images, t }: { images: Record<string, string>; t: T }) {
  const { data } = await db()
    .from("lobby_games")
    .select("id, team1, team2, team1_score, team2_score, maps, finished_at, lobby:lobbies!lobby_games_lobby_id_fkey!inner(visibility, settings)")
    .eq("status", "finished")
    .eq("lobby.visibility", "public")
    .gte("finished_at", monthAgo())
    .order("finished_at", { ascending: false, nullsFirst: false })
    .limit(60);
  const games = ((data ?? []) as unknown as Played[]).filter((g) => !g.lobby.settings.pot && !g.lobby.settings.cup_of && cupTeams(g.lobby.settings.players ?? 0) === 0 && g.team1_score + g.team2_score > 0).slice(0, 8);
  if (!games.length) return null;
  return (
    <section className="mt-9">
      <div className="nx-over-title">
        <h2>{t("Недавно сыграли")}</h2>
      </div>
      <GameCards
        t={t}
        games={games.map((g) => ({
          key: g.id,
          href: `/lobbies/games/${g.id}`,
          photo: g.maps.map((m) => images[m.map]).find(Boolean) ?? null,
          won: undefined,
          score: `${g.team1_score}:${g.team2_score}`,
          title: `${g.team1.name} — ${g.team2.name}`,
          sub: `${formatDate(g.finished_at, t.lang)} · ${g.maps
            .slice(0, Math.max(1, g.team1_score + g.team2_score))
            .map((m) => mapLabel(m.map))
            .join(", ")}`,
          stats: [],
        }))}
      />
    </section>
  );
}
