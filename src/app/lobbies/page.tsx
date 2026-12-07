import { LobbyPosters, RecentLobbyGames } from "@/components/next/lobby-list";
import { PageHead } from "@/components/next/page-head";
import { newUi } from "@/lib/ui-version-server";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Lock, Search, Users } from "lucide-react";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";
import { listOpenLobbies, playerLobby } from "@/lib/lobby";
import { getMapImages } from "@/lib/settings";
import { mapLabel } from "@/lib/maps";
import { MODES } from "@/lib/modes";
import { getT } from "@/lib/i18n/server";
import { tr } from "@/lib/i18n/core";
import { LiveRefresh } from "@/components/live-refresh";
import { CreateLobbyButton } from "@/components/lobby/create-lobby";
import { TierBadge } from "@/components/lobby/pot";
import { playersNeeded, potBank } from "@/lib/lobby-settings";
import { cupTeams } from "@/lib/cup-core";
import { MapThumb } from "@/components/lobby/settings";
import {
  Button,
  Container,
  DataRow,
  EmptyState,
  FeatureSurface,
  PageTitle,
  RowList,
  Status,
  lobbyStatus,
  cn,
} from "@/components/ds";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("Лобби"),
    description: "Лобби F16 Arena: игры на серверах клуба CS2 — собирайтесь и играйте без турнира.",
    alternates: { canonical: "/lobbies" },
  };
}

type Filter = "all" | "waiting" | "playing";

function lobbyPhase(l: Awaited<ReturnType<typeof listOpenLobbies>>[number]) {
  if (!l.game) return "waiting" as const;
  if (l.game.status === "live") return "live" as const;
  if (l.game.status === "veto") return "veto" as const;
  return "server" as const;
}

