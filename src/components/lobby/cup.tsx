"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import * as A from "@/app/actions/lobby";
import { Confirm } from "@/components/lobby/confirm";
import type { LobbyView, ViewCup, ViewMember } from "@/lib/lobby-view";
import type { TeamSlot } from "@/lib/lobby";
import { playersNeeded } from "@/lib/lobby-settings";
import { mapLabel } from "@/lib/maps";
import {
  Avatar,
  Button,
  Dialog,
  buttonClass as btnClass,
  cn,
} from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import { Icon } from "./ui";
import { EmptySlot, PlayerLine } from "./team-card";
import { Countdown } from "./countdown";
import type { Run } from "./use-lobby-view";

/*
 * Лобби на 20–40 игроков: команды (до восьми), назначение капитанов, сетка или круг матчей.
 * Каждый матч играется в своей комнате — отсюда в неё ведёт кнопка «Мой матч».
 */

/** Кнопка «Начать выбор игроков»: капитанов назначает организатор (самых высоких по ELO можно отметить одной кнопкой) */
export function CaptainsButton({
  view,
  busy,
  run,
  code,
  label,
  variant = "primary",
}: {
  view: LobbyView;
  busy: boolean;
  run: Run;
  code: string;
  label: string;
  variant?: "primary" | "secondary" | "card";
}) {
  const t = useT();
  const teams = view.teams.length;
  const need = playersNeeded(view.lobby.settings);
  const players = view.members
    .filter((m) => m.slot !== "spec")
    .sort((a, b) => (b.faceit_elo ?? 0) - (a.faceit_elo ?? 0));
  const top = players.slice(0, teams).map((m) => m.id);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [free, setFree] = useState(false);

  // капитанов назначает организатор сам: окно открывается пустым, ELO — только кнопка-подсказка
  const show = () => {
    setPicked([]);
    setFree(view.lobby.settings.captain_mode === "free");
    setOpen(true);
  };
  const toggle = (id: string) =>
    setPicked((cur) =>
      cur.includes(id)
        ? cur.filter((x) => x !== id)
        : cur.length < teams
          ? [...cur, id]
          : cur,
    );
  const byElo =
    picked.length === teams && top.every((id) => picked.includes(id));

  return (
    <>
      {variant === "card" ? (
        <button
          type="button"
          disabled={busy}
          onClick={show}
          className="w-full rounded-control border border-dashed border-line px-2 py-4 text-center text-meta font-medium text-accent transition-colors hover:border-accent/50 hover:bg-accent-dim/40"
        >
          {label}
        </button>
      ) : (
        <Button
          size={variant === "primary" ? "lg" : "md"}
          variant={variant}
          block
          disabled={busy}
          onClick={show}
        >
          {label}
        </Button>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("Капитаны")}
        description={t(
          "Отметьте капитанов: {n}. Каждый получает свою команду.",
          { n: teams },
        )}
        size="lg"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setPicked(top)}
              disabled={byElo}
              className="mr-auto"
            >
              {t("Самые высокие по ELO")}
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t("Отмена")}
            </Button>
            <Button
              disabled={
                busy ||
                picked.length !== teams ||
                (!free && players.length !== need)
              }
              onClick={() => {
                setOpen(false);
                run(() => A.beginDraft(code, picked, free));
              }}
            >
              {free ? t("Открыть команды") : t("Начать выбор игроков")}
            </Button>
          </>
        }
      >
        <div
          role="radiogroup"
          aria-label={t("Как собрать команды")}
          className="mb-4 grid gap-2 sm:grid-cols-2"
        >
          {[
            {
              on: false,
              title: t("Выбирают капитаны"),
              text: t(
                "По очереди, змейкой. Первым — капитан с меньшим ELO. Нужны все игроки.",
              ),
            },
            {
              on: true,
              title: t("Игроки выбирают сами"),
              text: t(
                "Каждый заходит к своему капитану. Можно открыть, не дожидаясь всех.",
              ),
            },
          ].map((x) => (
            <button
              key={x.title}
              type="button"
              role="radio"
              aria-checked={free === x.on}
              onClick={() => setFree(x.on)}
              className={cn(
                "rounded-control border-2 px-4 py-3 text-left transition-colors",
                free === x.on
                  ? "border-accent bg-accent-dim"
                  : "border-line bg-surface hover:border-line-strong",
              )}
            >
              <span className="block text-[16px] font-bold text-fg">
                {x.title}
              </span>
              <span className="mt-1 block text-[14px] leading-snug text-fg-2">
                {x.text}
              </span>
            </button>
          ))}
        </div>
        {!free && players.length !== need && (
          <p className="mb-3 rounded-control border border-warn/40 bg-warn/10 px-3 py-2 text-meta text-fg-2">
            {players.length < need
              ? t("Нужно {need} игроков — сейчас {n}", {
                  need,
                  n: players.length,
                })
              : t(
                  "В игре {need} мест, а игроков {n} — лишних переведите в наблюдатели",
                  { need, n: players.length },
                )}
          </p>
        )}
        <div className="mb-2 text-meta text-fg-3">
          {t("Выбрано {n} из {need}", { n: picked.length, need: teams })}
        </div>
        <div className="grid max-h-[360px] gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
          {players.map((m) => {
            const on = picked.includes(m.id);
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(m.id)}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-control border px-3 py-2 text-left transition-[border-color,background-color]",
                  on
                    ? "border-accent/50 bg-accent-dim"
                    : "border-line-subtle bg-surface hover:border-line-strong",
                )}
              >
                <span className="min-w-0 truncate text-[14px] font-medium text-fg">
                  {on && <span className="mr-1.5 text-accent">★</span>}
                  {m.nickname}
                </span>
                <span className="num shrink-0 text-meta text-fg-3">
                  {m.faceit_elo ? `${m.faceit_elo} ELO` : t("без FACEIT")}
                </span>
              </button>
            );
          })}
        </div>
      </Dialog>
    </>
  );
}

