"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import * as A from "@/app/actions/lobby";
import { Confirm } from "@/components/lobby/confirm";
import { CheatReport } from "@/components/lobby/cheat-report";
import { GuardBanner } from "@/components/lobby/guard-banner";
import type { LobbyView, ViewMember } from "@/lib/lobby-view";
import type { LobbySettings } from "@/lib/lobby-settings";
import { mapLabel } from "@/lib/maps";
import { useToast } from "../toast";
import { VoiceCard } from "../voice";
import {
  AdvancedSettings,
  MapThumb,
  QuickSettings,
  type MapOption,
  type Template,
} from "./settings";
import {
  Button,
  Sheet,
  Status,
  Steps,
  lobbyStatus,
  buttonClass as btnClass,
  cn,
} from "@/components/ds";
import { Icon } from "./ui";
import { MobileStickyCta } from "@/components/public/callout";
import { CenterColumn, StageBanner } from "./center";
import { Chat } from "./chat";
import { Countdown, LobbyClock } from "./countdown";
import { Gate, JoinGate } from "./join-gate";
import { LiveStats } from "./game-panel";
import { RoundStrip, TeamCompare } from "./live";
import { CopyConnect } from "../copy-connect";
import { EmptySlot, Panel, PlayerLine, TeamCard } from "./team-card";
import { BalanceStrip } from "./balance";
import {
  CupBoard,
  CupBracket,
  CupResult,
  CupTeams,
  MyMatchBanner,
} from "./cup";
import { playersNeeded, potBank } from "@/lib/lobby-settings";
import { phaseOf, useLobbyView, type Run } from "./use-lobby-view";
import { useT } from "@/lib/i18n/client";
import { RoomBracket, RoomChampion } from "@/components/next/room-cup";
import { QuickRoom } from "@/components/next/quick-room";
import {
  RoomHead,
  RoomLane,
  RoomPool,
  RoomSeats,
  RoomTeams,
  FreeChoice,
  HostButton,
} from "@/components/next/room";
import { POT_DISCLAIMER } from "./pot";
import { useSetNavSection } from "@/components/shell/section";
import { tr } from "@/lib/i18n/core";

type Slot = ViewMember["slot"];

/** Сторона команды на идущей карте — рядом с её названием на баннере */
function SideChip({ side }: { side: "CT" | "T" }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-[5px] px-1.5 py-0.5 text-[11px] font-extrabold leading-none text-white [text-shadow:none]",
        side === "CT" ? "bg-side-ct" : "bg-side-t",
      )}
    >
      {side}
    </span>
  );
}

function LobbyProgress({ phase }: { phase: ReturnType<typeof phaseOf> }) {
  const t = useT();
  if (phase === "closed") return null;

  const labels = [
    tr("Комната"),
    tr("Готовность"),
    tr("Вето"),
    tr("Сервер"),
    tr("Игра"),
  ] as const;
  const current =
    phase === "waiting" || phase === "draft"
      ? 0
      : phase === "ready_check"
        ? 1
        : phase === "veto"
          ? 2
          : phase === "server"
            ? 3
            : 4;

  return (
    <Steps
      direction="horizontal"
      steps={labels.map((title, index) => ({
        title: t(title),
        state:
          index < current ? "done" : index === current ? "current" : "todo",
      }))}
    />
  );
}

/** Короткий сигнал (браузер пускает звук после любого клика на сайте) */
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 990].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.16;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.35);
    });
    setTimeout(() => ctx.close(), 900);
  } catch {}
}

// ───────────────────────── страница

