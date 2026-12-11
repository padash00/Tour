"use client";

import Link from "next/link";
import { Headphones, Plus, ShieldCheck } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import * as A from "@/app/actions/lobby";
import { Button, Dialog, Status, cn, lobbyStatus } from "@/components/ds";
import { Countdown } from "@/components/lobby/countdown";
import { CaptainsButton } from "@/components/lobby/cup";
import { PaidChip, TierBadge, money } from "@/components/lobby/pot";
import { PlayerMenu } from "@/components/lobby/team-card";
import { MixTierChip } from "@/components/twenty/bits";
import { Icon } from "@/components/lobby/ui";
import { phaseOf, type Run } from "@/components/lobby/use-lobby-view";
import { useT } from "@/lib/i18n/client";
import { tr } from "@/lib/i18n/core";
import type { TeamSlot } from "@/lib/lobby";
import { BOT_DIFFICULTY, playersNeeded, potBank } from "@/lib/lobby-settings";
import type { LiveStat, LobbyView, ViewMember } from "@/lib/lobby-view";
import { ROLES } from "@/lib/twenty-core";

/*
 * Комната лобби в новой версии: тёмная шапка со счётом мест и этапами, игроки карточками, команды цветными панелями.
 * Действия и данные — те же, что у прежней комнаты (lobby-room): здесь только другое расположение.
 */

type Ctx = { view: LobbyView; isHost: boolean; busy: boolean; run: Run; code: string };

/** Цвет команды: по нему её узнают в списке, в шапке состава и в дорожке */
const TEAM_COLORS = ["#ff6a13", "#2b6fe0", "#12905a", "#8251ea", "#d92b4b", "#0e93a8", "#b8860b", "#d1459b"];
const teamColor = (i: number) => ({ "--team": TEAM_COLORS[i % TEAM_COLORS.length] }) as CSSProperties;

const average = (list: ViewMember[]) => {
  const elo = list.filter((m) => m.faceit_elo);
  const mix = list.filter((m) => m.mix);
  return {
    elo: elo.length ? Math.round(elo.reduce((s, m) => s + (m.faceit_elo ?? 0), 0) / elo.length) : null,
    mix: mix.length ? (mix.reduce((s, m) => s + (m.mix?.rating ?? 0), 0) / mix.length).toFixed(2) : null,
  };
};

// ───────────────────────── шапка

export type RoomScore = { a: number; b: number; team1: string; team2: string; note: string | null };

/** Шапка-афиша: слева места и главное действие, справа банк на фото карты. score — счёт идущей или сыгранной игры */
export function RoomHead({ view, facts, now, need, score, photo, action }: { view: LobbyView; facts: string; now: number; need: number; score: RoomScore | null; photo: string | null; /** главное действие хоста или игрока */ action: ReactNode }) {
  const t = useT();
  const phase = phaseOf(view);
  const { lobby, members } = view;
  const s = lobby.settings;
  const many = view.teams.length > 2;
  const quick = s.quick;
  // быстрая игра до первого раунда: команды и карты говорят всё сами — от шапки остаются название и шаги
  const bare = quick && !!view.game && !score && phase !== "closed";
  const steps = quick ? [tr("Поиск"), tr("Принять"), tr("Бан карт"), tr("Сервер"), tr("Игра")] : many ? [tr("Набор"), tr("Выбор игроков"), tr("Матчи")] : [tr("Набор"), tr("Готовность"), tr("Вето"), tr("Сервер"), tr("Игра")];
  const at = quick
    ? { waiting: 2, draft: 2, ready_check: 2, veto: 2, server: 3, live: 4, closed: 5 }[phase]
    : many
      ? phase === "draft" ? 1 : phase === "live" ? 2 : 0
      : { waiting: 0, draft: 0, ready_check: 1, veto: 2, server: 3, live: 4, closed: 5 }[phase];
  const bank = s.pot ? potBank(s) : 0;
  const paid = members.filter((m) => m.slot !== "spec" && m.paid).length;
  return (
    <header className={cn("nx-poster", bare && "nx-q-head")}>
      {photo && !bare && (
        // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
        <img src={photo} alt="" />
      )}
      {bare && <h1>{t("Быстрая игра")}</h1>}
      {!bare && <div className="nx-poster-body">
        <div className="nx-poster-main">
          <div className="nx-poster-name">
            <h1>{quick ? t("Быстрая игра") : t("Лобби #{code}", { code: lobby.code })}</h1>
            <Status info={lobbyStatus[phase]} size="sm" />
          </div>
          <p>{facts}</p>
          {score ? (
            <div className="nx-room-score">
              <strong>{score.team1}</strong>
              <b>
                <span className={cn(score.b > score.a && "nx-behind")}>{score.a}</span>:<span className={cn(score.a > score.b && "nx-behind")}>{score.b}</span>
              </b>
              <strong>{score.team2}</strong>
              {score.note && <p>{score.note}</p>}
            </div>
          ) : (
            lobby.status === "waiting" && (
              <div className="nx-poster-count">
                <b>{now}</b>
                <span>
                  {t("из {n} игроков", { n: need })}
                  <small>{now >= need ? t("Все места заняты") : t("Ждём ещё игроков: {n}", { n: need - now })}</small>
                </span>
              </div>
            )
          )}
          {action && <div className="nx-poster-act">{action}</div>}
        </div>
        {bank > 0 && (
          <div className="nx-poster-bank">
            <p>{t("Банк")}</p>
            <b>{money(bank)} ₸</b>
            <p>{t("взнос {sum}", { sum: `${money(s.pot_fee)} ₸` })}</p>
            <p>{t("взносы {n}/{total}", { n: paid, total: need })}</p>
            <div>
              {s.pot_tiers.map((x) => (
                <TierBadge key={x} tier={x} />
              ))}
            </div>
          </div>
        )}
      </div>}
      {phase !== "closed" && (
        <ol className="nx-steps">
          {steps.map((x, i) => (
            <li key={x} className={cn(i < at && "nx-past", i === at && "nx-now")} aria-current={i === at ? "step" : undefined}>
              {t(x)}
            </li>
          ))}
        </ol>
      )}
    </header>
  );
}

