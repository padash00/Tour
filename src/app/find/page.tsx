import { PageHead } from "@/components/next/page-head";
import { newUi } from "@/lib/ui-version-server";
import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentPlayer } from "@/lib/auth";
import { getActiveMembership } from "@/lib/data";
import { FINDER_MODES, FINDER_ROLES, getOwnPost, listFinderPosts } from "@/lib/finder";
import { PlayerPostCard, PostForm, TeamPostCard } from "@/components/public/finder";
import { Button, Container, ContextNav, EmptyState, PageTitle, Select } from "@/components/ds";
import { TeamsNav } from "@/components/team/teams-nav";
import { HelpHint } from "@/components/help-hint";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("Поиск команды"),
    description: "Поиск команды и игроков CS2 в Усть-Каменогорске: объявления игроков и команд на F16 Arena, заявки и приглашения.",
    alternates: { canonical: "/find" },
  };
}

type Tab = "players" | "teams";

export default async function FindPage(props: PageProps<"/find">) {
  const tx = await getT();
  const sp = await props.searchParams;
  const tab: Tab = sp.tab === "teams" ? "teams" : "players";
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const role = str(sp.role);
  const mode = str(sp.mode);
  const lvl = (v: string) => (/^(10|[1-9])$/.test(v) ? Number(v) : undefined);
  const faceitMin = lvl(str(sp.min));
  const faceitMax = lvl(str(sp.max));

  const isNew = await newUi();
  const player = await getCurrentPlayer();
  const membership = player ? await getActiveMembership(player.id) : null;
  const isCaptain = !!membership && membership.team.captain_id === player?.id;

  const [posts, ownPlayerPost, ownTeamPost] = await Promise.all([
    listFinderPosts(tab === "players" ? "player" : "team", { role, mode, faceitMin, faceitMax }),
    player && tab === "players" && !membership ? getOwnPost("player", player.id) : Promise.resolve(null),
    isCaptain && tab === "teams" ? getOwnPost("team", membership!.team.id) : Promise.resolve(null),
  ]);

  const base = (t: Tab) => `/find${t === "teams" ? "?tab=teams" : ""}`;
  const filtered = !!(role || mode || faceitMin || faceitMax);

  const form =
    tab === "players" ? (
      !player ? null : membership ? null : <PostForm kind="player" post={ownPlayerPost} />
    ) : isCaptain && !membership!.team.is_solo ? (
      <PostForm kind="team" post={ownTeamPost} />
    ) : null;

  return (
    <Container className="pb-16 pt-8 sm:pt-10">
      {isNew ? (
        <PageHead title={tx("Поиск команды")} map="de_inferno" stats={[{ value: posts.length, label: tx.plural(posts.length, "объявление", "объявления", "объявлений") }]}>
          {!player && (
            <Button href={`/login?next=${encodeURIComponent(base(tab))}`}>{tx("Войти, чтобы разместить объявление")}</Button>
          )}
        </PageHead>
      ) : (
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <PageTitle>{tx("Поиск команды")}</PageTitle>
            <p className="mt-1 max-w-read text-meta text-fg-3">
              {tx("Игроки ищут команду, команды — игроков. Объявление живёт 14 дней, заявки и приглашения приходят уведомлением.")}
            </p>
          </div>
          {!player && (
            <Button href={`/login?next=${encodeURIComponent(base(tab))}`}>
              {tx("Войти, чтобы разместить объявление")}
            </Button>
          )}
        </header>
      )}

      <div className="mt-6">
        <TeamsNav />
      </div>

      <HelpHint topics={isCaptain ? ["find-players", "team-applications"] : ["join-team"]} className="mt-6 max-w-[760px]" />

      <ContextNav
        className="mt-6"
        match="tab"
        items={[
          { key: "players", label: tx("Ищут команду"), href: "/find" },
          { key: "teams", label: tx("Ищут игрока"), href: "/find?tab=teams" },
        ]}
      />

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0">
          <form className="mb-6 flex flex-wrap items-end gap-3" action="/find">
            {tab === "teams" && <input type="hidden" name="tab" value="teams" />}

            <label className="block">
              <span className="mb-1.5 block text-meta font-medium text-fg-3">{tx("Роль")}</span>
              <Select name="role" defaultValue={role || "all"} className="w-[150px]">
                <option value="all">{tx("Любая")}</option>
                {FINDER_ROLES.filter((r) => r.key !== "any").map((r) => (
                  <option key={r.key} value={r.key}>{tx(r.label)}</option>
                ))}
              </Select>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-meta font-medium text-fg-3">{tx("Режим")}</span>
              <Select name="mode" defaultValue={mode || "all"} className="w-[120px]">
                <option value="all">{tx("Все")}</option>
                {FINDER_MODES.map((m) => <option key={m} value={m}>{m === "2v2" ? "2×2" : "5×5"}</option>)}
              </Select>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-meta font-medium text-fg-3">{tx("FACEIT от")}</span>
              <Select name="min" defaultValue={faceitMin ? String(faceitMin) : ""} className="w-[100px]">
                <option value="">—</option>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-meta font-medium text-fg-3">{tx("до")}</span>
              <Select name="max" defaultValue={faceitMax ? String(faceitMax) : ""} className="w-[100px]">
                <option value="">—</option>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </label>

            <Button type="submit" variant="secondary">{tx("Показать")}</Button>
            {filtered && (
              <Link href={base(tab)} className="inline-flex h-10 items-center px-2 text-meta text-fg-3 hover:text-fg">
                {tx("Сбросить")}
              </Link>
            )}
          </form>

          {posts.length === 0 ? (
            <EmptyState
              compact
              title={filtered ? tx("Ничего не найдено") : tab === "players" ? tx("Пока никто не ищет команду") : tx("Пока ни одна команда не ищет игроков")}
              text={
                filtered
                  ? tx("Попробуйте снять часть фильтров.")
                  : tab === "players"
                    ? tx("Разместите объявление первым — капитаны увидят ваш уровень FACEIT.")
                    : tx("Капитаны могут разместить объявление на этой вкладке.")
              }
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {posts.map((p) =>
                tab === "players" ? (
                  <PlayerPostCard key={p.id} post={p} own={p.player_id === player?.id} canInvite={isCaptain && !membership!.team.is_solo} />
                ) : (
                  <TeamPostCard key={p.id} post={p} own={!!membership && membership.team.id === p.team_id} canRespond={!!player && !player.is_banned && !membership} />
                ),
              )}
            </div>
          )}
        </div>

        <aside className="lg:sticky lg:top-[calc(var(--shell-h)+24px)]">
          {form ?? (
            <EmptyState
              compact
              title={tab === "players" ? (player ? tx("Вы уже в команде") : tx("Ищете команду?")) : isCaptain ? tx("Команда не подходит") : tx("Ищете игроков?")}
              text={
                tab === "players"
                  ? player
                    ? tx("Объявление «ищу команду» доступно игрокам без команды. Капитаны могут пригласить игрока из списка.")
                    : tx("Войдите через Steam и разместите объявление.")
                  : tx("Объявление от команды публикует капитан. Игроки могут откликнуться на объявления в списке.")
              }
              action={
                tab === "players" && membership && isCaptain ? (
                  <Button href={base("teams")} variant="secondary" size="sm">
                    {tx("Разместить объявление команды")}
                  </Button>
                ) : undefined
              }
            />
          )}
        </aside>
      </div>
    </Container>
  );
}
