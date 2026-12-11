import { QuickFp } from "@/components/next/quick-fp";
import { guardBadge } from "@/lib/guard-admin";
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
import { Clapperboard, Gift, Pencil } from "lucide-react";
import { clipsOfPlayer } from "@/lib/allstar";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";
import { isPremium } from "@/lib/premium";
import { MyGame } from "@/components/me/my-game";
import { MyAnalyses } from "@/components/me/my-analyses";
import { PremiumCard } from "@/components/premium-card";
import { ClipGrid } from "@/components/clips/clips";
import { Button, EmptyState, Section, cn } from "@/components/ds";

type Tab = "overview" | "mix" | "lobby" | "clips" | "me" | "analysis";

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
  // «Моя игра» — только в собственном профиле
  const me = await getCurrentPlayer();
  const own = me?.id === player.id ? me : null;
  const tab: Tab = sp.tab === "clips" || sp.tab === "mix" || sp.tab === "lobby" ? sp.tab : sp.tab === "me" && own ? "me" : sp.tab === "analysis" && own ? "analysis" : "overview";
  const openClip = typeof sp.clip === "string" ? sp.clip : null;
  const clips = await clipsOfPlayer(player.id, 60, isAdmin(me));
  const badge = await guardBadge(player.id).catch(() => null);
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

  const href = (key: Tab) => (key === "overview" ? `/players/${player.steam_id}` : `/players/${player.steam_id}?tab=${key}`);
  const tabList: [Tab, string, number | null][] = [
    ["overview", t("Обзор"), null],
    ...(own ? ([["me", t("Моя игра"), null], ["analysis", t("Разбор"), null]] as [Tab, string, number | null][]) : []),
    ["mix", t("Микс"), null],
    ["lobby", t("Лобби"), null],
    ["clips", t("Хайлайты"), clips.length],
  ];
  const noClips = <EmptyState icon={<Clapperboard />} title={t("Хайлайтов пока нет")} text={t("Лучшие моменты появляются здесь через несколько минут после сыгранной карты.")} />;

  return (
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
      facts={[
        { label: t("Турниры"), value: t("{n} карт", { n: agg?.maps ?? 0 }) },
        { label: t("Хайлайты"), value: clips.length, href: href("clips") },
        ...(badge ? [{ label: t("Античит"), value: badge === "clean" ? t("F16 Guard · чисто") : "F16 Guard", href: "/guard" }] : []),
      ]}
      tabs={
        <nav className="ds-pills flex gap-1.5 overflow-x-auto p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label={t("Разделы профиля")}>
          {tabList.map(([key, label, count]) => (
            <Link
              key={key}
              href={href(key)}
              scroll={false}
              aria-current={tab === key ? "page" : undefined}
              className={cn(
                "inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-5 text-[14px] font-semibold transition-[background-color,box-shadow,color]",
                tab === key ? "bg-accent-dim text-accent shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-pill text-fg hover:bg-ink/[0.14]",
              )}
            >
              {label}
              {count != null && <span className={cn("num text-micro", tab === key ? "text-accent" : "text-fg-3")}>{count}</span>}
            </Link>
          ))}
        </nav>
      }
      top={
        <>
          {own && <PremiumCard until={own.premium_until} href="/me/settings/premium" />}
          {clips.length > 0 && (
            <Section
              title={t("Хайлайты")}
              action={
                clips.length > 4 ? (
                  <Link href={href("clips")} scroll={false} className="text-meta font-semibold text-accent hover:underline">
                    {t("Все {n}", { n: clips.length })}
                  </Link>
                ) : undefined
              }
            >
              <ClipGrid clips={clips.slice(0, 4)} where="userProfile" />
            </Section>
          )}
          <QuickFp playerId={player.id} />
          <PlayerTwenty steamId={player.steam_id} own={!!own} />
        </>
      }
      body={
        tab === "me" && own ? (
          <MyGame player={own} />
        ) : tab === "analysis" && own ? (
          <MyAnalyses player={own} />
        ) : tab === "clips" ? (
          <Section title={t("Хайлайты")}>{clips.length ? <ClipGrid clips={clips} where="userProfile" openId={openClip} /> : noClips}</Section>
        ) : tab === "mix" ? (
          <PlayerTwenty steamId={player.steam_id} full own={!!own} empty={<EmptyState title={t("В Миксе пока не играл")} text={t("Статистика появится после первой игры на банк или в большом лобби.")} />} />
        ) : tab === "lobby" ? (
          <PlayerLobbyGames playerId={player.id} empty={<EmptyState title={t("Игр в лобби пока нет")} text={t("Здесь появятся неофициальные матчи игрока.")} />} />
        ) : undefined
      }
      actions={
        <>
          {own && (
            <Button href="/me/settings" size="sm" icon={<Pencil />} className="w-full justify-center">
              {t("Ред. профиль")}
            </Button>
          )}
          <PlayerContact playerId={player.id} lastSeen={player.last_seen_at ?? null} />
          <ComparePicker self={player.steam_id} players={(pickRes.data ?? []) as PickPlayer[]} label={t("Сравнить с игроком")} align="left" />
          {/* подарок — только тому, у кого своя подписка действует: дни берутся из его срока */}
          {me && !own && isPremium(me.premium_until) && (
            <Button href={`/me/settings/premium?gift=${player.steam_id}`} size="sm" variant="secondary" icon={<Gift />} className="w-full justify-center">
              {t("Подарить PLUS")}
            </Button>
          )}
        </>
      }
    />
  );
}