// ───────────────────────── карточка игрока

/** Игрок плиткой: фото во всю ширину, на нём рейтинг и тир, под ним ник и ELO. На идущей карте (live задан) — его цифры в этом матче */
export function RoomCard({ m, ctx, captain, live, children }: { m: ViewMember; ctx: Ctx; captain?: boolean; live?: LiveStat | null; children?: ReactNode }) {
  const t = useT();
  const { view, isHost, run, code } = ctx;
  const { lobby } = view;
  const rating = (live === undefined ? m.mix?.rating : live?.rating)?.toFixed(2) ?? "—";
  const showReady = m.slot.startsWith("team") && lobby.status === "waiting" && (!!lobby.ready_check_until || lobby.settings.start === "all_ready");
  const mark = captain ? t("Капитан") : lobby.host_id === m.id ? t("Хост") : m.admin ? t("Админ") : m.premium ? (m.plusLevel?.label ?? "Plus") : null;
  const line = live === undefined ? (m.faceit_elo ? `${m.faceit_elo} ELO` : t("без FACEIT")) : live ? `${live.kills}/${live.deaths}/${live.assists} · ADR ${live.adr}` : "—";
  return (
    <div className={cn("nx-tile", view.me?.id === m.id && "nx-me", showReady && (m.ready ? "nx-ready" : "nx-wait"), !m.online && "nx-away")}>
      <Link href={`/players/${m.steam_id}`} title={[m.nickname, m.mix?.role && t(ROLES[m.mix.role].label), m.online ? t("в лобби") : t("не на странице")].filter(Boolean).join(" · ")}>
        {m.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
          <img src={m.avatar_url.replace(/_medium\.jpg$/, "_full.jpg")} alt="" />
        ) : (
          <span className="nx-tile-letter">{m.nickname.slice(0, 1).toUpperCase()}</span>
        )}
        <b>{rating}</b>
        {mark && <em>{mark}</em>}
        <strong>{m.nickname}</strong>
        <small>
          {m.guard && <ShieldCheck className="size-3.5 text-ok" aria-label={t("F16 Guard работает")} />}
          {m.voice && <Headphones className="size-3.5" aria-label={t("в голосе")} />} {line}
        </small>
      </Link>
      <span className="nx-tile-corner">
        {m.tier && <TierBadge tier={m.tier} />}
        <PlayerMenu m={m} view={view} isHost={isHost} run={run} code={code} />
      </span>
      {showReady && <p>{m.ready ? t("Готов") : t("Ждём подтверждения")}</p>}
      <PaidChip m={m} view={view} isHost={isHost} run={run} code={code} />
      {children}
    </div>
  );
}

// ───────────────────────── свободный выбор капитана и передача хоста

