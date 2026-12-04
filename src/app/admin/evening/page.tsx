import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/supabase";
import { requireAdmin } from "@/lib/auth";
import { getServerState } from "@/lib/server-control";
import { listOpenLobbies, type GameMap, type GameTeam } from "@/lib/lobby";
import { playersNeeded, type LobbySettings } from "@/lib/lobby-settings";
import { mapLabel } from "@/lib/maps";
import { MODES } from "@/lib/modes";
import { formatTime } from "@/lib/format";
import { LiveRefresh } from "@/components/live-refresh";
import { ChatBox } from "@/components/admin/chat-box";
import { ADMIN_CARD, AdminHeader, AlertRow } from "@/components/admin/control";
import { humanPlayers } from "@/components/admin/instance-card";
import { Quiet, Section, SectionLink, Strip, StripCell, minutesSince, serverNow } from "@/components/admin/kit";
import { LobbyGameControls } from "@/components/admin/lobby-game-controls";
import { buttonClass } from "@/components/ds";
import { cn } from "@/components/ui";

export const metadata: Metadata = { title: "Пульт вечера — F16 Control" };

// Пульт вечера: всё про лобби и «Микс» на одном экране — какие игры идут и на каких серверах,
// кто вылетел, кто ждёт, жалобы. Управление игрой (пауза, продолжить, переиграть раунд) — прямо в карточке.

type Game = {
  id: string;
  status: "veto" | "waiting" | "live";
  lobby_id: string;
  best_of: number;
  team1: GameTeam;
  team2: GameTeam;
  team1_score: number;
  team2_score: number;
  maps: GameMap[];
  server_instance: string | null;
  server_state: string | null;
  server_ready_at: string | null;
  started_at: string | null;
  created_at: string;
  note: string | null;
  settings: LobbySettings & { cup_of?: { code?: string } | null };
  lobby: { code: string } | null;
};
type Msg = { id: number; lobby_id: string; body: string; created_at: string };

/** сколько минут назад событие в чате комнаты считается свежим */
const EVENT_MIN = 30;
const DROP_MIN = 10;
const WAIT_MIN = 10;
const isDrop = (body: string) => body.includes("отключился");

const STATE: Record<string, { label: string; cls: string }> = {
  live: { label: "Идёт игра", cls: "bg-live/15 text-live" },
  veto: { label: "Выбор карт", cls: "bg-accent/15 text-accent" },
  ready: { label: "Ждёт игроков на сервере", cls: "bg-warn/15 text-warn" },
  loading: { label: "Сервер загружается", cls: "bg-warn/15 text-warn" },
  error: { label: "Сервер не запустился", cls: "bg-danger/15 text-danger" },
  queue: { label: "Ждёт свободный сервер", cls: "bg-ink/[0.07] text-fg-2" },
};
const stateOf = (g: Game) => STATE[g.status === "live" ? "live" : g.status === "veto" ? "veto" : g.server_state === "ready" ? "ready" : g.server_state === "error" ? "error" : g.server_instance ? "loading" : "queue"];