/** Цвет номера команды — чтобы команды различались с одного взгляда (после восьмой повторяются) */
const TEAM_TONE = [
  "bg-warn/15 text-warn",
  "bg-steel/15 text-steel",
  "bg-ok/15 text-ok",
  "bg-danger/15 text-danger",
];

/** Карточка одной команды большого лобби. slots — показывать свободные места (на доске выбора игроков) */
function TeamBox({
  view,
  index,
  isHost,
  busy,
  run,
  code,
  slots,
  onSeat,
}: {
  view: LobbyView;
  index: number;
  isHost: boolean;
  busy: boolean;
  run: Run;
  code: string;
  slots?: boolean;
  onSeat?: ((slot: TeamSlot) => void) | null;
}) {
  const t = useT();
  const team = view.teams[index];
  const size = view.lobby.settings.team_size;
  const draft = view.lobby.draft;
  // организатор назначает капитанов и из пустой карточки команды — то же окно, что по главной кнопке
  const canAssign = isHost && view.lobby.status === "waiting" && !draft;
  const captain = view.captains[index];
  const members = view.members
    .filter((m) => m.slot === team.slot)
    .sort((x, y) => Number(y.id === captain) - Number(x.id === captain));
  const rated = members.filter((m) => m.faceit_elo);
  const avg = rated.length
    ? Math.round(
        rated.reduce((sum, m) => sum + (m.faceit_elo ?? 0), 0) / rated.length,
      )
    : null;
  // средний рейтинг команды в «Миксе» — по тем, кто там играл: видно, равны ли составы
  const mixed = members.filter((m) => m.mix);
  const mixAvg = mixed.length
    ? (
        mixed.reduce((sum, m) => sum + (m.mix?.rating ?? 0), 0) / mixed.length
      ).toFixed(2)
    : null;
  const champion = view.cup?.state === "done" && view.cup.champion === index;
  const picking = !!draft && draft.turn - 1 === index;
  // на доске выбора у команды всегда видны все места: первое — капитан, остальные ждут выбора
  const free = slots ? Math.max(0, size - Math.max(members.length, 1)) : 0;
  return (
    // без overflow-hidden: меню игрока (три точки) выходит за край карточки
    <section
      className={cn(
        "rounded-surface border bg-surface transition-[border-color,box-shadow]",
        picking
          ? "border-accent/70 shadow-[0_0_0_1px_var(--color-accent)]"
          : champion
            ? "border-accent/60"
            : "border-line-subtle",
      )}
    >
      <header className="flex items-center gap-2.5 border-b border-line-subtle px-3 py-2.5">
        <span
          className={cn(
            "num grid size-7 shrink-0 place-items-center rounded-control text-[13px] font-semibold",
            picking
              ? "bg-accent text-accent-ink"
              : TEAM_TONE[index % TEAM_TONE.length],
          )}
        >
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-fg">
            {team.name}
          </div>
          <div className="num text-micro text-fg-3">
            {members.length}/{size}
            {avg ? ` · ${t("средний ELO {n}", { n: avg })}` : ""}
            {mixAvg && (
              <span
                title={t(
                  "Средний рейтинг состава в Миксе — по {n} игрокам, которые там играли",
                  { n: mixed.length },
                )}
              >
                {" "}
                · {t("Микс {n}", { n: mixAvg })}
              </span>
            )}
          </div>
        </div>
        {picking && (
          <span className="shrink-0 rounded-chip bg-accent-dim px-2 py-0.5 text-micro font-semibold text-accent">
            {t("выбирает")}
          </span>
        )}
        {champion && (
          <span className="text-accent" title={t("Победитель")}>
            {Icon.crown("size-5")}
          </span>
        )}
      </header>
      <div className="space-y-1.5 p-2">
        {members.map((m: ViewMember) => (
          <PlayerLine
            key={m.id}
            m={m}
            view={view}
            isHost={isHost}
            run={run}
            code={code}
            captain={captain === m.id}
          />
        ))}
        {members.length === 0 &&
          (canAssign ? (
            <CaptainsButton
              view={view}
              busy={busy}
              run={run}
              code={code}
              label={t("Назначить капитана")}
              variant="card"
            />
          ) : (
            <div className="px-2 py-4 text-center text-meta text-fg-4">
              {t("Капитан ещё не назначен")}
            </div>
          ))}
        {Array.from({ length: free }, (_, i) =>
          onSeat && view.me?.slot !== team.slot ? (
            <button
              key={i}
              type="button"
              disabled={busy}
              onClick={() => onSeat(team.slot)}
              className="h-11 w-full rounded-control border border-dashed border-accent/60 text-[14px] font-semibold text-accent hover:bg-accent-dim"
            >
              {t("Зайти сюда")}
            </button>
          ) : (
            <div
              key={i}
              className="h-11 rounded-control border border-dashed border-line"
              aria-hidden
            />
          ),
        )}
      </div>
    </section>
  );
}