/** Капитаны назначены, игроки заходят к ним сами: что сделать и сколько уже зашло */
export function FreeChoice({ ctx }: { ctx: Ctx }) {
  const t = useT();
  const { view } = ctx;
  const mine = view.teams.find((x) => x.slot === view.me?.slot);
  const captain = !!view.me && !!view.lobby.draft?.captains.includes(view.me.id);
  const now = view.members.filter((m) => m.slot.startsWith("team")).length;
  const need = playersNeeded(view.lobby.settings);
  const full = now >= need;
  return (
    <div className="nx-turn" style={teamColor(mine ? view.teams.indexOf(mine) : 0)}>
      <div>
        <h2>{full ? t("Команды собраны") : captain ? t("Ждём игроков в вашу команду") : mine ? t("Вы в команде {name}", { name: mine.name }) : t("Выберите капитана")}</h2>
        <p>{full ? t("Хост может начинать игру.") : captain ? t("Игроки заходят к капитанам сами.") : mine ? t("До начала игры команду можно поменять.") : t("Нажмите на свободное место в его команде.")}</p>
      </div>
      <b>
        {now}/{need}
      </b>
    </div>
  );
}

/** Передать хоста: у самого хоста и у администратора сайта (он может взять хоста себе) */
export function HostButton({ ctx }: { ctx: Ctx }) {
  const t = useT();
  const { view, busy, run, code } = ctx;
  const [open, setOpen] = useState(false);
  const list = view.members.filter((m) => m.id !== view.lobby.host_id).sort((a, b) => Number(b.id === view.me?.id) - Number(a.id === view.me?.id) || Number(b.online) - Number(a.online) || a.nickname.localeCompare(b.nickname));
  if (!list.length) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        {Icon.crown("size-[18px]")} {t("Передать хоста")}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t("Передать хоста")} description={t("Сейчас хост — {name}. Новый хост сможет менять настройки, составы и начинать игру.", { name: view.lobby.host_name })} size="lg">
        <ul className="nx-hosts">
          {list.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                  run(() => A.transferHost(code, m.id), t("{name} теперь хост", { name: m.nickname }));
                }}
              >
                {m.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                  <img src={m.avatar_url} alt="" />
                ) : (
                  <i>{m.nickname.slice(0, 1).toUpperCase()}</i>
                )}
                <span>
                  <strong>{m.nickname}</strong>
                  <small>{m.id === view.me?.id ? t("Взять хоста себе") : m.online ? t("в лобби") : t("не на странице")}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}

// ───────────────────────── свободные игроки и выбор капитанами

