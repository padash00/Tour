"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import * as A from "@/app/actions/lobby";
import type { LobbyView, ViewMember } from "@/lib/lobby-view";
import type { LobbySettings } from "@/lib/lobby-settings";
import { mapLabel } from "@/lib/maps";
import { useToast } from "../toast";
import { VoiceCard } from "../voice";
import { AdvancedSettings, MapThumb, QuickSettings, type MapOption, type Template } from "./settings";
import { Button, Status, Steps, lobbyStatus, buttonClass as btnClass, cn } from "@/components/ds";
import { Icon } from "./ui";
import { MobileStickyCta } from "@/components/public/callout";
import { CenterColumn, StageBanner } from "./center";
import { Chat } from "./chat";
import { Countdown, LobbyClock } from "./countdown";
import { Gate, JoinGate } from "./join-gate";
import { EmptySlot, Panel, PlayerLine, TeamCard } from "./team-card";
import { BalanceStrip } from "./balance";
import { CupBoard, CupBracket, CupResult, CupTeams, MyMatchBanner } from "./cup";
import { playersNeeded, potBank } from "@/lib/lobby-settings";
import { phaseOf, useLobbyView, type Run } from "./use-lobby-view";
import { useT } from "@/lib/i18n/client";
import { useSetNavSection } from "@/components/shell/section";
import { tr } from "@/lib/i18n/core";

type Slot = ViewMember["slot"];