/** Команды большого лобби сеткой — когда идут матчи и выбирать уже некого */
export function CupTeams({
  view,
  isHost,
  busy,
  run,
  code,
}: {
  view: LobbyView;
  isHost: boolean;
  busy: boolean;
  run: Run;
  code: string;
}) {
  return (
    <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {view.teams.map((team, i) => (
        <TeamBox
          key={team.slot}
          view={view}
          index={i}
          isHost={isHost}
          busy={busy}
          run={run}
          code={code}
        />
      ))}
    </div>
  );
}

/**
 * Доска выбора игроков: команды столбцами слева и справа, посередине — главное действие (или чей сейчас ход)
 * и свободные игроки. Капитан выбирает, не прокручивая страницу до блока «В ожидании».
 */
export function CupBoard({
  view,
  isHost,
  busy,
  run,
  code,
  actions,
  below,
  onJoin,
  onSeat,
  onInvite,
}: {
  onSeat?: ((slot: TeamSlot) => void) | null;
  view: LobbyView;
  isHost: boolean;
  busy: boolean;
  run: Run;
  code: string;
  actions: ReactNode;
  below?: ReactNode;
  onJoin: () => void;
  onInvite: (() => void) | null;
}) {
  const t = useT();
  const { lobby, me } = view;
  const draft = lobby.draft;
  const half = Math.ceil(view.teams.length / 2);
  const pool = view.members
    .filter((m) => m.slot === "wait")
    .sort((x, y) => (y.faceit_elo ?? 0) - (x.faceit_elo ?? 0));
  const picker = draft
    ? view.members.find((m) => m.id === draft.captains[draft.turn - 1])
    : null;
  const myTurn = !!draft && !!me && me.id === draft.captains[draft.turn - 1];
  const need = playersNeeded(lobby.settings);
  const gathered = view.members.filter((m) => m.slot !== "spec").length;
  const column = (from: number, to: number) => (
    <div className="min-w-0 space-y-3">
      {view.teams.slice(from, to).map((team, i) => (
        <TeamBox
          key={team.slot}
          view={view}
          index={from + i}
          isHost={isHost}
          busy={busy}
          run={run}
          code={code}
          slots
          onSeat={onSeat}
        />
      ))}
    </div>
  );
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)_minmax(0,1fr)]">
      {column(0, half)}
      {/* середина: свободные игроки, под ними — сведения о матче (место под списком иначе пустует) */}
      <div className="order-first min-w-0 space-y-4 lg:order-none">
        <section
          aria-label={t("Свободные игроки")}
          className={cn(
            "@container min-w-0 rounded-surface border bg-surface",
            myTurn ? "border-accent/70" : "border-line-subtle",
          )}
        >
          <div className="border-b border-line-subtle p-4">
            {draft && !draft.free ? (
              <div className="flex items-end justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-micro font-semibold uppercase tracking-[0.14em] text-accent">
                    {myTurn ? t("Ваш ход") : t("Выбор игроков змейкой")}
                  </div>
                  <h2 className="mt-1.5 truncate text-heading text-fg">
                    {myTurn
                      ? t("Выберите следующего игрока")
                      : t("Выбирает {name}", {
                          name: picker?.nickname ?? t("капитан"),
                        })}
                  </h2>
                  <div className="mt-1 truncate text-meta text-fg-3">
                    {view.teams[draft.turn - 1]?.name}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-micro text-fg-3">{t("На выбор")}</div>
                  {lobby.settings.pick_seconds ? (
                    <div className="num mt-1 text-[32px] font-semibold leading-none">
                      <Countdown deadline={draft.deadline} /> {t("с")}
                    </div>
                  ) : (
                    <div className="mt-1 text-[16px] font-semibold leading-none">
                      {t("без ограничения")}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <>
                {actions}
                <div className="mt-4 flex items-center gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/[0.08]">
                    <div
                      className={cn(
                        "h-full rounded-full transition-[width]",
                        gathered >= need ? "bg-ok" : "bg-accent",
                      )}
                      style={{
                        width: `${Math.min(100, (gathered / need) * 100)}%`,
                      }}
                    />
                  </div>
                  <span className="num shrink-0 text-meta text-fg-2">
                    {t("Игроков")} {gathered}/{need}
                  </span>
                  {onInvite && (
                    <button
                      type="button"
                      onClick={onInvite}
                      className="inline-flex shrink-0 items-center gap-1.5 text-meta font-medium text-accent transition-colors hover:text-fg"
                    >
                      {Icon.users("size-4")} {t("Пригласить")}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          <div className="flex items-center gap-3 px-4 pt-4">
            <h2 className="text-title text-fg">{t("Свободные игроки")}</h2>
            <span className="num rounded-chip bg-ink/[0.06] px-2 py-0.5 text-micro text-fg-2">
              {pool.length}
            </span>
            {lobby.settings.filter && (
              <span className="ml-auto text-meta text-fg-3">
                {t("Фильтр игроков включён")}
              </span>
            )}
          </div>
          <div className="grid gap-1.5 p-4 pt-3 @[560px]:grid-cols-2">
            {pool.map((m) => (
              <PlayerLine
                key={m.id}
                m={m}
                view={view}
                isHost={isHost}
                run={run}
                code={code}
                slim
              >
                {myTurn && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => run(() => A.pickInDraft(code, m.id))}
                  >
                    {t("Выбрать")}
                  </Button>
                )}
              </PlayerLine>
            ))}
            {pool.length === 0 && (
              <p className="py-3 text-center text-meta text-fg-3 @[560px]:col-span-2">
                {draft
                  ? t("Все игроки разобраны по командам")
                  : t("Свободных игроков нет")}
              </p>
            )}
            {!draft && <EmptySlot onClick={onJoin} />}
          </div>
        </section>
        {below}
      </div>
      {column(half, view.teams.length)}
    </div>
  );
}

/**
 * Итог сыгранной сетки: победитель и его состав, счёт финала по картам, банк. Стоит над сеткой, пока лобби не закрыто
 * или организатор не начал новый сбор, — чтобы результат видели все, кто остался в лобби.
 */
export function CupResult({
  cup,
  code,
  bank,
  isHost,
  busy,
  run,
  closed,
}: {
  cup: ViewCup;
  code: string;
  bank: number;
  isHost: boolean;
  busy: boolean;
  run: Run;
  closed?: boolean;
}) {
  const t = useT();
  if (cup.state !== "done" || cup.champion === null) return null;
  const all = cup.rounds.flatMap((r) => r.matches);
  const final =
    all.find((m) => m.final) ??
    cup.rounds[cup.rounds.length - 1]?.matches.find(
      (m) => m.state === "done" && m.winner === cup.champion,
    ) ??
    null;
  const loser = final ? (final.a === cup.champion ? final.b : final.a) : null;
  const flip = final ? final.b === cup.champion : false;
  const score = final?.score
    ? flip
      ? [final.score[1], final.score[0]]
      : final.score
    : null;
  return (
    <section
      aria-label={t("Итог")}
      className="overflow-hidden rounded-surface border border-accent/50 bg-surface bg-[linear-gradient(120deg,color-mix(in_srgb,var(--color-accent)_16%,transparent),transparent_55%)]"
    >
      <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <div className="flex min-w-0 items-center gap-4 sm:gap-5">
          <span className="grid size-14 shrink-0 place-items-center rounded-full bg-accent text-accent-ink sm:size-16">
            {Icon.crown("size-8")}
          </span>
          <div className="min-w-0">
            <div className="text-micro font-bold uppercase tracking-[0.18em] text-accent">
              {t("Победитель")}
            </div>
            <h2 className="truncate text-[30px] font-extrabold leading-tight text-fg sm:text-[38px]">
              {cup.names[cup.champion]}
            </h2>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          {final && loser !== null && score && (
            <div>
              <div className="text-micro font-semibold uppercase tracking-[0.12em] text-fg-3">
                {t("Финал")}
              </div>
              <div className="flex items-baseline gap-3">
                <span className="num text-[34px] font-extrabold leading-none text-fg">
                  <span className="text-accent">{score[0]}</span>
                  <span className="mx-1.5 text-fg-4">:</span>
                  <span className="text-fg-3">{score[1]}</span>
                </span>
                <span className="max-w-[220px] truncate text-[15px] text-fg-2">
                  {cup.names[loser]}
                </span>
              </div>
              {final.maps.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {final.maps.map((x, i) => (
                    <span
                      key={i}
                      className="num whitespace-nowrap rounded-[6px] bg-ink/[0.06] px-2 py-0.5 text-[12px] text-fg-2"
                    >
                      {mapLabel(x.map)} {flip ? x.b : x.a}:{flip ? x.a : x.b}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          {bank > 0 && (
            <div className="rounded-control border border-line-subtle bg-shell/70 px-4 py-3">
              <div className="text-micro font-semibold uppercase tracking-[0.12em] text-fg-3">
                {t("Банк")}
              </div>
              <div className="num text-[24px] font-extrabold leading-tight text-fg">
                {bank.toLocaleString("ru-RU")} ₸
              </div>
              <div className="text-[12px] text-fg-3">
                {t("делит организатор")}
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-line-subtle bg-shell/40 px-5 py-3 sm:px-7">
        {cup.winners.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {cup.winners.map((p) => (
              <li key={p.steam_id}>
                <Link
                  href={`/players/${p.steam_id}`}
                  className="flex items-center gap-2 rounded-full border border-line-subtle bg-surface py-1 pl-1 pr-3 text-[14px] font-medium text-fg transition-colors hover:border-accent/50 hover:text-accent"
                >
                  <Avatar src={p.avatar_url} name={p.nickname} size="sm" />
                  {p.nickname}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/twenty?lobby=${code}`}
            className={btnClass("secondary", "sm")}
          >
            {t("Рейтинг игроков вечера")}
          </Link>
          {isHost && !closed && (
            <Confirm
              title={t("Закрыть лобби?")}
              text={t(
                "Лобби закроется для всех игроков, идущая игра будет остановлена.",
              )}
              label={t("Да, закрыть")}
              onConfirm={() => run(() => A.closeLobbyAction(code))}
            >
              {(open) => (
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={busy}
                  onClick={open}
                >
                  {t("Закрыть лобби")}
                </Button>
              )}
            </Confirm>
          )}
        </div>
      </div>
      {isHost && !closed && (
        <p className="border-t border-line-subtle px-5 py-2.5 text-meta text-fg-3 sm:px-7">
          {t(
            "Новый сбор начнётся, как только вы снова запустите выбор капитанов.",
          )}
        </p>
      )}
    </section>
  );
}

const stateLabel = {
  pending: "ждёт соперников",
  playing: "идёт",
  done: "сыгран",
  cancelled: "отменён",
} as const;

/** Сетка или круг матчей: по кругам слева направо, матч следующего круга стоит между своими парами; свой матч подсвечен */
export function CupBracket({
  cup,
  isHost,
  busy,
  run,
  code,
}: {
  cup: ViewCup;
  isHost: boolean;
  busy: boolean;
  run: Run;
  code: string;
}) {
  const t = useT();
  const name = (i: number | null) =>
    i === null ? t("победитель предыдущего матча") : cup.names[i];
  const tree = cup.format !== "round";
  return (
    <section
      aria-label={t("Матчи")}
      className="rounded-surface border border-line-subtle bg-surface p-4 sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-title text-fg">
          {cup.format === "round" ? t("Круговая") : t("Сетка")}
        </h2>
        <Link
          href={`/twenty?lobby=${code}`}
          className={btnClass("quiet", "sm")}
        >
          {t("Рейтинг игроков")}
        </Link>
      </div>
      <div className="overflow-x-auto">
        <div
          className="grid gap-x-8 gap-y-4"
          style={{
            gridTemplateColumns: `repeat(${cup.rounds.length}, minmax(260px, 1fr))`,
          }}
        >
          {cup.rounds.map((r, ri) => (
            <div key={r.round} className="flex min-w-0 flex-col">
              <div className="mb-3 flex items-center gap-2 text-micro font-semibold uppercase tracking-[0.14em] text-fg-3">
                <span className="h-px flex-1 bg-line-subtle" />
                {t(r.title)}
                <span className="h-px flex-1 bg-line-subtle" />
              </div>
              <div
                className={cn(
                  "flex flex-1 flex-col gap-3",
                  tree && "justify-around",
                )}
              >
                {r.matches.map((m) => (
                  <div
                    key={m.id}
                    className={cn(
                      "relative overflow-visible rounded-control border bg-shell/60",
                      m.mine
                        ? "border-accent/60"
                        : m.state === "playing"
                          ? "border-live/50"
                          : "border-line-subtle",
                      // соединительная линия к предыдущему кругу
                      tree &&
                        ri > 0 &&
                        "before:absolute before:-left-8 before:top-1/2 before:h-px before:w-8 before:bg-line",
                    )}
                  >
                    {(
                      [
                        ["a", m.a, 0],
                        ["b", m.b, 1],
                      ] as const
                    ).map(([key, team, side]) => {
                      const won = m.winner !== null && m.winner === team;
                      const lost = m.state === "done" && !won;
                      return (
                        <div
                          key={key}
                          className={cn(
                            "flex h-11 items-center gap-3 px-3",
                            side === 0
                              ? "rounded-t-control border-b border-line-subtle"
                              : "",
                            won && "bg-accent-dim/50",
                          )}
                        >
                          <span
                            className={cn(
                              "h-5 w-1 shrink-0 rounded-full",
                              won ? "bg-accent" : "bg-transparent",
                            )}
                            aria-hidden
                          />
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate text-[15px]",
                              team === null
                                ? "text-fg-4"
                                : won
                                  ? "font-semibold text-fg"
                                  : lost
                                    ? "text-fg-3"
                                    : "text-fg",
                            )}
                          >
                            {name(team)}
                          </span>
                          <span
                            className={cn(
                              "num grid h-7 min-w-7 shrink-0 place-items-center rounded-[6px] px-1.5 text-[15px] font-bold",
                              won
                                ? "bg-accent text-accent-ink"
                                : "bg-ink/[0.06] text-fg-2",
                            )}
                          >
                            {m.score ? m.score[side] : "–"}
                          </span>
                        </div>
                      );
                    })}
                    {/* счёт по картам: сыгранные и идущая (её счёт по раундам обновляется по ходу) */}
                    <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 rounded-b-control border-t border-line-subtle px-3 py-1.5">
                      <div className="flex flex-wrap gap-1.5">
                        {m.maps.map((x, i) => (
                          <span
                            key={i}
                            className={cn(
                              "num whitespace-nowrap rounded-[6px] px-1.5 py-0.5 text-[12px]",
                              x.live
                                ? "bg-live/15 font-semibold text-live"
                                : "bg-ink/[0.05] text-fg-3",
                            )}
                          >
                            {x.live && (
                              <span className="mr-1 inline-block size-1.5 rounded-full bg-live align-middle animate-pulse" />
                            )}
                            {mapLabel(x.map)} {x.a}:{x.b}
                          </span>
                        ))}
                        {m.state !== "done" && (
                          <span
                            className={cn(
                              "text-[12px]",
                              m.state === "playing"
                                ? "font-semibold text-live"
                                : m.state === "cancelled"
                                  ? "text-danger"
                                  : "text-fg-3",
                            )}
                          >
                            {t(stateLabel[m.state])}
                          </span>
                        )}
                      </div>
                      {m.code ? (
                        <Link
                          href={`/lobby/${m.code}`}
                          className={btnClass(
                            m.mine ? "primary" : "quiet",
                            "sm",
                          )}
                        >
                          {m.mine
                            ? t("Мой матч")
                            : m.state === "playing"
                              ? t("Смотреть")
                              : t("Открыть")}
                        </Link>
                      ) : m.game ? (
                        <Link
                          href={`/lobbies/games/${m.game}?tab=stats`}
                          className={btnClass("quiet", "sm")}
                        >
                          {t("Статистика")}
                        </Link>
                      ) : (
                        isHost &&
                        m.state === "cancelled" &&
                        !m.skipped &&
                        cup.state === "playing" &&
                        !cup.rounds.some((r) =>
                          r.matches.some((x) => x.final),
                        ) && (
                          <span className="flex items-center gap-1.5">
                            {cup.format === "round" && (
                              <Button
                                size="sm"
                                variant="quiet"
                                disabled={busy}
                                onClick={() =>
                                  run(() => A.skipCupMatchAction(code, m.id))
                                }
                              >
                                {t("Не играть")}
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() =>
                                run(() => A.restartCupMatchAction(code, m.id))
                              }
                            >
                              {t("Запустить заново")}
                            </Button>
                          </span>
                        )
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
      {cup.table && (
        <table className="mt-5 w-full text-[14px]">
          <thead>
            <tr className="text-left text-micro uppercase tracking-[0.1em] text-fg-3">
              <th className="w-8 py-1.5 font-semibold">#</th>
              <th className="py-1.5 font-semibold">{t("Команда")}</th>
              <th className="py-1.5 text-right font-semibold">{t("Матчи")}</th>
              <th className="py-1.5 text-right font-semibold">{t("Очки")}</th>
              <th className="py-1.5 text-right font-semibold">{t("Раунды")}</th>
              <th className="py-1.5 text-right font-semibold">
                {t("Разница")}
              </th>
            </tr>
          </thead>
          <tbody>
            {cup.table.map((row, i) => (
              <tr key={row.team} className="border-t border-line-subtle">
                <td
                  className={cn(
                    "num py-2 font-semibold",
                    i < 3 ? "text-accent" : "text-fg-3",
                  )}
                >
                  {i + 1}
                </td>
                <td className="py-2 font-medium text-fg">
                  {cup.names[row.team]}
                </td>
                <td className="num py-2 text-right text-fg-2">{row.played}</td>
                <td className="num py-2 text-right font-semibold text-fg">
                  {row.points}
                </td>
                <td className="num py-2 text-right text-fg-2">
                  {row.rounds}:{row.roundsLost}
                </td>
                <td className="num py-2 text-right text-fg-2">
                  {row.rounds - row.roundsLost > 0 ? "+" : ""}
                  {row.rounds - row.roundsLost}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Комната матча большого лобби: откуда она и как вернуться к сетке */
export function CupRoomBanner({ parent }: { parent: string }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-surface border border-accent/30 bg-accent-dim/40 px-4 py-3">
      <span className="text-[14px] text-fg">
        {t(
          "Это комната матча лобби #{code}. После игры она закроется, итог попадёт в сетку.",
          { code: parent },
        )}
      </span>
      <Link href={`/lobby/${parent}`} className={btnClass("secondary", "sm")}>
        {t("К сетке")}
      </Link>
    </div>
  );
}

/** В большом лобби идут матчи, и у зрителя сейчас свой матч */
export function MyMatchBanner({ room }: { room: string }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-surface border border-live/40 bg-live/10 px-4 py-3">
      <span className="text-[15px] font-semibold text-fg">
        {t("Ваш матч начался — бан-пик и адрес сервера в комнате матча.")}
      </span>
      <Link href={`/lobby/${room}`} className={btnClass("primary", "md")}>
        {t("Мой матч")}
      </Link>
    </div>
  );
}