/** Набор большого лобби: пришедшие плитками, свободные места — пронумерованными ячейками */
export function RoomSeats({ ctx, need, onJoin }: { ctx: Ctx; need: number; onJoin: () => void }) {
  const t = useT();
  const { members, lobby } = ctx.view;
  const here = members.filter((m) => m.slot !== "spec").sort((x, y) => (y.faceit_elo ?? 0) - (x.faceit_elo ?? 0));
  const free = Math.max(0, need - here.length);
  return (
    <section aria-label={t("Игроки")}>
      <div className="nx-title">
        <h2>
          {t("Игроки")}{" "}
          <small>
            {here.length}/{need}
          </small>
        </h2>
        {lobby.settings.filter && <span className="nx-note">{t("Фильтр игроков включён")}</span>}
      </div>
      <div className="nx-roster">
        {here.map((m) => (
          <RoomCard key={m.id} m={m} ctx={ctx} />
        ))}
        {Array.from({ length: free }, (_, i) => (
          <button key={i} type="button" className="nx-free" onClick={onJoin}>
            <Plus className="size-5" aria-hidden />
            {t("Свободно")}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Выбор игроков: чей ход, сколько осталось и кого можно взять. Для двух команд — ещё и просто список ожидающих */
export function RoomPool({ ctx, onJoin }: { ctx: Ctx; onJoin: (() => void) | null }) {
  const t = useT();
  const { view, busy, run, code, isHost } = ctx;
  const { draft, settings } = view.lobby;
  const pool = view.members.filter((m) => m.slot === "wait").sort((x, y) => (y.faceit_elo ?? 0) - (x.faceit_elo ?? 0));
  const turn = draft ? draft.turn - 1 : -1;
  const picker = draft ? view.members.find((m) => m.id === draft.captains[turn]) : null;
  const mine = !!draft && !!view.me && view.me.id === draft.captains[turn];
  if (draft?.free && !pool.length && !onJoin) return null;
  return (
    <section aria-label={t("Свободные игроки")}>
      {draft && !draft.free && (
        <div className="nx-turn" style={teamColor(turn)}>
          <div>
            <p>{view.teams[turn]?.name}</p>
            <h2>{mine ? t("Ваш ход: выберите игрока") : t("Выбирает {name}", { name: picker?.nickname ?? t("капитан") })}</h2>
          </div>
          {settings.pick_seconds > 0 && (
            <b>
              <Countdown deadline={draft.deadline} />
            </b>
          )}
          {/* хост или администратор: исправить выбор */}
          {isHost && (
            <span className="nx-actions">
              <Button size="sm" variant="secondary" disabled={busy || !draft.picks?.length} onClick={() => run(() => A.undoPickAction(code), t("Пик отменён"))}>
                {t("Отменить последний пик")}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => A.restartDraftAction(code), t("Выбор начат заново"))}>
                {t("Начать выбор заново")}
              </Button>
            </span>
          )}
        </div>
      )}
      <div className="nx-title">
        <h2>
          {draft?.free ? t("Ещё не выбрали капитана") : t("Свободные игроки")} <small>{pool.length}</small>
        </h2>
        {onJoin && (!draft || draft.free) && !(view.me && draft?.captains.includes(view.me.id)) && (
          <Button variant="secondary" size="sm" onClick={onJoin}>
            {t("Встать в ожидание")}
          </Button>
        )}
      </div>
      <div className="nx-tiles">
        {pool.map((m) => (
          <RoomCard key={m.id} m={m} ctx={ctx}>
            {(mine || (isHost && draft && !draft.free)) && (
              <Button size="sm" variant="secondary" block disabled={busy} onClick={() => run(() => A.pickInDraft(code, m.id))}>
                {mine ? t("Выбрать") : t("Выбрать за {name}", { name: picker?.nickname ?? t("капитана") })}
              </Button>
            )}
          </RoomCard>
        ))}
      </div>
      {pool.length === 0 && <p className="nx-note">{draft ? t("Все игроки разобраны по командам") : t("Свободных игроков нет")}</p>}
    </section>
  );
}

/** Команды большого лобби строками: цветная плашка с номером и пять мест в ряд, первое — капитан */
export function RoomTeams({ ctx, onSeat }: { ctx: Ctx; /** свободный выбор: игрок сам занимает место в команде */ onSeat: ((slot: TeamSlot) => void) | null }) {
  const t = useT();
  const { view, isHost, busy, run, code } = ctx;
  const { draft, settings, status } = view.lobby;
  // хост или администратор переименовывает команду прямо в шапке
  const [editing, setEditing] = useState<{ i: number; name: string } | null>(null);
  return (
    <section className="nx-crews" aria-label={t("Команды")}>
      {view.teams.map((team, i) => {
        const captain = view.captains[i];
        const members = view.members.filter((m) => m.slot === team.slot).sort((x, y) => Number(y.id === captain) - Number(x.id === captain));
        const avg = average(members);
        const champion = view.cup?.state === "done" && view.cup.champion === i;
        return (
          <article key={team.slot} className={cn(draft && draft.turn - 1 === i && "nx-picking")} style={teamColor(i)}>
            <header>
              <b>{i + 1}</b>
              <div>
                {editing?.i === i ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = editing.name;
                      setEditing(null);
                      run(() => A.renameCupTeamAction(code, i, name));
                    }}
                  >
                    <input autoFocus value={editing.name} onChange={(e) => setEditing({ i, name: e.target.value })} onBlur={() => setEditing(null)} maxLength={24} aria-label={t("Название команды")} className="field !h-8 text-[15px]" />
                  </form>
                ) : (
                  <h3>
                    {team.name} {champion && Icon.crown("inline size-5")}
                    {isHost && view.cup && (
                      <button type="button" className="ml-1 text-fg-3 hover:text-fg" onClick={() => setEditing({ i, name: team.name })} aria-label={t("Переименовать команду")} title={t("Переименовать команду")}>
                        ✎
                      </button>
                    )}
                  </h3>
                )}
                <p>{members.length > 0 ? [avg.elo && `ELO ${avg.elo}`, avg.mix && t("Микс {n}", { n: avg.mix })].filter(Boolean).join(" · ") : `0/${settings.team_size}`}</p>
              </div>
            </header>
            <ul style={{ gridTemplateColumns: `repeat(${settings.team_size}, minmax(0, 1fr))` }}>
              {members.map((m) => (
                <li key={m.id} className={cn(view.me?.id === m.id && "nx-me")}>
                  <Link href={`/players/${m.steam_id}`} title={m.nickname}>
                    {m.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                      <img src={m.avatar_url} alt="" className="nx-cut" />
                    ) : (
                      <span className="nx-cut">{m.nickname.slice(0, 1).toUpperCase()}</span>
                    )}
                    <span>
                      <strong>{m.nickname}</strong>
                      <small>
                        {m.id === captain && <mark>{t("Капитан")}</mark>} <MixTierChip tier={m.mix?.tier} t={t} className="h-[16px] align-middle" /> <span title={m.mix ? t("Рейтинг в Миксе: {n}", { n: m.mix.rating.toFixed(2) }) : "FACEIT ELO"}>{m.mix?.rating.toFixed(2) ?? m.faceit_elo ?? "—"}</span>
                      </small>
                    </span>
                  </Link>
                  <div>
                    <PaidChip m={m} view={view} isHost={isHost} run={run} code={code} />
                    <PlayerMenu m={m} view={view} isHost={isHost} run={run} code={code} />
                  </div>
                </li>
              ))}
              {members.length === 0 && isHost && status === "waiting" && !draft ? (
                <li className="nx-crew-cap">
                  <CaptainsButton view={view} busy={busy} run={run} code={code} label={t("Назначить капитана")} variant="card" />
                </li>
              ) : (
                Array.from({ length: Math.max(0, settings.team_size - members.length) }, (_, k) =>
                  onSeat && view.me?.slot !== team.slot ? (
                    <li key={k} className="nx-crew-seat">
                      <button type="button" disabled={busy} onClick={() => onSeat(team.slot)}>
                        <Plus className="size-5" aria-hidden />
                        {t("Зайти сюда")}
                      </button>
                    </li>
                  ) : (
                    <li key={k} className="nx-crew-free" aria-hidden />
                  ),
                )
              )}
            </ul>
          </article>
        );
      })}
    </section>
  );
}