export default async function LobbiesPage(props: PageProps<"/lobbies">) {
  const t = await getT();
  const sp = await props.searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const filter: Filter = sp.state === "waiting" || sp.state === "playing" ? sp.state : "all";

  const isNew = await newUi();
  const player = await getCurrentPlayer();
  // приватные лобби в общем списке не показываем никому, кроме админа
  const [allLobbies, images] = await Promise.all([listOpenLobbies({ admin: isAdmin(player) }), getMapImages()]);
  // здесь только обычные игры: игры на банк и большие лобби с их матчами живут в разделе «Микс»
  const lobbies = allLobbies.filter((l) => !l.settings.pot && cupTeams(l.settings.players) === 0 && !l.settings.cup_of);
  const mine = player ? await playerLobby(player.id) : null;

  const normalized = q.toLocaleLowerCase("ru");
  const filtered = lobbies.filter((l) => {
    if (filter === "waiting" && l.game) return false;
    if (filter === "playing" && !l.game) return false;
    if (!normalized) return true;
    const map = l.game?.map ?? l.settings.maps[0] ?? "";
    return [
      l.code,
      l.host.nickname,
      mapLabel(map),
      MODES[l.settings.mode].label,
      l.settings.network === "lan" ? "lan" : "internet",
      l.settings.pot ? "десятка" : "",
    ].some((v) => v.toLocaleLowerCase("ru").includes(normalized));
  });

  const waitingCount = lobbies.filter((l) => !l.game).length;
  const playingCount = lobbies.length - waitingCount;

  const href = (state: Filter) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (state !== "all") p.set("state", state);
    const s = p.toString();
    return s ? `/lobbies?${s}` : "/lobbies";
  };

  return (
    <>
      <LiveRefresh intervalMs={5000} />

      <Container width="wide" className="pb-16 pt-8 sm:pt-10">
        {isNew ? (
          <PageHead
            title={t("Лобби")}
            map="de_anubis"
            stats={[
              { value: waitingCount, label: t("набирают игроков") },
              { value: playingCount, label: t("играют") },
            ].filter((s) => s.value > 0)}
          >
            {(!mine || mine.released) && <CreateLobbyButton loggedIn={!!player} />}
          </PageHead>
        ) : (
          <header className="flex flex-wrap items-end justify-between gap-5">
            <div>
              <PageTitle>{t("Лобби")}</PageTitle>
              <p className="mt-1 max-w-read text-meta text-fg-3">
                {t("Неофициальные матчи на серверах F16. Создайте комнату, соберите игроков и настройте игру под себя.")}
              </p>
            </div>
            {(!mine || mine.released) && (
              <CreateLobbyButton loggedIn={!!player} />
            )}
          </header>
        )}

        {mine && !mine.released && (
          <FeatureSurface className="mt-8 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-micro font-semibold uppercase tracking-[0.14em] text-accent">{t("Ваше лобби")}</div>
              <div className="mt-1 text-title text-fg">#{mine.code}</div>
              <p className="mt-1 text-meta text-fg-3">{t("Вы уже состоите в активном лобби. Сначала завершите или покиньте его.")}</p>
            </div>
            <Button href={`/lobby/${mine.code}`} iconRight={<ArrowRight />}>
              {t("Вернуться в лобби")}
            </Button>
          </FeatureSurface>
        )}

        {/* новая версия: искать среди двух-трёх лобби нечего — поиск появляется, когда их много */}
        <div className={cn("mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end", isNew && lobbies.length < 7 && !q && filter === "all" && "hidden")}>
          <form action="/lobbies" method="get" className="relative max-w-xl">
            {filter !== "all" && <input type="hidden" name="state" value={filter} />}
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden />
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder={t("Код, хост, карта или режим")}
              aria-label={t("Поиск лобби")}
              className="h-11 w-full rounded-control border border-line bg-shell pl-9 pr-24 text-[14px] text-fg outline-none placeholder:text-fg-3 focus:border-accent focus:shadow-[0_0_0_3px_var(--color-accent-dim)]"
            />
            <button type="submit" className="absolute right-1.5 top-1.5 h-8 rounded-control px-3 text-meta font-medium text-fg-2 hover:bg-ink/[0.06] hover:text-fg">
              {t("Найти")}
            </button>
          </form>

          <nav className="flex gap-1.5 overflow-x-auto p-0.5" aria-label={t("Состояние лобби")}>
            {[
              ["all", tr("Все"), lobbies.length],
              ["waiting", tr("Набор"), waitingCount],
              ["playing", tr("Идёт игра"), playingCount],
            ].map(([key, label, count]) => {
              const active = filter === key;
              return (
                <Link
                  key={String(key)}
                  href={href(key as Filter)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-4 text-meta font-semibold transition-[background-color,box-shadow,color]",
                    active ? "bg-accent-dim text-accent shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-pill text-fg hover:bg-ink/[0.14]",
                  )}
                >
                  {t(String(label))}
                  <span className={cn("num text-micro", active ? "text-accent" : "text-fg-3")}>{count}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="mt-8">
          {isNew && filtered.length > 0 ? (
            <LobbyPosters lobbies={filtered} images={images} t={t} />
          ) : isNew && !q && filter === "all" ? (
            <div className="nx-part nx-nolob">
              <div>
                <strong>{t("Сейчас никто не собирает игру")}</strong>
                <p>{t("Создайте лобби и отправьте друзьям ссылку.")}</p>
              </div>
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Users />}
              title={q || filter !== "all" ? t("Подходящих лобби нет") : t("Открытых лобби нет")}
              text={q || filter !== "all" ? t("Измените поиск или фильтр состояния.") : t("Создайте своё лобби и пригласите друзей по ссылке.")}
              action={
                q || filter !== "all" ? (
                  <Button href="/lobbies" variant="secondary" size="sm">
                    {t("Сбросить фильтры")}
                  </Button>
                ) : mine ? undefined : (
                  <CreateLobbyButton loggedIn={!!player} />
                )
              }
            />
          ) : (
            <RowList>
              {filtered.map((l) => {
                const map = l.game?.map ?? l.settings.maps[0] ?? "de_mirage";
                const total = playersNeeded(l.settings);
                // игра на банк и лобби на несколько команд: до выбора капитанами игроки стоят в ожидании — считаем всех
                const pooled = l.settings.pot || cupTeams(l.settings.players) > 0;
                const phase = lobbyPhase(l);
                const status = lobbyStatus[phase];
                const full = (pooled ? l.pool : l.players) >= total;
                return (
                  <DataRow
                    key={l.code}
                    href={`/lobby/${l.code}`}
                    className="min-h-[76px] sm:min-h-[82px]"
                    leading={
                      <MapThumb map={map} image={images[map]} className="h-12 w-[72px] rounded-control border border-line-subtle sm:h-14 sm:w-24">
                        <span className="absolute bottom-1.5 left-2 max-w-[82px] truncate text-[11px] font-medium text-fg">
                          {mapLabel(map)}
                        </span>
                      </MapThumb>
                    }
                    title={
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="num shrink-0 text-fg-3">#{l.code}</span>
                        <span className="truncate">{l.host.nickname}</span>
                        {l.settings.pot && (
                          <span className="shrink-0 rounded-chip bg-accent-dim px-2 py-0.5 text-micro font-semibold uppercase tracking-[0.08em] text-accent">{t("Десятка")}</span>
                        )}
                        {l.settings.pot && <span className="hidden shrink-0 gap-1 sm:flex">{l.settings.pot_tiers.map((tier) => <TierBadge key={tier} tier={tier} />)}</span>}
                        {l.visibility === "closed" && <Lock className="size-3.5 shrink-0 text-fg-3" aria-label={t("Вход по паролю")} />}
                        {l.visibility === "private" && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-chip bg-surface-2 px-2 py-0.5 text-micro font-semibold uppercase tracking-[0.08em] text-fg-2">
                            <Lock className="size-3" aria-hidden />
                            {t("Приватное")}
                          </span>
                        )}
                      </span>
                    }
                    meta={
                      <span>
                        {MODES[l.settings.mode].label.replace(" на ", "×")} · BO{l.settings.best_of} · {l.settings.network === "lan" ? "LAN" : t("Интернет")} ·{" "}
                        <span className={full ? "text-fg-3" : "text-fg-2"}>{t("{n} игроков", { n: `${pooled ? l.pool : l.players}/${total}` })}
                          {cupTeams(l.settings.players) > 0 ? ` · ${cupTeams(l.settings.players)} ${t.plural(cupTeams(l.settings.players), "команда", "команды", "команд")}` : ""}</span>
                        {l.settings.filter ? ` · ${t("фильтр")}` : ""}
                        {l.settings.pot && potBank(l.settings) > 0 ? ` · ${t("банк {sum} тг", { sum: potBank(l.settings).toLocaleString("ru-RU") })}` : ""}
                      </span>
                    }
                    trailing={
                      <>
                        <div className="hidden -space-x-1.5 sm:flex">
                          {l.members.slice(0, 4).map((member, i) => (
                            <span
                              key={i}
                              className="grid size-6 place-items-center overflow-hidden rounded-full border border-bg bg-surface-3 text-[9px] font-semibold text-fg-3"
                              title={member.nickname}
                            >
                              {member.avatar_url ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={member.avatar_url} alt="" className="size-full object-cover" />
                              ) : (
                                member.nickname.slice(0, 1).toUpperCase()
                              )}
                            </span>
                          ))}
                        </div>
                        <Status info={status} size="sm" />
                        <ArrowRight className="hidden size-4 text-fg-4 lg:block" aria-hidden />
                      </>
                    }
                  />
                );
              })}
            </RowList>
          )}
        </div>
        {isNew && <RecentLobbyGames images={images} t={t} />}
      </Container>
    </>
  );
}
