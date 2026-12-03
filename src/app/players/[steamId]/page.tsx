import type { Metadata } from "next";
import { snippet } from "@/lib/seo";
import { notFound } from "next/navigation";
import { getActiveMembership, getPlayerBySteamId } from "@/lib/data";
import { aggregatePlayers, getHeadToHead, getPlayerMapHistory, getPlayerWeapons, getStatRows } from "@/lib/stats";
import { db } from "@/lib/supabase";
import { getPlayerAwards } from "@/lib/awards";
import { getPlayerProgress } from "@/lib/progress";
import { PlayerProfile } from "@/components/player-profile";
import { ComparePicker, type PickPlayer } from "@/components/compare-picker";
import { PlayerLobbyGames } from "@/components/lobby/player-lobby-games";
import { PlayerTwenty } from "@/components/twenty/player-twenty";
import { PlayerContact } from "@/components/public/player-contact";
import { getT } from "@/lib/i18n/server";
import Link from "next/link";
import { Clapperboard } from "lucide-react";
import { clipsOfPlayer } from "@/lib/allstar";
import { ClipGrid } from "@/components/clips/clips";
import { Container, EmptyState, Section, cn } from "@/components/ds";

// страница одинакова для всех — отдаётся из кэша CDN, обновляется раз в 30 с и сразу после изменений
export const dynamic = "force-dynamic";

export async function generateMetadata(props: PageProps<"/players/[steamId]">): Promise<Metadata> {
  const { steamId } = await props.params;
  const p = await getPlayerBySteamId(steamId);
  const t = await getT();
  if (!p) return { title: t("Игрок") };
  const description = snippet(
    `${p.nickname} — игрок CS2 на F16 Arena${p.faceit_level ? `, FACEIT ${p.faceit_level} уровень${p.faceit_elo ? ` (${p.faceit_elo} ELO)` : ""}` : ""}: статистика, F16 Rating, матчи, команды и турниры.`,
  );
  return {
    title: t("{name} — статистика CS2", { name: p.nickname }),
    description,
    alternates: { canonical: `/players/${p.steam_id}` },
    openGraph: { title: p.nickname, description, ...(p.avatar_url ? { images: [{ url: p.avatar_url }] } : {}) },
  };
}

export default async function PlayerPage(props: PageProps<"/players/[steamId]">) {
  const t = await getT();
  const { steamId } = await props.params;
  const sp = await props.searchParams;
  const player = await getPlayerBySteamId(steamId);
  if (!player) notFound();
  const tab = sp.tab === "clips" ? "clips" : "profile";
  const openClip = typeof sp.clip === "string" ? sp.clip : null;
  const clips = await clipsOfPlayer(player.id);
  const [membership, rows, history, rosters, awards, progress] = await Promise.all([
    getActiveMembership(player.id),
    getStatRows({ playerId: player.id }),
    getPlayerMapHistory(player.id),
    db()
      .from("tournament_roster_players")
      .select("tournament_id, registration:tournament_registrations!tournament_roster_players_registration_id_fkey!inner(status), tournament:tournaments!inner(status)")
      .eq("player_id", player.id)
      .eq("registration.status", "approved")
      .neq("tournament.status", "draft")
      .eq("tournament.is_private", false),
    getPlayerAwards(player.id),
    getPlayerProgress(player.id),
  ]);
  const agg = rows.length ? aggregatePlayers(rows)[0] : null;
  const matchIds = [...new Set(rows.map((r) => r.match_id))];
  const [weapons, h2h, pickRes] = await Promise.all([
    getPlayerWeapons(player.steam_id, matchIds),
    getHeadToHead({ teamIds: rows.map((r) => r.team_id).filter(Boolean) as string[], matchIds }),
    // для «Сравнить»: список игроков для поиска по нику
    db().from("players").select("steam_id, nickname, avatar_url").eq("is_banned", false).order("nickname").limit(600),
  ]);

  return (
    <>
      <PlayerProfile
        player={player}
        team={membership?.team ?? null}
        agg={agg}
        history={history}
        tournaments={new Set((rosters.data ?? []).map((r) => r.tournament_id)).size}
        awards={awards}
        progress={progress}
        weapons={weapons}
        h2h={h2h}
        tabs={
          <nav className="mt-7 flex gap-1.5 overflow-x-auto p-0.5" aria-label={t("Разделы профиля")}>
            {([
              ["profile", t("Профиль"), null],
              ["clips", t("Хайлайты"), clips.length],
            ] as const).map(([key, label, count]) => (
              <Link
                key={key}
                href={key === "profile" ? `/players/${player.steam_id}` : `/players/${player.steam_id}?tab=clips`}
                scroll={false}
                aria-current={tab === key ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-4 text-meta font-semibold transition-[background-color,box-shadow,color]",
                  tab === key ? "bg-accent-dim text-accent shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-pill text-fg hover:bg-ink/[0.14]",
                )}
              >
                {label}
                {count != null && <span className={cn("num text-micro", tab === key ? "text-accent" : "text-fg-3")}>{count}</span>}
              </Link>
            ))}
          </nav>
        }
        body={
          tab === "clips" ? (
            <Container width="wide" className="py-10 sm:py-12">
              <Section title={t("Хайлайты")}>
                {clips.length ? (
                  <ClipGrid clips={clips} where="userProfile" openId={openClip} />
                ) : (
                  <EmptyState icon={<Clapperboard />} title={t("Хайлайтов пока нет")} text={t("Лучшие моменты появляются здесь через несколько минут после сыгранной карты.")} />
                )}
              </Section>
            </Container>
          ) : undefined
        }
        actions={
          <>
            <PlayerContact playerId={player.id} lastSeen={player.last_seen_at ?? null} />
            <ComparePicker self={player.steam_id} players={(pickRes.data ?? []) as PickPlayer[]} label={t("Сравнить с игроком")} />
          </>
        }
      />
      {tab === "profile" && <PlayerTwenty steamId={player.steam_id} />}
      {tab === "profile" && <PlayerLobbyGames playerId={player.id} />}
    </>
  );
}