// ───────────────────────── две команды: состав дорожкой карточек

export function RoomLane({ ctx, index, onEmpty }: { ctx: Ctx; index: 0 | 1; onEmpty: () => void }) {
  const t = useT();
  const { view, isHost, busy, run, code } = ctx;
  const { lobby, game } = view;
  const team = index === 0 ? "team1" : "team2";
  const name = index === 0 ? lobby.team1_name : lobby.team2_name;
  const bots = lobby.bots[team];
  const members = view.members.filter((m) => m.slot === team);
  const avg = average(members);
  const size = lobby.settings.team_size;
  const free = Math.max(0, size - members.length - bots.length);
  const canBot = isHost && lobby.status === "waiting" && !lobby.draft && !lobby.settings.pot;
  const live = game?.status === "live" ? new Map((game.live_stats ?? []).map((r) => [r.steam_id, r])) : null;
  const [draftName, setDraftName] = useState<string | null>(null);
  return (
    <section className="nx-lane" style={teamColor(index)} aria-label={name}>
      <header>
        {draftName !== null ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(() => A.setTeamName(code, team, draftName));
              setDraftName(null);
            }}
          >
            <input autoFocus value={draftName} onChange={(e) => setDraftName(e.target.value)} onBlur={() => setDraftName(null)} maxLength={24} aria-label={t("Переименовать")} />
          </form>
        ) : (
          <h2>
            {name}
            {isHost && (
              <button type="button" onClick={() => setDraftName(name)} aria-label={t("Переименовать")}>
                {Icon.edit("size-4")}
              </button>
            )}
          </h2>
        )}
        <b>
          {members.length + bots.length}/{size}
        </b>
        {avg.elo && <p>{t("средний ELO {n}", { n: avg.elo })}</p>}
        {avg.mix && <p>{t("Микс {n}", { n: avg.mix })}</p>}
      </header>
      <div className="nx-lane-cards" style={{ "--n": Math.max(size, 5) } as CSSProperties}>
        {members.map((m) => (
          <RoomCard key={m.id} m={m} ctx={ctx} captain={m.id === view.captains[index]} live={live ? (live.get(m.steam_id) ?? null) : undefined} />
        ))}
        {bots.map((b) => (
          <div key={b} className="nx-tile nx-tile-bot">
            {Icon.bot("size-8")}
            <strong>Bot {b}</strong>
            <p>{t(BOT_DIFFICULTY[lobby.settings.bot_difficulty])}</p>
            {canBot && (
              <button type="button" disabled={busy} onClick={() => run(() => A.removeBot(code, team, b))}>
                {t("Убрать бота")}
              </button>
            )}
          </div>
        ))}
        {Array.from({ length: free }, (_, i) => (
          <div key={i} className="nx-seat">
            <button type="button" className="nx-tile-free" onClick={onEmpty}>
              <Plus className="size-6" />
              {t("Занять место")}
            </button>
            {canBot && (
              <button type="button" disabled={busy} onClick={() => run(() => A.addBot(code, team))}>
                {t("Добавить бота")}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