export function LobbyRoom({
  code,
  initial,
  maps,
  templates: initialTemplates,
  invite,
  origin,
  voice,
  isNew = false,
}: {
  code: string;
  initial: LobbyView;
  maps: MapOption[];
  templates: Template[];
  invite: string | null;
  /** адрес сайта для ссылки-приглашения (с сервера — разметка совпадает) */
  origin: string;
  /** адрес сервера TeamSpeak клуба; null — блок голосовой связи скрыт */
  voice?: string | null;
  /** новая версия сайта: другое расположение комнаты */
  isNew?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const { view, setView, load, offset, beginMutation, endMutation } =
    useLobbyView(code, initial);
  const [busy, start] = useTransition();
  const [tab, setTab] = useState<"chat" | "settings">(() =>
    initial.me?.isHost || initial.me?.isAdmin ? "settings" : "chat",
  );
  const [advanced, setAdvanced] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [matchTab, setMatchTab] = useState<"match" | "stats">("match");
  const [templates, setTemplates] = useState(initialTemplates);
  const settingsQueue = useRef<Promise<void>>(Promise.resolve());

  const run = useCallback<Run>(
    (fn, ok) => {
      // Fence poll ДО старта transition, чтобы уже летящий stale request
      // не успел перетереть optimistic UI.
      beginMutation();
      start(async () => {
        try {
          const r = await fn();
          if (r?.error) toast.error(r.error);
          else if (ok) toast.success(ok);
        } finally {
          await endMutation();
        }
      });
    },
    [beginMutation, endMutation, toast],
  );

  const { lobby, me, members, game } = view;
  const s = lobby.settings;
  const isHost = !!me?.isHost || !!me?.isAdmin;
  const isMember = !!me?.slot;
  const editable = isHost && lobby.status === "waiting";
  // куда ведёт «назад»: игра на банк, большое лобби и комнаты его матчей создаются в «Миксе» — туда и возвращаем
  const mix = !!(s.pot || s.cup_of || view.teams.length > 2);
  useSetNavSection(mix ? "/twenty" : null);
  // комната матча большого лобби возвращает к его сетке, а не в общий раздел
  const home = s.cup_of
    ? { href: `/lobby/${s.cup_of.code}`, label: t("К сетке") }
    : mix
      ? { href: "/twenty", label: t("В Микс") }
      : { href: "/lobbies", label: t("К списку лобби") };

  const patch = useCallback(
    (p: Partial<LobbySettings>) => {
      setView((v) => ({
        ...v,
        lobby: { ...v.lobby, settings: { ...v.lobby.settings, ...p } },
      }));
      run(() => {
        const update = settingsQueue.current.then(() =>
          A.updateSettings(code, p),
        );
        settingsQueue.current = update.then(
          () => undefined,
          () => undefined,
        );
        return update;
      });
    },
    [code, run, setView],
  );

  // звук: началась проверка готовности / сервер готов
  const prevCheck = useRef(lobby.ready_check_until);
  const prevServer = useRef(game?.server_state);
  useEffect(() => {
    if (
      lobby.ready_check_until &&
      !prevCheck.current &&
      me?.slot?.startsWith("team")
    )
      chime();
    if (
      game?.server_state === "ready" &&
      prevServer.current !== "ready" &&
      me?.inGame
    )
      chime();
    prevCheck.current = lobby.ready_check_until;
    prevServer.current = game?.server_state;
  }, [lobby.ready_check_until, game?.server_state, me?.slot, me?.inGame]);

  // игра закончилась — сразу открываем комнату матча со статистикой (у тех, у кого лобби было открыто во время игры)
  const playedGame = useRef<string | null>(null);
  useEffect(() => {
    if (game && (game.status === "live" || game.status === "waiting")) {
      playedGame.current = game.id;
      return;
    }
    const id = playedGame.current;
    if (!id) return;
    if (
      (game?.id === id && game.status === "finished") ||
      view.history.some((h) => h.id === id)
    ) {
      playedGame.current = null;
      router.push(`/lobbies/games/${id}?tab=stats`);
    } else if (game?.id === id && game.status === "cancelled") {
      playedGame.current = null;
    }
  }, [game, view.history, router]);

  if (view.access === "closed_lobby") {
    return (
      <Gate
        title={t("Лобби закрыто")}
        text={t(
          "Это лобби уже закрыто. Создайте новое или найдите открытое в списке.",
        )}
      >
        <Link href={home.href} className={btnClass("primary", "md")}>
          {home.label}
        </Link>
      </Gate>
    );
  }
  if (view.access === "password")
    return <JoinGate code={code} view={view} invite={invite} onJoined={load} />;

  const byId = new Map(members.map((m) => [m.id, m]));
  const team1 = members.filter((m) => m.slot === "team1");
  const team2 = members.filter((m) => m.slot === "team2");
  const waiting = members.filter((m) => m.slot === "wait");
  const specs = members.filter((m) => m.slot === "spec");
  // «Десятка»: до выбора капитанами все игроки стоят в ожидании — считаем и их
  // несколько команд (лобби на 20–40 игроков): составы и сетка вместо двух карточек команд
  const many = view.teams.length > 2;
  const liveTabs = !many && game?.status === "live";
  // счёт на баннере: по ходу карты — её раунды и стороны команд, после игры — итог и победитель
  const lastMap = game?.maps.filter((m) => m.status === "finished").at(-1);
  const head =
    !game || many
      ? null
      : game.status === "live"
        ? (() => {
            const m =
              game.maps.find((x) => x.status === "live") ?? game.maps[0];
            return m
              ? {
                  a: m.team1_score,
                  b: m.team2_score,
                  side1: game.live_side1,
                  won: null as string | null,
                }
              : null;
          })()
        : game.status === "finished" && game.winner
          ? {
              a:
                game.best_of > 1
                  ? game.team1_score
                  : (lastMap?.team1_score ?? 0),
              b:
                game.best_of > 1
                  ? game.team2_score
                  : (lastMap?.team2_score ?? 0),
              side1: null,
              won: game.winner === 1 ? game.team1.name : game.team2.name,
            }
          : null;
  // идёт карта: её счёт показан прямо на баннере
  const liveMap =
    game?.status === "live"
      ? (game.maps.find((m) => m.status === "live") ?? game.maps[0] ?? null)
      : null;
  const needPlayers = playersNeeded(s);
  const playersNow =
    s.pot || many
      ? members.filter((m) => m.slot !== "spec").length
      : team1.length +
        team2.length +
        lobby.bots.team1.length +
        lobby.bots.team2.length;
  const draft = lobby.draft;
  const myTurnInDraft =
    !!draft && !!me && me.id === draft.captains[draft.turn - 1];
  const inviteUrl =
    origin && lobby.invite_token
      ? `${origin}/lobby/${lobby.code}?t=${lobby.invite_token}`
      : null;
  const headMap =
    game?.maps.find((m) => m.status !== "finished")?.map ??
    game?.maps[0]?.map ??
    s.maps[0] ??
    "de_mirage";
  const phase = phaseOf(view);
  const meMember = members.find((m) => m.id === me?.id);
  const needsReady =
    phase === "ready_check" &&
    !!meMember &&
    meMember.slot.startsWith("team") &&
    !meMember.ready;

  const join = (slot?: Slot) =>
    run(() => A.joinLobby(code, { slot, invite: invite ?? undefined }));
  const clickEmpty = (slot: Slot) => {
    if (!me)
      return router.push(`/login?next=${encodeURIComponent(`/lobby/${code}`)}`);
    if (!isMember) return join(slot);
    run(() => A.moveSelf(code, slot));
  };

  const copyInvite = inviteUrl
    ? () =>
        navigator.clipboard
          .writeText(inviteUrl)
          .then(() =>
            toast.success(
              lobby.visibility === "public"
                ? t("Ссылка скопирована")
                : t("Ссылка скопирована — по ней можно войти без пароля"),
            ),
          )
    : null;
  const showProgress =
    phase !== "waiting" && phase !== "draft" && phase !== "closed";
  // большое лобби до матчей: доска выбора — команды по бокам, свободные игроки посередине
  const board = many && lobby.status === "waiting";
  // наблюдатели выключены (и никого там нет) — блока нет вовсе
  const spectatorsPanel =
    s.max_spectators > 0 || specs.length > 0 ? (
      <Panel
        title={t("Наблюдатели")}
        count={`${specs.length}/${s.max_spectators}`}
      >
        <div
          className={cn("grid gap-2", board && "sm:grid-cols-2 lg:grid-cols-4")}
        >
          {specs.map((m) => (
            <PlayerLine
              key={m.id}
              m={m}
              view={view}
              isHost={isHost}
              run={run}
              code={code}
            />
          ))}
          {specs.length < s.max_spectators && (
            <EmptySlot onClick={() => clickEmpty("spec")} />
          )}
        </div>
      </Panel>
    ) : null;

  const settingsPanel = (
    <div className="space-y-3">
      {!editable && (
        <div className="rounded-control border border-line-subtle bg-shell px-4 py-3 text-meta text-fg-3">
          {lobby.status !== "waiting"
            ? t("Идёт игра — настройки меняются между матчами.")
            : t("Менять настройки может только хост лобби.")}
        </div>
      )}
      <QuickSettings
        s={s}
        editable={editable}
        patch={patch}
        maps={maps}
        images={view.mapImages}
        onAdvanced={() => setAdvanced(true)}
      />
      {editable && <VisibilityRow view={view} run={run} code={code} />}
      <Button block onClick={() => setAdvanced(true)}>
        {Icon.gear("size-5")} {t("Расширенные настройки")}
      </Button>
      {isHost && lobby.status !== "closed" && (
        <Confirm
          title={t("Закрыть лобби?")}
          text={t(
            "Лобби закроется для всех игроков, идущая игра будет остановлена.",
          )}
          label={t("Да, закрыть")}
          onConfirm={() => run(() => A.closeLobbyAction(code))}
        >
          {(open) => (
            <Button variant="danger" size="sm" block onClick={open}>
              {t("Закрыть лобби")}
            </Button>
          )}
        </Confirm>
      )}
    </div>
  );
  const historyPanel = view.history.length > 0 && (
    <Panel title={t("Сыгранные матчи")} count={view.history.length}>
      <div className="divide-y divide-line-subtle">
        {view.history.map((h) => (
          <Link
            key={h.id}
            href={`/lobbies/games/${h.id}`}
            className="flex min-h-14 items-center gap-3 py-2.5 text-[14px] hover:text-accent"
          >
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-right",
                h.winner === 1 && "font-semibold",
              )}
            >
              {h.team1}
            </span>
            <span className="num shrink-0 rounded-control bg-ink/[0.05] px-2 py-0.5 font-semibold">
              {h.team1_score}:{h.team2_score}
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                h.winner === 2 && "font-semibold",
              )}
            >
              {h.team2}
            </span>
            <span className="hidden shrink-0 text-meta text-fg-3 sm:inline">
              {h.maps.map(mapLabel).join(", ")}
            </span>
          </Link>
        ))}
      </div>
    </Panel>
  );
  const dialogs = (
    <>
      <AdvancedSettings
        open={advanced}
        onClose={() => setAdvanced(false)}
        s={s}
        editable={editable}
        patch={patch}
        maps={maps}
        images={view.mapImages}
        templates={templates}
        onTemplatesChange={() => A.myTemplates().then(setTemplates)}
      />

      {needsReady && (
        <MobileStickyCta
          note={
            <>
              {t("Проверка готовности")} ·{" "}
              <Countdown deadline={lobby.ready_check_until} /> {t("с")}
            </>
          }
        >
          <Button
            block
            size="lg"
            loading={busy}
            onClick={() => run(() => A.toggleReady(code))}
          >
            {t("Я готов")}
          </Button>
        </MobileStickyCta>
      )}
    </>
  );

  if (isNew) {
    const ctx = { view, isHost, busy, run, code };
    const actions = (
      <CenterColumn
        part="actions"
        view={view}
        isHost={isHost}
        busy={busy}
        run={run}
        code={code}
        onInvite={null}
      />
    );
    const liveNote =
      liveMap && game
        ? [
            mapLabel(liveMap.map),
            t("Раунд {n}", {
              n: liveMap.team1_score + liveMap.team2_score + 1,
            }),
            game.best_of > 1 &&
              `${t("серия")} ${game.team1_score}:${game.team2_score}`,
          ]
            .filter(Boolean)
            .join(" · ")
        : null;
    return (
      <LobbyClock value={offset}>
        <div className="nx-part nx-room">
          <nav className="nx-room-tools" aria-label={t("Лобби")}>
            {!(s.quick && me?.inGame) && <Link href={home.href}>{home.label}</Link>}
            {/* быстрая игра: составы и настройки собрал сайт — приглашать, менять настройки и передавать хоста нечего */}
            {!s.quick && copyInvite && lobby.status !== "closed" && (
              <button type="button" onClick={copyInvite}>
                {Icon.link("size-[18px]")} {t("Пригласить")}
              </button>
            )}
            {!s.quick && isHost && (
              <button type="button" onClick={() => setSettingsOpen(true)}>
                {Icon.gear("size-[18px]")} {t("Настройки")}
              </button>
            )}
            {!s.quick && isHost && lobby.status !== "closed" && <HostButton ctx={ctx} />}
            {liveMap && game?.server_address && (
              <CopyConnect address={game.server_address} size="md" />
            )}
            {liveMap && game?.gotv_address && (
              <CopyConnect
                address={game.gotv_address}
                size="md"
                label={t("Скопировать {label}", { label: "GOTV" })}
              />
            )}
            {liveMap && me?.isAdmin && (
              <Confirm
                title={t("Отменить игру?")}
                text={t(
                  "Матч снимется с сервера, счёт этой игры пропадёт. Вернуть его можно будет только вручную.",
                )}
                label={t("Да, отменить")}
                onConfirm={() => run(() => A.cancelCurrentGame(code))}
              >
                {(open) => (
                  <button
                    type="button"
                    className="nx-leave"
                    disabled={busy}
                    onClick={open}
                  >
                    {t("Остановить матч")}
                  </button>
                )}
              </Confirm>
            )}
            {lobby.status === "closed" ||
            view.watch ||
            liveMap ||
            (me?.inGame &&
              game &&
              game.status !== "finished" &&
              game.status !== "cancelled") ? null : isMember ? (
              <button
                type="button"
                className="nx-leave"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const r = await A.leaveLobby(code);
                    if (!r?.error) router.push(home.href);
                    return r;
                  })
                }
              >
                {t("Покинуть лобби")}
              </button>
            ) : (
              <Button onClick={() => (me ? join() : clickEmpty("wait"))}>
                {t("Войти в лобби")}
              </Button>
            )}
          </nav>
          <RoomHead
            view={view}
            facts={[
              many
                ? `${view.teams.length} ${t.plural(view.teams.length, "команда", "команды", "команд")}`
                : null,
              many
                ? s.cup_format === "round"
                  ? t("круговая")
                  : t("сетка")
                : null,
              `BO${s.best_of}`,
              s.maps.length === 1
                ? mapLabel(s.maps[0])
                : t("карт на выбор: {n}", { n: s.maps.length }),
              s.network === "lan" ? t("LAN · клуб") : t("Интернет"),
              lobby.visibility === "public"
                ? t("открытое")
                : lobby.visibility === "closed"
                  ? t("по паролю")
                  : t("приватное"),
              lobby.host_name ? t("хост {name}", { name: lobby.host_name }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            now={playersNow}
            need={needPlayers}
            photo={view.mapImages[headMap] ?? null}
            score={
              head && game
                ? {
                    a: head.a,
                    b: head.b,
                    team1: game.team1.name,
                    team2: game.team2.name,
                    note: head.won
                      ? t("Победа {name}", { name: head.won })
                      : liveNote,
                  }
                : null
            }
            action={
              phase === "waiting" ||
              (phase === "draft" && draft?.free) ||
              (many && lobby.status === "playing")
                ? actions
                : null
            }
          />

          {/* быстрая игра: команды по краям, бан карт посередине — на всю ширину, над чатом */}
          {s.quick && view.game && !(liveTabs && matchTab === "stats") && (
            <QuickRoom
              view={view}
              busy={busy}
              run={run}
              code={code}
              after={
                phase !== "closed" ? <StageBanner view={view} isHost={isHost} busy={busy} run={run} code={code} /> : null
              }
            />
          )}
          {s.quick && view.game && voice && phase !== "live" && phase !== "closed" && (
            <VoiceCard wide address={voice} linked={me ? !!view.members.find((m) => m.id === me.id)?.voice : undefined} />
          )}

          <div className={cn("nx-room-grid", s.quick && phase !== "live" && "nx-q-grid")}>
            <div className="nx-room-main">
              {view.me && view.me.slot !== "spec" && <GuardBanner required={lobby.settings.guard} />}
            {view.me && (view.game || view.history.length > 0) && <CheatReport code={code} members={view.members} meId={view.me.id} />}
              {view.cup?.myRoom && <MyMatchBanner room={view.cup.myRoom} />}
              {/* чей ход в выборе игроков — над самими игроками, отдельной плашки нет */}
              {phase !== "draft" && phase !== "closed" && !(s.quick && view.game && !(liveTabs && matchTab === "stats")) && (
                <StageBanner
                  view={view}
                  isHost={isHost}
                  busy={busy}
                  run={run}
                  code={code}
                />
              )}

              {many && view.cup && (
                <RoomChampion
                  cup={view.cup}
                  bank={s.pot ? potBank(s) : 0}
                  closed={lobby.status === "closed"}
                  ctx={ctx}
                />
              )}
              {many && view.cup && <RoomBracket cup={view.cup} ctx={ctx} />}
              {/* пока идёт набор, команд ещё нет: показываем места. Команды появляются вместе с капитанами */}
              {board &&
              !draft &&
              !view.teams.some((x) =>
                members.some((m) => m.slot === x.slot),
              ) ? (
                <RoomSeats
                  ctx={ctx}
                  need={needPlayers}
                  onJoin={() => clickEmpty("wait")}
                />
              ) : (
                many && (
                  <>
                    {board && !draft?.free && (
                      <RoomPool ctx={ctx} onJoin={() => clickEmpty("wait")} />
                    )}
                    {draft?.free && <FreeChoice ctx={ctx} />}
                    <RoomTeams
                      ctx={ctx}
                      onSeat={
                        draft?.free &&
                        !lobby.ready_check_until &&
                        !(me && draft.captains.includes(me.id))
                          ? clickEmpty
                          : null
                      }
                    />
                    {board && draft?.free && (
                      <RoomPool
                        ctx={ctx}
                        onJoin={
                          !me?.slot ||
                          me.slot === "wait" ||
                          draft.captains.includes(me.id)
                            ? null
                            : () => clickEmpty("wait")
                        }
                      />
                    )}
                  </>
                )
              )}

              {liveTabs && (
                <div className="nx-seg w-fit">
                  <button
                    type="button"
                    aria-pressed={matchTab === "match"}
                    onClick={() => setMatchTab("match")}
                  >
                    {t("Матч")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={matchTab === "stats"}
                    onClick={() => setMatchTab("stats")}
                  >
                    {t("Статистика")}
                  </button>
                </div>
              )}
              {liveTabs && game?.live_rounds && game.live_rounds.length > 0 && (
                <RoundStrip
                  rounds={game.live_rounds}
                  team1={game.team1.name}
                  team2={game.team2.name}
                />
              )}
              {liveTabs && matchTab === "match" && game?.live_stats && (
                <TeamCompare rows={game.live_stats} />
              )}
              {liveTabs && matchTab === "stats" && game && (
                <LiveStats
                  rows={game.live_stats ?? []}
                  team1={game.team1.name}
                  team2={game.team2.name}
                  duels={game.live_duels}
                  avatars={
                    new Map(members.map((m) => [m.steam_id, m.avatar_url]))
                  }
                />
              )}

              {!many && !(s.quick && view.game) && !(liveTabs && matchTab === "stats") && (
                <>
                  {draft?.free && <FreeChoice ctx={ctx} />}
                  <div className="nx-sides">
                    <RoomLane
                      ctx={ctx}
                      index={0}
                      onEmpty={() => clickEmpty("team1")}
                    />
                    <RoomLane
                      ctx={ctx}
                      index={1}
                      onEmpty={() => clickEmpty("team2")}
                    />
                  </div>
                  {view.balance && !liveMap && (
                    <BalanceStrip
                      balance={view.balance}
                      team1={lobby.team1_name}
                      team2={lobby.team2_name}
                    />
                  )}
                  {(waiting.length > 0 ||
                    draft ||
                    (lobby.status === "waiting" &&
                      isMember &&
                      me?.slot !== "wait")) && (
                    <RoomPool
                      ctx={ctx}
                      onJoin={
                        me?.slot === "wait" ? null : () => clickEmpty("wait")
                      }
                    />
                  )}
                </>
              )}

              {spectatorsPanel}
              {historyPanel}
              {s.pot && s.pot_fee > 0 && (
                <p className="nx-note">{t(POT_DISCLAIMER)}</p>
              )}
            </div>
            <aside className="nx-room-side">
              <h2>{t("Чат")}</h2>
              <Chat
                view={view}
                code={code}
                onSent={load}
                canWrite={isMember || !!me?.isAdmin}
              />
              {voice && !(s.quick && view.game && phase !== "live" && phase !== "closed") && (
                <VoiceCard
                  address={voice}
                  linked={
                    me
                      ? !!view.members.find((m) => m.id === me.id)?.voice
                      : undefined
                  }
                />
              )}
            </aside>
          </div>
        </div>
        <Sheet
          open={settingsOpen && !advanced}
          onClose={() => setSettingsOpen(false)}
          title={t("Настройки")}
          width={600}
          center
        >
          {settingsPanel}
        </Sheet>
        {dialogs}
      </LobbyClock>
    );
  }

  return (
    <LobbyClock value={offset}>
      <div
        className={cn(
          "mx-auto w-full px-4 pb-16 pt-6 sm:px-6 lg:px-8",
          many ? "max-w-[1840px]" : "max-w-wide",
        )}
      >
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <main className="min-w-0 space-y-5">
            {view.me && view.me.slot !== "spec" && <GuardBanner required={lobby.settings.guard} />}
            {/* баннер карты: навигация, число игроков, выход */}
            <MapThumb
              map={headMap}
              image={view.mapImages[headMap]}
              className="rounded-surface border border-line-subtle"
            >
              {/* счёт лежит на фото карты: затемняем его, чтобы цифры и названия команд читались на светлых картах */}
              {head && <span className="absolute inset-0 bg-black/40" />}
              <div
                className={cn(
                  "relative flex flex-col justify-between p-3 sm:p-4",
                  head ? "min-h-[220px] gap-3" : "min-h-[148px] gap-6",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Link
                      href={home.href}
                      className="inline-flex h-10 items-center gap-2 rounded-control bg-bg/70 px-3 text-[14px] font-medium text-fg backdrop-blur-sm transition-colors hover:bg-bg/90"
                    >
                      {Icon.back("size-4")}
                      <span className="hidden sm:inline">{home.label}</span>
                    </Link>
                    {copyInvite && (
                      <button
                        type="button"
                        onClick={copyInvite}
                        title={t("Скопировать ссылку-приглашение")}
                        aria-label={t("Скопировать ссылку-приглашение")}
                        className="grid size-10 place-items-center rounded-control bg-bg/70 text-fg backdrop-blur-sm transition-colors hover:bg-bg/90"
                      >
                        {Icon.link("size-[18px]")}
                      </button>
                    )}
                  </div>
                  <span className="num absolute left-1/2 top-0 hidden -translate-x-1/2 rounded-b-control bg-bg/80 px-4 py-2 text-[13px] font-medium text-fg-2 backdrop-blur-sm sm:block">
                    {t("Игроков")}{" "}
                    <span className="text-fg">
                      {playersNow}/{needPlayers}
                    </span>
                  </span>
                  {liveMap &&
                    game &&
                    (game.server_address ||
                      game.gotv_address ||
                      me?.isAdmin) && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {game.server_address && (
                          <CopyConnect
                            address={game.server_address}
                            size="md"
                          />
                        )}
                        {game.gotv_address && (
                          <CopyConnect
                            address={game.gotv_address}
                            size="md"
                            label={t("Скопировать {label}", { label: "GOTV" })}
                          />
                        )}
                        {me?.isAdmin && (
                          <Confirm
                            title={t("Отменить игру?")}
                            text={t(
                              "Матч снимется с сервера, счёт этой игры пропадёт. Вернуть его можно будет только вручную.",
                            )}
                            label={t("Да, отменить")}
                            onConfirm={() =>
                              run(() => A.cancelCurrentGame(code))
                            }
                          >
                            {(open) => (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={open}
                                className="inline-flex h-10 items-center rounded-control border border-danger/40 bg-[#1a0b10cc] px-3 text-[14px] font-medium text-danger backdrop-blur-sm transition-colors hover:bg-danger/20 disabled:opacity-60"
                              >
                                {t("Остановить матч")}
                              </button>
                            )}
                          </Confirm>
                        )}
                      </div>
                    )}
                  {/* закрытое лобби и игрок идущей игры: кнопки выхода нет (сервер выйти тоже не даст) */}
                  {lobby.status === "closed" ||
                  view.watch ||
                  liveMap ||
                  (me?.inGame &&
                    game &&
                    game.status !== "finished" &&
                    game.status !== "cancelled") ? null : isMember ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await A.leaveLobby(code);
                          if (!r?.error) router.push(home.href);
                          return r;
                        })
                      }
                      className="inline-flex h-10 items-center gap-2 rounded-control border border-danger/40 bg-[#1a0b10cc] px-3 text-[14px] font-medium text-danger backdrop-blur-sm transition-colors hover:bg-danger/20 disabled:opacity-60"
                    >
                      {t("Покинуть лобби")} {Icon.exit("size-4")}
                    </button>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => (me ? join() : clickEmpty("wait"))}
                    >
                      {t("Войти в лобби")}
                    </Button>
                  )}
                </div>
                {head && game && (
                  <div className="[text-shadow:0_2px_12px_rgb(0_0_0/0.75)]">
                    {head.won && (
                      <div className="mb-1 text-center text-[12px] font-bold uppercase tracking-[0.2em] text-[#7CFF4F]">
                        {t("Победа {name}", { name: head.won })}
                      </div>
                    )}
                    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 sm:gap-6">
                      <div className="flex min-w-0 items-center justify-end gap-2">
                        {head.side1 && <SideChip side={head.side1} />}
                        <span className="truncate text-[15px] font-semibold text-white sm:text-[22px]">
                          {game.team1.name}
                        </span>
                      </div>
                      <div className="num flex items-baseline gap-1.5 text-[52px] font-extrabold italic leading-none tracking-[-0.02em] text-white sm:text-[84px]">
                        <span
                          key={`a${head.a}`}
                          className={cn(
                            "inline-block animate-[score-pop_.6s_ease-out]",
                            head.a > head.b && "text-[#7CFF4F]",
                          )}
                        >
                          {head.a}
                        </span>
                        <span className="text-white/70">:</span>
                        <span
                          key={`b${head.b}`}
                          className={cn(
                            "inline-block animate-[score-pop_.6s_ease-out]",
                            head.b > head.a && "text-[#7CFF4F]",
                          )}
                        >
                          {head.b}
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[15px] font-semibold text-white sm:text-[22px]">
                          {game.team2.name}
                        </span>
                        {head.side1 && (
                          <SideChip side={head.side1 === "CT" ? "T" : "CT"} />
                        )}
                      </div>
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* заголовок лежит на фото карты под тёмной подложкой — он всегда белый, иначе в светлой теме его не прочитать */}
                      <h1
                        className={cn(
                          "num font-bold tracking-[-0.02em] text-white [text-shadow:0_1px_8px_rgb(0_0_0/0.6)]",
                          head
                            ? "text-[16px] sm:text-[18px]"
                            : "text-[24px] sm:text-[30px]",
                        )}
                      >
                        {t("Лобби #{code}", { code: lobby.code })}
                      </h1>
                      <Status info={lobbyStatus[phase]} size="sm" />
                    </div>
                    <p className="mt-1 truncate text-meta font-medium text-white/85 [text-shadow:0_1px_6px_rgb(0_0_0/0.6)]">
                      {mapLabel(headMap)}
                      {liveMap && game && game.best_of > 1
                        ? ` · ${t("серия")} ${game.team1_score}:${game.team2_score}`
                        : ""}{" "}
                      ·{" "}
                      {lobby.visibility === "public"
                        ? t("открытое")
                        : lobby.visibility === "closed"
                          ? t("по паролю")
                          : t("приватное")}
                    </p>
                  </div>
                  <span className="num rounded-control bg-bg/70 px-3 py-1.5 text-meta text-fg-2 backdrop-blur-sm sm:hidden">
                    {playersNow}/{needPlayers}
                  </span>
                </div>
              </div>
            </MapThumb>

            {/* идёт карта: сразу под баннером со счётом — вкладки «Матч» (составы с цифрами игроков) и «Статистика» (таблица по командам) */}
            {liveTabs && (
              <div
                role="tablist"
                aria-label={t("Матч")}
                className="flex justify-center gap-2 border-b border-line-subtle"
              >
                {(
                  [
                    ["match", t("Матч")],
                    ["stats", t("Статистика")],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={matchTab === key}
                    onClick={() => setMatchTab(key)}
                    className={cn(
                      "-mb-px h-11 border-b-2 px-5 text-[15px] font-semibold transition-colors",
                      matchTab === key
                        ? "border-accent text-accent"
                        : "border-transparent text-fg-3 hover:text-fg",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {showProgress && !liveMap && (
              <div className="rounded-surface border border-line-subtle bg-shell px-4 py-3">
                <LobbyProgress phase={phase} />
              </div>
            )}

            {view.cup?.myRoom && <MyMatchBanner room={view.cup.myRoom} />}

            {/* на доске выбора ход капитана показан прямо над свободными игроками */}
            {/* закрытое лобби: о том, что оно закрыто, говорит метка в шапке — отдельной красной плашки нет */}
            {!(board && phase === "draft") && phase !== "closed" && (
              <StageBanner
                view={view}
                isHost={isHost}
                busy={busy}
                run={run}
                code={code}
              />
            )}

            {many && (
              <>
                {view.cup && (
                  <CupResult
                    cup={view.cup}
                    code={code}
                    bank={s.pot ? potBank(s) : 0}
                    isHost={isHost}
                    busy={busy}
                    run={run}
                    closed={lobby.status === "closed"}
                  />
                )}
                {view.cup && (
                  <CupBracket
                    cup={view.cup}
                    isHost={isHost}
                    busy={busy}
                    run={run}
                    code={code}
                  />
                )}
                {board ? (
                  <CupBoard
                    onSeat={
                      draft?.free &&
                      !lobby.ready_check_until &&
                      !(me && draft.captains.includes(me.id))
                        ? clickEmpty
                        : null
                    }
                    view={view}
                    isHost={isHost}
                    busy={busy}
                    run={run}
                    code={code}
                    below={
                      <CenterColumn
                        part="info"
                        view={view}
                        isHost={isHost}
                        busy={busy}
                        run={run}
                        code={code}
                        onInvite={
                          board || !lobby.invite_token ? null : copyInvite
                        }
                      />
                    }
                    onJoin={() => clickEmpty("wait")}
                    onInvite={lobby.invite_token ? copyInvite : null}
                    actions={
                      <CenterColumn
                        part="actions"
                        view={view}
                        isHost={isHost}
                        busy={busy}
                        run={run}
                        code={code}
                        onInvite={null}
                      />
                    }
                  />
                ) : (
                  <>
                    <div className="mx-auto w-full max-w-md">
                      <CenterColumn
                        part="actions"
                        view={view}
                        isHost={isHost}
                        busy={busy}
                        run={run}
                        code={code}
                        onInvite={null}
                      />
                    </div>
                    <CupTeams
                      view={view}
                      isHost={isHost}
                      busy={busy}
                      run={run}
                      code={code}
                    />
                  </>
                )}
                {/* нижний ряд: банк, сведения о матче и наблюдатели — карточками одной ширины, а не полосами на весь экран */}
                {board ? (
                  spectatorsPanel
                ) : (
                  <div
                    className={cn(
                      "grid items-start gap-4 md:grid-cols-2",
                      s.pot && "xl:grid-cols-3",
                    )}
                  >
                    <CenterColumn
                      part="info"
                      view={view}
                      isHost={isHost}
                      busy={busy}
                      run={run}
                      code={code}
                      onInvite={
                        board || !lobby.invite_token ? null : copyInvite
                      }
                    />
                    {spectatorsPanel}
                  </div>
                )}
              </>
            )}

            {liveTabs && game?.live_rounds && game.live_rounds.length > 0 && (
              <RoundStrip
                rounds={game.live_rounds}
                team1={game.team1.name}
                team2={game.team2.name}
              />
            )}
            {liveTabs && matchTab === "match" && game?.live_stats && (
              <TeamCompare rows={game.live_stats} />
            )}

            {view.balance && !many && !liveMap && (
              <BalanceStrip
                balance={view.balance}
                team1={lobby.team1_name}
                team2={lobby.team2_name}
              />
            )}

            {liveTabs && matchTab === "stats" && game && (
              <LiveStats
                rows={game.live_stats ?? []}
                team1={game.team1.name}
                team2={game.team2.name}
                duels={game.live_duels}
                avatars={
                  new Map(members.map((m) => [m.steam_id, m.avatar_url]))
                }
              />
            )}

            {/* составы по бокам, в центре — главное действие и сводка, как в комнате матча */}
            <div
              className={cn(
                "grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(220px,260px)_minmax(0,1fr)]",
                (many || (liveTabs && matchTab === "stats")) && "hidden",
              )}
            >
              <TeamCard
                team="team1"
                name={lobby.team1_name}
                members={team1}
                bots={lobby.bots.team1}
                size={s.team_size}
                view={view}
                isHost={isHost}
                busy={busy}
                run={run}
                code={code}
                onEmpty={() => clickEmpty("team1")}
              />
              <div className="order-first lg:order-none lg:pt-1">
                {/* идёт карта: её фото и номер раунда — между составами */}
                {liveMap && (
                  <MapThumb
                    map={liveMap.map}
                    image={view.mapImages[liveMap.map]}
                    className="mb-3 hidden h-[150px] rounded-surface border border-line-subtle lg:block"
                  >
                    <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 px-3 py-2.5 text-[13px] font-semibold text-white [text-shadow:0_1px_6px_rgb(0_0_0/0.7)]">
                      <span className="truncate">{mapLabel(liveMap.map)}</span>
                      <span className="num shrink-0">
                        {t("Раунд {n}", {
                          n: liveMap.team1_score + liveMap.team2_score + 1,
                        })}
                      </span>
                    </span>
                  </MapThumb>
                )}
                <CenterColumn
                  view={view}
                  isHost={isHost}
                  busy={busy}
                  run={run}
                  code={code}
                  onInvite={lobby.invite_token ? copyInvite : null}
                />
              </div>
              <TeamCard
                team="team2"
                name={lobby.team2_name}
                members={team2}
                bots={lobby.bots.team2}
                size={s.team_size}
                view={view}
                isHost={isHost}
                busy={busy}
                run={run}
                code={code}
                onEmpty={() => clickEmpty("team2")}
              />
            </div>

            {(game?.maps.length ?? 0) > 1 ||
            (!game && s.map_choice === "host" && s.best_of > 1) ? (
              <section aria-label={t("Карты серии")}>
                <div className="mb-3 text-title text-fg">{t("Карты")}</div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {(game && game.maps.length
                    ? game.maps.map((m) => m.map)
                    : s.maps
                  ).map((m, i) => {
                    const gm = game?.maps[i];
                    return (
                      <MapThumb
                        key={`${m}-${i}`}
                        map={m}
                        image={view.mapImages[m]}
                        className={cn(
                          "h-20 rounded-surface border",
                          gm?.status === "live"
                            ? "border-live/60"
                            : "border-line-subtle",
                        )}
                      >
                        <span className="absolute bottom-2 left-2.5 text-[12px] font-medium text-fg">
                          {mapLabel(m)}
                        </span>
                        {gm && gm.status !== "pending" && (
                          <span className="num absolute right-2.5 top-2 text-[13px] font-semibold text-fg">
                            {gm.team1_score}:{gm.team2_score}
                          </span>
                        )}
                      </MapThumb>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {!board && !(liveMap && !waiting.length && !spectatorsPanel) && (
              <div
                className={cn(
                  "grid gap-4",
                  !many &&
                    spectatorsPanel &&
                    "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]",
                )}
              >
                {!board && (
                  <Panel
                    title={t("В ожидании")}
                    count={waiting.length}
                    right={
                      draft && !draft.free ? (
                        <span className="text-meta text-accent">
                          {t("выбирает {name}", {
                            name:
                              byId.get(draft.captains[draft.turn - 1])
                                ?.nickname ?? t("капитан"),
                          })}
                          {s.pick_seconds > 0 && (
                            <>
                              {" · "}
                              <Countdown deadline={draft.deadline} /> {t("с")}
                            </>
                          )}
                        </span>
                      ) : (
                        s.filter && (
                          <span className="text-meta text-fg-3">
                            {t("Фильтр игроков включён")}
                          </span>
                        )
                      )
                    }
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      {waiting.map((m) => (
                        <PlayerLine
                          key={m.id}
                          m={m}
                          view={view}
                          isHost={isHost}
                          run={run}
                          code={code}
                        >
                          {myTurnInDraft && (
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                run(() => A.pickInDraft(code, m.id))
                              }
                            >
                              {t("Выбрать")}
                            </Button>
                          )}
                        </PlayerLine>
                      ))}
                      <EmptySlot onClick={() => clickEmpty("wait")} />
                    </div>
                  </Panel>
                )}

                {!many && spectatorsPanel}
              </div>
            )}

            {historyPanel}
          </main>

          <aside className="min-w-0 xl:sticky xl:top-[calc(var(--shell-h)+24px)] xl:self-start">
            {/* настройки лобби — только хосту и админу: остальным игрокам справа виден один чат */}
            {isHost && (
              <div className="mb-3 grid grid-cols-2 gap-1 rounded-control border border-line-subtle bg-shell p-1">
                {(["chat", "settings"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTab(k)}
                    className={cn(
                      "h-9 rounded-[6px] text-[14px] font-medium transition-colors",
                      tab === k
                        ? "bg-elevated text-fg"
                        : "text-fg-3 hover:text-fg",
                    )}
                  >
                    {k === "chat" ? t("Чат") : t("Настройки")}
                  </button>
                ))}
              </div>
            )}

            {tab === "chat" || !isHost ? (
              <Chat
                view={view}
                code={code}
                onSent={load}
                canWrite={isMember || !!me?.isAdmin}
              />
            ) : (
              settingsPanel
            )}
            {voice && (
              <VoiceCard
                address={voice}
                className="mt-5"
                linked={
                  me
                    ? !!view.members.find((m) => m.id === me.id)?.voice
                    : undefined
                }
              />
            )}
          </aside>
        </div>
      </div>

      {dialogs}
    </LobbyClock>
  );
}

// ───────────────────────── тип лобби (в панели настроек)

function VisibilityRow({
  view,
  run,
  code,
}: {
  view: LobbyView;
  run: Run;
  code: string;
}) {
  const t = useT();
  const [vis, setVis] = useState(view.lobby.visibility);
  const [pw, setPw] = useState("");
  const changed = vis !== view.lobby.visibility || pw.length > 0;
  return (
    <div className="space-y-2 rounded-control bg-ink/[0.03] px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="text-fg-3">{Icon.lock()}</span>
        <span className="flex-1 text-[14px]">{t("Тип лобби")}</span>
        <select
          value={vis}
          onChange={(e) => setVis(e.target.value as typeof vis)}
          className="h-9 rounded-[8px] border border-line bg-surface-3 px-3 text-[13px] text-fg"
        >
          <option value="public">{t("Открытое")}</option>
          <option value="closed">{t("Закрытое")}</option>
          <option value="private">{t("Приватное")}</option>
        </select>
      </div>
      {vis !== "public" && (
        <input
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          placeholder={
            view.lobby.has_password
              ? t("Новый пароль (не обязательно)")
              : t("Пароль")
          }
          maxLength={32}
          className="h-9 w-full rounded-[8px] border border-line bg-surface-3 px-3 text-[13px] text-fg outline-none"
        />
      )}
      {changed && (
        <button
          type="button"
          onClick={() => (
            setPw(""),
            run(() => A.setVisibility(code, vis, pw), t("Тип лобби изменён"))
          )}
          className={btnClass("primary", "sm", "w-full")}
        >
          {t("Сохранить")}
        </button>
      )}
    </div>
  );
}