function LobbyProgress({ phase }: { phase: ReturnType<typeof phaseOf> }) {
  const t = useT();
  if (phase === "closed") return null;

  const labels = [tr("Комната"), tr("Готовность"), tr("Вето"), tr("Сервер"), tr("Игра")] as const;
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
        state: index < current ? "done" : index === current ? "current" : "todo",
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
}) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const { view, setView, load, offset, beginMutation, endMutation } = useLobbyView(code, initial);
  const [busy, start] = useTransition();
  const [tab, setTab] = useState<"chat" | "settings">(() => (initial.me?.isHost || initial.me?.isAdmin ? "settings" : "chat"));
  const [advanced, setAdvanced] = useState(false);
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
  const home = s.cup_of ? { href: `/lobby/${s.cup_of.code}`, label: t("К сетке") } : mix ? { href: "/twenty", label: t("В Микс") } : { href: "/lobbies", label: t("К списку лобби") };

  const patch = useCallback(
    (p: Partial<LobbySettings>) => {
      setView((v) => ({ ...v, lobby: { ...v.lobby, settings: { ...v.lobby.settings, ...p } } }));
      run(() => {
        const update = settingsQueue.current.then(() => A.updateSettings(code, p));
        settingsQueue.current = update.then(() => undefined, () => undefined);
        return update;
      });
    },
    [code, run, setView],
  );

  // звук: началась проверка готовности / сервер готов
  const prevCheck = useRef(lobby.ready_check_until);
  const prevServer = useRef(game?.server_state);
  useEffect(() => {
    if (lobby.ready_check_until && !prevCheck.current && me?.slot?.startsWith("team")) chime();
    if (game?.server_state === "ready" && prevServer.current !== "ready" && me?.inGame) chime();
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
    if ((game?.id === id && game.status === "finished") || view.history.some((h) => h.id === id)) {
      playedGame.current = null;
      router.push(`/lobbies/games/${id}?tab=stats`);
    } else if (game?.id === id && game.status === "cancelled") {
      playedGame.current = null;
    }
  }, [game, view.history, router]);

  if (view.access === "closed_lobby") {
    return (
      <Gate title={t("Лобби закрыто")} text={t("Это лобби уже закрыто. Создайте новое или найдите открытое в списке.")}>
        <Link href={home.href} className={btnClass("primary", "md")}>
          {home.label}
        </Link>
      </Gate>
    );
  }
  if (view.access === "password") return <JoinGate code={code} view={view} invite={invite} onJoined={load} />;

  const byId = new Map(members.map((m) => [m.id, m]));
  const team1 = members.filter((m) => m.slot === "team1");
  const team2 = members.filter((m) => m.slot === "team2");
  const waiting = members.filter((m) => m.slot === "wait");
  const specs = members.filter((m) => m.slot === "spec");
  // «Десятка»: до выбора капитанами все игроки стоят в ожидании — считаем и их
  // несколько команд (лобби на 20–40 игроков): составы и сетка вместо двух карточек команд
  const many = view.teams.length > 2;
  const needPlayers = playersNeeded(s);
  const playersNow = s.pot || many ? members.filter((m) => m.slot !== "spec").length : team1.length + team2.length + lobby.bots.team1.length + lobby.bots.team2.length;
  const draft = lobby.draft;
  const myTurnInDraft = !!draft && me?.id === draft.captains[draft.turn - 1];
  const inviteUrl = origin && lobby.invite_token ? `${origin}/lobby/${lobby.code}?t=${lobby.invite_token}` : null;
  const headMap = game?.maps.find((m) => m.status !== "finished")?.map ?? game?.maps[0]?.map ?? s.maps[0] ?? "de_mirage";
  const phase = phaseOf(view);
  const meMember = members.find((m) => m.id === me?.id);
  const needsReady =
    phase === "ready_check" &&
    !!meMember &&
    meMember.slot.startsWith("team") &&
    !meMember.ready;

  const join = (slot?: Slot) => run(() => A.joinLobby(code, { slot, invite: invite ?? undefined }));
  const clickEmpty = (slot: Slot) => {
    if (!me) return router.push(`/login?next=${encodeURIComponent(`/lobby/${code}`)}`);
    if (!isMember) return join(slot);
    run(() => A.moveSelf(code, slot));
  };

  const copyInvite = inviteUrl
    ? () =>
        navigator.clipboard
          .writeText(inviteUrl)
          .then(() => toast.success(lobby.visibility === "public" ? t("Ссылка скопирована") : t("Ссылка скопирована — по ней можно войти без пароля")))
    : null;
  const showProgress = phase !== "waiting" && phase !== "draft" && phase !== "closed";
  // большое лобби до матчей: доска выбора — команды по бокам, свободные игроки посередине
  const board = many && lobby.status === "waiting";
  // наблюдатели выключены (и никого там нет) — блока нет вовсе
  const spectatorsPanel = s.max_spectators > 0 || specs.length > 0 ? (
    <Panel title={t("Наблюдатели")} count={`${specs.length}/${s.max_spectators}`}>
                <div className={cn("grid gap-2", board && "sm:grid-cols-2 lg:grid-cols-4")}>
                  {specs.map((m) => (
                    <PlayerLine key={m.id} m={m} view={view} isHost={isHost} run={run} code={code} />
                  ))}
                  {specs.length < s.max_spectators && <EmptySlot onClick={() => clickEmpty("spec")} />}
                </div>
              </Panel>
  ) : null;

  return (
    <LobbyClock value={offset}>
      <div className={cn("mx-auto w-full px-4 pb-16 pt-6 sm:px-6 lg:px-8", many ? "max-w-[1840px]" : "max-w-wide")}>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <main className="min-w-0 space-y-5">
            {/* баннер карты: навигация, число игроков, выход */}
            <MapThumb map={headMap} image={view.mapImages[headMap]} className="rounded-surface border border-line-subtle">
              <div className="relative flex min-h-[148px] flex-col justify-between gap-6 p-3 sm:p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Link href={home.href} className="inline-flex h-10 items-center gap-2 rounded-control bg-bg/70 px-3 text-[14px] font-medium text-fg backdrop-blur-sm transition-colors hover:bg-bg/90">
                      {Icon.back("size-4")}
                      <span className="hidden sm:inline">{home.label}</span>
                    </Link>
                    {copyInvite && (
                      <button type="button" onClick={copyInvite} title={t("Скопировать ссылку-приглашение")} aria-label={t("Скопировать ссылку-приглашение")} className="grid size-10 place-items-center rounded-control bg-bg/70 text-fg backdrop-blur-sm transition-colors hover:bg-bg/90">
                        {Icon.link("size-[18px]")}
                      </button>
                    )}
                  </div>
                  <span className="num absolute left-1/2 top-0 hidden -translate-x-1/2 rounded-b-control bg-bg/80 px-4 py-2 text-[13px] font-medium text-fg-2 backdrop-blur-sm sm:block">
                    {t("Игроков")} <span className="text-fg">{playersNow}/{needPlayers}</span>
                  </span>
                  {/* закрытое лобби и игрок идущей игры: кнопки выхода нет (сервер выйти тоже не даст) */}
                  {lobby.status === "closed" || (me?.inGame && game && game.status !== "finished" && game.status !== "cancelled") ? null : isMember ? (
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
                    <Button size="sm" onClick={() => (me ? join() : clickEmpty("wait"))}>
                      {t("Войти в лобби")}
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* заголовок лежит на фото карты под тёмной подложкой — он всегда белый, иначе в светлой теме его не прочитать */}
                      <h1 className="num text-[24px] font-bold tracking-[-0.02em] text-white [text-shadow:0_1px_8px_rgb(0_0_0/0.6)] sm:text-[30px]">{t("Лобби #{code}", { code: lobby.code })}</h1>
                      <Status info={lobbyStatus[phase]} size="sm" />
                    </div>
                    <p className="mt-1 truncate text-meta font-medium text-white/85 [text-shadow:0_1px_6px_rgb(0_0_0/0.6)]">
                      {mapLabel(headMap)} · {lobby.visibility === "public" ? t("открытое") : lobby.visibility === "closed" ? t("по паролю") : t("приватное")}
                    </p>
                  </div>
                  <span className="num rounded-control bg-bg/70 px-3 py-1.5 text-meta text-fg-2 backdrop-blur-sm sm:hidden">
                    {playersNow}/{needPlayers}
                  </span>
                </div>
              </div>
            </MapThumb>

            {showProgress && (
              <div className="rounded-surface border border-line-subtle bg-shell px-4 py-3">
                <LobbyProgress phase={phase} />
              </div>
            )}

            {view.cup?.myRoom && <MyMatchBanner room={view.cup.myRoom} />}

            {/* на доске выбора ход капитана показан прямо над свободными игроками */}
            {/* закрытое лобби: о том, что оно закрыто, говорит метка в шапке — отдельной красной плашки нет */}
            {!(board && phase === "draft") && phase !== "closed" && <StageBanner view={view} isHost={isHost} busy={busy} run={run} code={code} />}

            {many && (
              <>
                {view.cup && <CupResult cup={view.cup} code={code} bank={s.pot ? potBank(s) : 0} isHost={isHost} busy={busy} run={run} closed={lobby.status === "closed"} />}
                {view.cup && <CupBracket cup={view.cup} isHost={isHost} busy={busy} run={run} code={code} />}
                {board ? (
                  <CupBoard
                    view={view}
                    isHost={isHost}
                    busy={busy}
                    run={run}
                    code={code}
                    below={<CenterColumn part="info" view={view} isHost={isHost} busy={busy} run={run} code={code} onInvite={board || !lobby.invite_token ? null : copyInvite} />}
                    onJoin={() => clickEmpty("wait")}
                    onInvite={lobby.invite_token ? copyInvite : null}
                    actions={<CenterColumn part="actions" view={view} isHost={isHost} busy={busy} run={run} code={code} onInvite={null} />}
                  />
                ) : (
                  <>
                    <div className="mx-auto w-full max-w-md">
                      <CenterColumn part="actions" view={view} isHost={isHost} busy={busy} run={run} code={code} onInvite={null} />
                    </div>
                    <CupTeams view={view} isHost={isHost} busy={busy} run={run} code={code} />
                  </>
                )}
                {/* нижний ряд: банк, сведения о матче и наблюдатели — карточками одной ширины, а не полосами на весь экран */}
                {board ? (
                  spectatorsPanel
                ) : (
                  <div className={cn("grid items-start gap-4 md:grid-cols-2", s.pot && "xl:grid-cols-3")}>
                    <CenterColumn part="info" view={view} isHost={isHost} busy={busy} run={run} code={code} onInvite={board || !lobby.invite_token ? null : copyInvite} />
                    {spectatorsPanel}
                  </div>
                )}
              </>
            )}

            {view.balance && !many && <BalanceStrip balance={view.balance} team1={lobby.team1_name} team2={lobby.team2_name} />}

            {/* составы по бокам, в центре — главное действие и сводка, как в комнате матча */}
            <div className={cn("grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(220px,260px)_minmax(0,1fr)]", many && "hidden")}>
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
                <CenterColumn view={view} isHost={isHost} busy={busy} run={run} code={code} onInvite={lobby.invite_token ? copyInvite : null} />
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

            {(game?.maps.length ?? 0) > 1 || (!game && s.map_choice === "host" && s.best_of > 1) ? (
              <section aria-label={t("Карты серии")}>
                <div className="mb-3 text-title text-fg">{t("Карты")}</div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {(game && game.maps.length ? game.maps.map((m) => m.map) : s.maps).map((m, i) => {
                    const gm = game?.maps[i];
                    return (
                      <MapThumb
                        key={`${m}-${i}`}
                        map={m}
                        image={view.mapImages[m]}
                        className={cn("h-20 rounded-surface border", gm?.status === "live" ? "border-live/60" : "border-line-subtle")}
                      >
                        <span className="absolute bottom-2 left-2.5 text-[12px] font-medium text-fg">{mapLabel(m)}</span>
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

            {!board && <div className={cn("grid gap-4", !many && spectatorsPanel && "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]")}>
              {!board && <Panel
                title={t("В ожидании")}
                count={waiting.length}
                right={
                  draft ? (
                    <span className="text-meta text-accent">
                      {t("выбирает {name}", { name: byId.get(draft.captains[draft.turn - 1])?.nickname ?? t("капитан") })}
                      {s.pick_seconds > 0 && (
                        <>
                          {" · "}
                          <Countdown deadline={draft.deadline} /> {t("с")}
                        </>
                      )}
                    </span>
                  ) : (
                    s.filter && <span className="text-meta text-fg-3">{t("Фильтр игроков включён")}</span>
                  )
                }
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  {waiting.map((m) => (
                    <PlayerLine key={m.id} m={m} view={view} isHost={isHost} run={run} code={code}>
                      {myTurnInDraft && (
                        <Button size="sm" disabled={busy} onClick={() => run(() => A.pickInDraft(code, m.id))}>
                          {t("Выбрать")}
                        </Button>
                      )}
                    </PlayerLine>
                  ))}
                  <EmptySlot onClick={() => clickEmpty("wait")} />
                </div>
              </Panel>}

              {!many && spectatorsPanel}
            </div>}

            {view.history.length > 0 && (
              <Panel title={t("Сыгранные матчи")} count={view.history.length}>
                <div className="divide-y divide-line-subtle">
                  {view.history.map((h) => (
                    <Link key={h.id} href={`/lobbies/games/${h.id}`} className="flex min-h-14 items-center gap-3 py-2.5 text-[14px] hover:text-accent">
                      <span className={cn("min-w-0 flex-1 truncate text-right", h.winner === 1 && "font-semibold")}>{h.team1}</span>
                      <span className="num shrink-0 rounded-control bg-ink/[0.05] px-2 py-0.5 font-semibold">
                        {h.team1_score}:{h.team2_score}
                      </span>
                      <span className={cn("min-w-0 flex-1 truncate", h.winner === 2 && "font-semibold")}>{h.team2}</span>
                      <span className="hidden shrink-0 text-meta text-fg-3 sm:inline">{h.maps.map(mapLabel).join(", ")}</span>
                    </Link>
                  ))}
                </div>
              </Panel>
            )}
          </main>

          <aside className="min-w-0 xl:sticky xl:top-[calc(var(--shell-h)+24px)] xl:self-start">
            {/* настройки лобби — только хосту и админу: остальным игрокам справа виден один чат */}
            {isHost && <div className="mb-3 grid grid-cols-2 gap-1 rounded-control border border-line-subtle bg-shell p-1">
              {(["chat", "settings"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTab(k)}
                  className={cn(
                    "h-9 rounded-[6px] text-[14px] font-medium transition-colors",
                    tab === k ? "bg-elevated text-fg" : "text-fg-3 hover:text-fg",
                  )}
                >
                  {k === "chat" ? t("Чат") : t("Настройки")}
                </button>
              ))}
            </div>}

            {tab === "chat" || !isHost ? (
              <Chat view={view} code={code} onSent={load} canWrite={isMember || !!me?.isAdmin} />
            ) : (
              <div className="space-y-3">
                {!editable && (
                  <div className="rounded-control border border-line-subtle bg-shell px-4 py-3 text-meta text-fg-3">
                    {lobby.status !== "waiting" ? t("Идёт игра — настройки меняются между матчами.") : t("Менять настройки может только хост лобби.")}
                  </div>
                )}
                <QuickSettings s={s} editable={editable} patch={patch} maps={maps} images={view.mapImages} onAdvanced={() => setAdvanced(true)} />
                {editable && <VisibilityRow view={view} run={run} code={code} />}
                <Button block onClick={() => setAdvanced(true)}>
                  {Icon.gear("size-5")} {t("Расширенные настройки")}
                </Button>
                {isHost && lobby.status !== "closed" && (
                  <Button variant="danger" size="sm" block onClick={() => run(() => A.closeLobbyAction(code))}>
                    {t("Закрыть лобби")}
                  </Button>
                )}
              </div>
            )}
            {voice && <VoiceCard address={voice} className="mt-5" linked={me ? !!view.members.find((m) => m.id === me.id)?.voice : undefined} />}
          </aside>
        </div>
      </div>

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
              {t("Проверка готовности")} · <Countdown deadline={lobby.ready_check_until} /> {t("с")}
            </>
          }
        >
          <Button block size="lg" loading={busy} onClick={() => run(() => A.toggleReady(code))}>
            {t("Я готов")}
          </Button>
        </MobileStickyCta>
      )}
    </LobbyClock>
  );
}

// ───────────────────────── тип лобби (в панели настроек)

function VisibilityRow({ view, run, code }: { view: LobbyView; run: Run; code: string }) {
  const t = useT();
  const [vis, setVis] = useState(view.lobby.visibility);
  const [pw, setPw] = useState("");
  const changed = vis !== view.lobby.visibility || pw.length > 0;
  return (
    <div className="space-y-2 rounded-control bg-ink/[0.03] px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="text-fg-3">{Icon.lock()}</span>
        <span className="flex-1 text-[14px]">{t("Тип лобби")}</span>
        <select value={vis} onChange={(e) => setVis(e.target.value as typeof vis)} className="h-9 rounded-[8px] border border-line bg-surface-3 px-3 text-[13px] text-fg">
          <option value="public">{t("Открытое")}</option>
          <option value="closed">{t("Закрытое")}</option>
          <option value="private">{t("Приватное")}</option>
        </select>
      </div>
      {vis !== "public" && (
        <input value={pw} onChange={(e) => setPw(e.target.value)} placeholder={view.lobby.has_password ? t("Новый пароль (не обязательно)") : t("Пароль")} maxLength={32} className="h-9 w-full rounded-[8px] border border-line bg-surface-3 px-3 text-[13px] text-fg outline-none" />
      )}
      {changed && (
        <button type="button" onClick={() => (setPw(""), run(() => A.setVisibility(code, vis, pw), t("Тип лобби изменён")))} className={btnClass("primary", "sm", "w-full")}>
          {t("Сохранить")}
        </button>
      )}
    </div>
  );
}