export default async function AdminEveningPage() {
  await requireAdmin("/admin/evening");
  const [servers, gamesRes, lobbies, liveMatches, reports, disputes] = await Promise.all([
    getServerState(),
    db()
      .from("lobby_games")
      .select("id, status, lobby_id, best_of, team1, team2, team1_score, team2_score, maps, server_instance, server_state, server_ready_at, started_at, created_at, note, settings, lobby:lobbies!lobby_games_lobby_id_fkey(code)")
      .in("status", ["veto", "waiting", "live"])
      .order("created_at"),
    listOpenLobbies({ admin: true }).catch(() => []),
    db().from("matches").select("id", { count: "exact", head: true }).eq("status", "live"),
    db().from("dm_reports").select("id", { count: "exact", head: true }).is("resolved_at", null),
    db().from("disputes").select("id", { count: "exact", head: true }).eq("status", "open"),
  ]);
  const games = (gamesRes.data ?? []) as unknown as Game[];
  const now = serverNow();

  // события комнат за последние полчаса: вылеты, паузы, решения Платформы
  const lobbyIds = [...new Set(games.map((g) => g.lobby_id))];
  const { data: msgRows } = lobbyIds.length
    ? await db()
        .from("lobby_messages")
        .select("id, lobby_id, body, created_at")
        .in("lobby_id", lobbyIds)
        .is("player_id", null)
        .gte("created_at", new Date(now - EVENT_MIN * 60_000).toISOString())
        .order("id", { ascending: false })
        .limit(120)
    : { data: [] };
  const events = new Map<string, Msg[]>();
  for (const m of (msgRows ?? []) as Msg[]) events.set(m.lobby_id, [...(events.get(m.lobby_id) ?? []), m]);

  const byName = new Map(servers.instances.map((i) => [i.name, i]));
  const live = games.filter((g) => g.status === "live");
  const onServer = servers.instances.reduce((n, i) => n + (humanPlayers(i) ?? 0), 0);
  const gathering = lobbies.filter((l) => l.status === "waiting");
  const failed = games.filter((g) => g.server_state === "error");
  const stuck = games.filter((g) => g.status === "waiting" && g.server_state === "ready" && (minutesSince(g.server_ready_at, now) ?? 0) >= WAIT_MIN);
  const drops = games.flatMap((g) => (events.get(g.lobby_id) ?? []).filter((m) => isDrop(m.body) && (minutesSince(m.created_at, now) ?? 99) < DROP_MIN).map((m) => ({ g, m })));
  const complaints = (reports.count ?? 0) + (disputes.count ?? 0);
  const alerts = Number(!servers.online) + failed.length + stuck.length + drops.length + Number(complaints > 0);
  const running = servers.instances.filter((i) => i.running);
  const roomHref = (g: Game) => `/lobby/${g.lobby?.code ?? ""}`;
  const title = (g: Game) => `${g.team1.name} — ${g.team2.name}`;

  return (
    <div className="space-y-8">
      <LiveRefresh intervalMs={10000} />
      <AdminHeader title="Пульт вечера" description="Лобби и Микс на одном экране: какие игры идут, на каких серверах, кто вылетел и кто ждёт. Обновляется сам каждые 10 секунд." />

      <Strip className="grid-cols-2 lg:grid-cols-6">
        <StripCell label="Серверный ПК" value={servers.online ? "На связи" : "Не на связи"} tone={servers.online ? "ok" : "danger"} pulse={!servers.online} hint={servers.host?.last_seen_at ? `последний сигнал в ${formatTime(servers.host.last_seen_at)}` : "ещё не выходил на связь"} href="/admin/servers" />
        <StripCell label="Игры лобби" value={live.length} tone={live.length ? "danger" : undefined} pulse={live.length > 0} hint={`всего в работе: ${games.length}`} />
        <StripCell label="Игроков на серверах" value={onServer} hint={`серверов включено: ${running.length} из ${servers.instances.length}`} tone={onServer ? "ok" : "muted"} />
        <StripCell label="Лобби собираются" value={gathering.length} hint={`игроков в них: ${gathering.reduce((n, l) => n + l.pool, 0)}`} tone={gathering.length ? "accent" : undefined} />
        <StripCell label="Матчи турнира" value={liveMatches.count ?? 0} hint="идут сейчас" href="/admin" tone={(liveMatches.count ?? 0) > 0 ? "danger" : undefined} />
        <StripCell label="Жалобы и споры" value={complaints} hint={`жалоб: ${reports.count ?? 0} · споров: ${disputes.count ?? 0}`} tone={complaints ? "warn" : undefined} href="/admin/messages" />
      </Strip>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.75fr)_minmax(340px,1fr)]">
        <div className="min-w-0 space-y-8">
          <Section title="Игры" count={games.length} action={<SectionLink href="/admin/servers">Серверы</SectionLink>}>
            {games.length === 0 ? (
              <Quiet>Сейчас никто не играет. Игра появится здесь, как только лобби начнёт выбор карт.</Quiet>
            ) : (
              <div className="grid gap-5 lg:grid-cols-2">
                {games.map((g) => {
                  const st = stateOf(g);
                  const map = g.maps.find((m) => m.status === "live") ?? g.maps.find((m) => m.status === "pending") ?? g.maps[g.maps.length - 1];
                  const inst = g.server_instance ? byName.get(g.server_instance) : undefined;
                  const need = g.team1.players.length + g.team2.players.length;
                  const on = inst ? humanPlayers(inst) : null;
                  const recent = (events.get(g.lobby_id) ?? []).slice(0, 4);
                  const mins = minutesSince(g.started_at ?? g.created_at, now);
                  return (
                    <div key={g.id} className={cn(ADMIN_CARD, "flex flex-col p-5", g.server_state === "error" && "shadow-[inset_0_0_0_1.5px_var(--color-danger)]")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className={cn("inline-flex items-center gap-1.5 rounded-chip px-2.5 py-1 text-[12.5px] font-bold", st.cls)}>
                          {g.status === "live" && <span className="size-2 animate-pulse rounded-full bg-live" aria-hidden />}
                          {st.label}
                        </span>
                        <span className="num text-[13.5px] text-fg-3">
                          #{g.settings.cup_of?.code ?? g.lobby?.code ?? "—"} · {MODES[g.settings.mode]?.label ?? g.settings.mode} · BO{g.best_of}
                          {mins != null ? ` · ${mins} мин` : ""}
                        </span>
                      </div>
                      <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
                        <span className="truncate text-right text-[16px] font-bold text-fg">{g.team1.name}</span>
                        <span className="num text-[30px] font-extrabold leading-none text-fg">
                          {map?.team1_score ?? 0}:{map?.team2_score ?? 0}
                        </span>
                        <span className="truncate text-[16px] font-bold text-fg">{g.team2.name}</span>
                      </div>
                      <div className="mt-2 text-center text-[13.5px] text-fg-3">
                        {map ? mapLabel(map.map) : "карта не выбрана"}
                        {g.best_of > 1 ? ` · серия ${g.team1_score}:${g.team2_score}` : ""}
                      </div>
                      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink/[0.06] pt-3 text-[14px]">
                        <span className="font-semibold text-fg">{g.server_instance ?? "сервер не назначен"}</span>
                        {on != null && (
                          <span className={cn("num", g.status === "live" && on < need ? "font-semibold text-warn" : "text-fg-2")}>
                            на сервере {on} из {need}
                          </span>
                        )}
                        {g.note && <span className="min-w-0 flex-1 basis-full truncate text-fg-3">{g.note}</span>}
                      </div>
                      {recent.length > 0 && (
                        <ul className="mt-3 space-y-1 text-[13.5px]">
                          {recent.map((m) => (
                            <li key={m.id} className={cn("flex gap-2", isDrop(m.body) ? "text-warn" : "text-fg-3")}>
                              <span className="num shrink-0">{formatTime(m.created_at)}</span>
                              <span className="min-w-0">{m.body}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-auto pt-3">
                        {servers.online && g.status === "live" && g.server_instance && <LobbyGameControls instance={g.server_instance} />}
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Link href={roomHref(g)} className={buttonClass("secondary", "sm")}>Открыть лобби</Link>
                          <Link href={`/lobbies/games/${g.id}?tab=stats`} className={buttonClass("ghost", "sm")}>Статистика игры</Link>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Section>

          {running.length > 0 && servers.online && (
            <Section title="Написать игрокам в чат игры">
              <div className={cn(ADMIN_CARD, "p-5")}>
                <ChatBox instances={running.map((i) => i.name)} />
              </div>
            </Section>
          )}
        </div>

        <div className="min-w-0 space-y-8">
          <Section title="Требует внимания" count={alerts}>
            {alerts === 0 ? (
              <Quiet>
                <span className="font-semibold text-ok">Всё спокойно.</span> Вылетов, зависших игр и жалоб нет.
              </Quiet>
            ) : (
              <div className="space-y-2">
                {!servers.online && (
                  <AlertRow tone="danger" title="Серверный ПК не на связи" action={{ href: "/admin/servers", label: "Что делать" }}>
                    Игры не загрузятся на серверы, пока компьютер с серверами не выйдет на связь.
                  </AlertRow>
                )}
                {failed.map((g) => (
                  <AlertRow key={g.id} tone="danger" title={`${title(g)}: сервер не запустился`} action={{ href: roomHref(g), label: "Открыть лобби" }}>
                    {g.note ?? "Карта не загрузилась. Отмените игру в лобби и запустите её заново."}
                  </AlertRow>
                ))}
                {drops.map(({ g, m }) => (
                  <AlertRow key={m.id} tone="warn" title={`Вылет: ${title(g)}`} action={{ href: roomHref(g), label: "Открыть лобби" }}>
                    {formatTime(m.created_at)} · {m.body}. Игра ставится на паузу сама, на возвращение игроку даётся 3 минуты.
                  </AlertRow>
                ))}
                {stuck.map((g) => (
                  <AlertRow key={g.id} tone="warn" title={`${title(g)}: игроки не заходят`} action={{ href: roomHref(g), label: "Открыть лобби" }}>
                    Сервер {g.server_instance} готов уже {minutesSince(g.server_ready_at, now)} мин, а игра не началась. Через 20 минут она отменится сама.
                  </AlertRow>
                ))}
                {complaints > 0 && (
                  <AlertRow tone="accent" title={`Жалобы и споры: ${complaints}`} action={{ href: (reports.count ?? 0) > 0 ? "/admin/messages" : "/admin", label: "Разобрать" }}>
                    Жалоб на сообщения: {reports.count ?? 0}, споров по матчам турнира: {disputes.count ?? 0}.
                  </AlertRow>
                )}
              </div>
            )}
          </Section>

          <Section title="Лобби собираются" count={gathering.length} action={<SectionLink href="/lobbies">Все лобби</SectionLink>}>
            {gathering.length === 0 ? (
              <Quiet>Открытых лобби, которые набирают игроков, сейчас нет.</Quiet>
            ) : (
              <div className={cn(ADMIN_CARD, "divide-y divide-ink/[0.06]")}>
                {gathering.map((l) => {
                  const need = playersNeeded(l.settings);
                  return (
                    <Link key={l.code} href={`/lobby/${l.code}`} className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-surface-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-fg">
                          #{l.code} · {l.host.nickname}
                        </span>
                        <span className="block truncate text-[13.5px] text-fg-3">
                          {MODES[l.settings.mode]?.label ?? l.settings.mode} · BO{l.settings.best_of} · на странице сейчас: {l.online}
                        </span>
                      </span>
                      <span className={cn("num text-[18px] font-bold", l.pool >= need ? "text-ok" : "text-fg")}>
                        {l.pool}/{need}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </Section>

          <Section title="Серверы" action={<SectionLink href="/admin/servers">Управление</SectionLink>}>
            <div className={cn(ADMIN_CARD, "divide-y divide-ink/[0.06]")}>
              {servers.instances.map((i) => {
                const g = games.find((x) => x.server_instance === i.name);
                return (
                  <div key={i.name} className="flex items-center gap-3 px-5 py-3 text-[14.5px]">
                    <span className={cn("size-2 shrink-0 rounded-full", !i.running ? "bg-ink/15" : g ? "bg-live" : "bg-ok")} aria-hidden />
                    <span className="num w-20 font-bold text-fg">{i.name}</span>
                    <span className="min-w-0 flex-1 truncate text-fg-2">{!i.running ? "выключен" : g ? title(g) : i.match_id ? "матч турнира" : "свободен"}</span>
                    {i.running && <span className="num text-fg-3">{humanPlayers(i) ?? 0} игр.</span>}
                  </div>
                );
              })}
              {servers.instances.length === 0 && <div className="px-5 py-4 text-[14.5px] text-fg-3">Серверы появятся, когда серверный ПК выйдет на связь.</div>}
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
