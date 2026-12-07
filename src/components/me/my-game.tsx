import { CupPosters } from "@/components/next/cup";
import { TournamentTeams } from "@/components/next/cup-info";
import { eloAverage } from "@/lib/data";
import { getMapImages } from "@/lib/settings";
import { newUi } from "@/lib/ui-version-server";
import Link from "next/link";
import { ArrowRight, FileText, Gamepad2, Settings, Trophy, Users } from "lucide-react";
import type { ReactNode } from "react";
import { LiveRefresh } from "@/components/live-refresh";
import { MarkAllReadButton } from "@/components/notifications/actions";
import { refreshIfStale } from "@/lib/profile-sync";
import { getActiveMembership, getSoloTeam, getTeamMembers, getTeamRegistrations, getUnreadCount, isActiveRegistration, listPublicTournaments, type TeamRegistration } from "@/lib/data";
import { formatDateTime, formatTime } from "@/lib/format";
import { db } from "@/lib/supabase";
import type { Notification, Player } from "@/lib/types";
import { getTeamMatches } from "@/lib/matches";
import { tournamentEta } from "@/lib/schedule";
import { getPlayerActivity, type Activity } from "@/lib/activity";
import { modeOf } from "@/lib/modes";
import { getT } from "@/lib/i18n/server";
import { tr } from "@/lib/i18n/core";
import { CopyConnect } from "@/components/copy-connect";
import { MatchListRow } from "@/components/match-row";
import { NotificationItem } from "@/components/public/notification-feed";
import {
  Avatar,
  Button,
  CriticalSurface,
  EmptyState,
  Eyebrow,
  Panel,
  RowList,
  Section,
  Status,
  Steps,
  TeamLogo,
  Timer,
  registrationStatus,
  tournamentStatus,
  type Tone,
} from "@/components/ds";

/** Блок «Текущее действие»: одно состояние, всегда с ответом «что дальше» */
type Current = {
  tone: Tone | "neutral";
  eyebrow: string;
  title: ReactNode;
  text: ReactNode;
  cta?: { href: string; label: string };
  secondary?: { href: string; label: string }[];
  deadline?: string | null;
  connect?: string | null;
  steps?: { title: string; state: "done" | "current" | "todo" }[];
};

const ACTIVITY_COPY: Record<Activity["kind"], { eyebrow: string; text: string; cta: string }> = {
  veto_turn: { eyebrow: tr("Вето · ваш ход"), text: tr("Выберите карту на странице матча. Не успеете — карта выберется случайно."), cta: tr("К вето") },
  lobby_veto_turn: { eyebrow: tr("Вето в лобби · ваш ход"), text: tr("Выберите карту в комнате лобби."), cta: tr("В лобби") },
  lobby_draft_turn: { eyebrow: tr("Драфт · ваш ход"), text: tr("Выберите игрока в свою команду."), cta: tr("В лобби") },
  lobby_ready_check: { eyebrow: tr("Проверка готовности"), text: tr("Подтвердите, что вы на месте, иначе вас переведут в ожидание."), cta: tr("Подтвердить") },
  server_ready: { eyebrow: tr("Сервер готов"), text: tr("Подключайтесь — в разминке напишите .ready в чат."), cta: tr("Открыть матч") },
  lobby_server_ready: { eyebrow: tr("Сервер готов"), text: tr("Подключайтесь — в разминке напишите .r в чат."), cta: tr("Открыть лобби") },
  checkin: { eyebrow: tr("Check-in открыт"), text: tr("Подтвердите участие команды, иначе место займёт другая."), cta: tr("Пройти check-in") },
  live: { eyebrow: tr("Матч идёт"), text: tr("Вы должны быть на сервере. Счёт — на странице матча."), cta: tr("Открыть матч") },
  lobby_live: { eyebrow: tr("Матч в лобби идёт"), text: tr("Счёт и статистика — в комнате лобби."), cta: tr("Открыть лобби") },
};

/** «Моя игра» — вкладка в собственном профиле игрока: что делать сейчас, заявки, команда, матчи, уведомления */
export async function MyGame({ player }: { player: Player }) {
  const t = await getT();
  refreshIfStale(player); // профиль Steam/FACEIT обновится после ответа, если старше 6 ч
  const membership = await getActiveMembership(player.id);
  const [members, teamRegs, solo, notificationsRes, ownMatches, activity, tournaments] = await Promise.all([
    membership ? getTeamMembers(membership.team.id) : Promise.resolve([]),
    membership ? getTeamRegistrations(membership.team.id) : Promise.resolve([]),
    getSoloTeam(player, false),
    db().from("notifications").select("*").eq("player_id", player.id).order("created_at", { ascending: false }).limit(6),
    membership ? getTeamMatches(membership.team.id) : Promise.resolve([]),
    getPlayerActivity(player.id).catch(() => ({ top: null, more: 0 })),
    listPublicTournaments(),
  ]);
  const [soloRegs, soloMatches] = solo ? await Promise.all([getTeamRegistrations(solo.id), getTeamMatches(solo.id)]) : [[], []];
  const regs: TeamRegistration[] = [...teamRegs, ...soloRegs];
  const teamMatches = [...ownMatches, ...soloMatches];
  const order = { live: 0, ready: 1, veto: 2, upcoming: 3, pending: 4, finished: 5, cancelled: 6 } as const;
  const upcoming = teamMatches.filter((m) => !["finished", "cancelled"].includes(m.status)).sort((a, b) => order[a.status] - order[b.status] || a.number - b.number);
  const recent = teamMatches.filter((m) => m.status === "finished").reverse().slice(0, 5);
  const next = upcoming.find((m) => m.team1_id && m.team2_id) ?? null;
  const nextEta = next && next.status === "upcoming" && !next.scheduled_at ? ((await tournamentEta(next.tournament_id).catch(() => null))?.matchStart.get(next.id) ?? null) : null;
  const notifications = (notificationsRes.data ?? []) as Notification[];
  // в превью — последние 6, а счётчик — все непрочитанные
  const unread = await getUnreadCount(player.id);
  // основной состав — капитан и игроки; запасные требование основы не закрывают
  const mains = members.filter((m) => m.role !== "substitute").length;
  const live = (s: string) => !["finished", "cancelled"].includes(s);
  const activeRegs = regs.filter((r) => isActiveRegistration(r) && live(r.tournament.status));
  const rejected = regs.find((r) => r.status === "rejected" && r.tournament.status === "registration");
  const isCaptain = membership?.team.captain_id === player.id;
  const myTeamIds = [membership?.team.id, solo?.id].filter(Boolean) as string[];
  // капитан команды, допущенной (одобренной) на официальный турнир, скачивает Приложение №1 своей команды
  const printable = isCaptain ? activeRegs.filter((r) => r.tournament.is_official && r.status === "approved" && r.team_id === membership?.team.id) : [];
  const openTournament = tournaments.find((tn) => tn.status === "registration" && !regs.some((r) => r.tournament_id === tn.id && isActiveRegistration(r)));
  const teamSize = openTournament ? modeOf(openTournament.format).size : 5;

  // ── текущее действие: срочное из глобальной активности, иначе — следующий шаг пути игрока
  let current: Current | null = null;
  const top = activity.top;
  if (top) {
    const copy = ACTIVITY_COPY[top.kind];
    current = {
      tone: top.tone,
      eyebrow: t(copy.eyebrow),
      title: top.detail,
      text: t(copy.text),
      cta: { href: top.href, label: t(copy.cta) },
      deadline: top.deadline,
      connect: top.connect,
    };
  } else if (next && next.status === "veto") {
    current = { tone: "accent", eyebrow: t("Вето карт"), title: `${next.team1?.name} vs ${next.team2?.name}`, text: t("Капитаны выбирают карты. Дальше — подготовка сервера."), cta: { href: `/matches/${next.id}`, label: t("Смотреть вето") } };
  } else if (next && next.status === "ready") {
    current = { tone: "warn", eyebrow: t("Готовим сервер"), title: `${next.team1?.name} vs ${next.team2?.name}`, text: t("Вето закончено. Как только сервер будет готов, здесь появится кнопка подключения."), cta: { href: `/matches/${next.id}`, label: t("Открыть матч") } };
  } else if (next && next.status === "upcoming") {
    current = {
      tone: "accent",
      eyebrow: t("Соперник известен"),
      title: `${next.team1?.name} vs ${next.team2?.name}`,
      text: next.scheduled_at ? t("Начало — {when}.", { when: formatDateTime(next.scheduled_at, t.lang) }) : nextEta ? t("Примерно в {time}.", { time: formatTime(new Date(nextEta).toISOString(), t.lang) }) : t("Время матча появится, когда освободится сервер."),
      cta: { href: `/matches/${next.id}`, label: t("Открыть матч") },
    };
  } else if (activeRegs.some((r) => r.status === "approved" && r.tournament.status === "live")) {
    // турнир идёт, а следующего матча нет: команда ждёт соперника или уже закончила — не обещаем матч
    const r = activeRegs.find((x) => x.status === "approved" && x.tournament.status === "live")!;
    current = {
      tone: "neutral",
      eyebrow: t("Турнир идёт"),
      title: r.tournament.name,
      text: t("Следите за сеткой. Если для вашей команды появится следующий матч, он появится здесь и в уведомлениях."),
      cta: { href: `/tournaments/${r.tournament.slug}?tab=bracket`, label: t("Открыть сетку") },
    };
  } else if (activeRegs.some((r) => r.status === "approved" && r.checked_in_at && r.tournament.status === "checkin")) {
    const r = activeRegs.find((x) => x.checked_in_at && x.tournament.status === "checkin")!;
    current = { tone: "ok", eyebrow: t("Check-in пройден"), title: r.tournament.name, text: t("Сетку опубликуют после закрытия check-in — сообщим, когда соперник будет известен."), cta: { href: `/tournaments/${r.tournament.slug}`, label: t("Страница турнира") } };
  } else if (activeRegs.some((r) => r.status === "approved" && ["registration", "registration_closed", "checkin"].includes(r.tournament.status))) {
    const r = activeRegs.find((x) => x.status === "approved" && ["registration", "registration_closed", "checkin"].includes(x.tournament.status))!;
    current = {
      tone: "ok",
      eyebrow: t("Вы участвуете"),
      title: r.tournament.name,
      text: r.tournament.checkin_opens_at
        ? r.tournament.checkin_closes_at
          ? t("Дальше: check-in {from}–{to}.", { from: formatDateTime(r.tournament.checkin_opens_at, t.lang), to: formatTime(r.tournament.checkin_closes_at, t.lang) })
          : t("Дальше: check-in {from}.", { from: formatDateTime(r.tournament.checkin_opens_at, t.lang) })
        : t("Дальше: check-in перед стартом — мы напомним."),
      cta: { href: `/tournaments/${r.tournament.slug}`, label: t("Страница турнира") },
    };
  } else if (activeRegs.some((r) => r.status === "pending")) {
    const r = activeRegs.find((x) => x.status === "pending")!;
    current = { tone: "warn", eyebrow: t("Заявка на рассмотрении"), title: r.tournament.name, text: t("Администратор проверит заявку — о решении придёт уведомление."), cta: { href: `/tournaments/${r.tournament.slug}`, label: t("Страница турнира") } };
  } else if (rejected) {
    current = {
      tone: "danger",
      eyebrow: t("Заявку нужно исправить"),
      title: rejected.tournament.name,
      text: rejected.note ? t("Причина: {note}", { note: rejected.note }) : t("Администратор отклонил заявку. Проверьте состав и подайте снова, пока открыта регистрация."),
      cta: isCaptain || solo ? { href: `/tournaments/${rejected.tournament.slug}/register`, label: t("Исправить заявку") } : undefined,
    };
  } else if (!membership && !solo) {
    current = {
      tone: "neutral",
      eyebrow: t("Добро пожаловать"),
      title: t("{name}, с чего начнём?", { name: player.nickname }),
      text: t("Для турнира нужна команда: создайте свою и пригласите друзей — или найдите команду, которой нужен игрок."),
      cta: { href: "/tournaments", label: t("Найти турнир") },
      secondary: [
        { href: "/team/create", label: t("Создать команду") },
        { href: "/find", label: t("Найти команду") },
      ],
      steps: [
        { title: "Steam", state: "done" },
        { title: t("Команда"), state: "current" },
        { title: t("Турнир"), state: "todo" },
        { title: t("Матч"), state: "todo" },
      ],
    };
  } else if (membership && isCaptain && mains < teamSize) {
    current = {
      tone: "warn",
      eyebrow: t("Состав неполный"),
      title: t("{team} · основной состав: {mains} из {size}", { team: membership.team.name, mains, size: teamSize }),
      text:
        members.length > mains
          ? t("В основу нужно ещё {n}. Отправьте игрокам ссылку-приглашение или переведите запасного в основу.", { n: teamSize - mains })
          : t("В основу нужно ещё {n}. Отправьте игрокам ссылку-приглашение.", { n: teamSize - mains }),
      cta: { href: "/team", label: t("Пригласить игроков") },
    };
  } else if (openTournament && (isCaptain || solo)) {
    current = {
      tone: "accent",
      eyebrow: t("Регистрация открыта"),
      title: openTournament.name,
      text: openTournament.registration_closes_at ? t("Заявки принимаются до {when}.", { when: formatDateTime(openTournament.registration_closes_at, t.lang) }) : t("Подайте заявку, пока есть места."),
      cta: { href: `/tournaments/${openTournament.slug}/register`, label: t("Подать заявку") },
    };
  } else if (openTournament) {
    current = { tone: "neutral", eyebrow: t("Регистрация открыта"), title: openTournament.name, text: t("Заявку на турнир подаёт капитан команды."), cta: { href: `/tournaments/${openTournament.slug}`, label: t("Страница турнира") } };
  }

  if (await newUi()) {
    const images = await getMapImages();
    const rest = [...upcoming.filter((m) => m.id !== next?.id), ...recent].slice(0, 8);
    const stage = (m: { id: string }) => teamMatches.find((x) => x.id === m.id)?.tournament.name ?? "";
    return (
      <div className="nx-prof-parts">
        <LiveRefresh watch="matches" intervalMs={5000} />
        {current && <CurrentActivity c={current} />}
        {printable.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {printable.map((r) => (
              <Button key={r.id} href={`/tournaments/${r.tournament.slug}/application`} size="sm" icon={<FileText />}>
                {t("Скачать заявку")}
                {printable.length > 1 ? ` · ${r.tournament.name}` : ""}
              </Button>
            ))}
          </div>
        )}
        {next && (
          <section>
            <div className="nx-over-title">
              <h2>{t("Ближайший матч")}</h2>
            </div>
            <CupPosters matches={[next]} stage={stage} images={images} lead t={t} />
          </section>
        )}
        <div className="nx-todo">
          {activeRegs.map((r) => (
            <div key={r.id} className="nx-nolob">
              <div>
                <strong>
                  <Link href={`/tournaments/${r.tournament.slug}`}>{r.tournament.name}</Link>
                </strong>
                <p>{t("Старт {when}", { when: formatDateTime(r.tournament.starts_at, t.lang) })}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Status info={registrationStatus[r.status]} size="sm" />
                {r.tournament.status === "checkin" && r.status === "approved" && !r.checked_in_at && (isCaptain || solo) && (
                  <Button href={`/tournaments/${r.tournament.slug}/checkin`} size="sm">
                    {t("Check-in")}
                  </Button>
                )}
              </div>
            </div>
          ))}
          {!activeRegs.length && (
            <div className="nx-nolob">
              <div>
                <strong>{t("Вы не заявлены на турнир")}</strong>
                <p>{openTournament ? t("Открыта регистрация: {name}", { name: openTournament.name }) : t("Сейчас регистрация нигде не открыта.")}</p>
              </div>
              <Button href={openTournament ? `/tournaments/${openTournament.slug}` : "/tournaments"} variant="secondary">
                {t("Турниры")}
              </Button>
            </div>
          )}
          {!membership && (
            <div className="nx-nolob">
              <div>
                <strong>{t("Вы не в команде")}</strong>
                <p>{t("Команда нужна только для турниров, в Миксе можно играть без неё.")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button href="/team/create" variant="secondary">
                  {t("Создать команду")}
                </Button>
                <Button href="/find" variant="secondary">
                  {t("Найти команду")}
                </Button>
              </div>
            </div>
          )}
        </div>
        {membership && (
          <section>
            <div className="nx-over-title">
              <h2>{t("Моя команда")}</h2>
            </div>
            <TournamentTeams
              t={t}
              solo={false}
              max={0}
              teams={[
                {
                  id: membership.team.id,
                  name: membership.team.name,
                  tag: membership.team.tag,
                  logo: membership.team.logo_url,
                  region: isCaptain ? t("Вы капитан") : t("Вы игрок"),
                  href: "/team",
                  elo: eloAverage(members.filter((m) => m.role !== "substitute").map((m) => m.player.faceit_elo)),
                  seed: null,
                  checked: false,
                  players: members.map((m) => ({ id: m.id, steam_id: m.player.steam_id, nickname: m.player.nickname, avatar: m.player.avatar_url, captain: m.player.id === membership.team.captain_id, sub: m.role === "substitute" })),
                },
              ]}
            />
          </section>
        )}
        {rest.length > 0 && (
          <section>
            <div className="nx-over-title">
              <h2>{t("Матчи команды")}</h2>
            </div>
            <CupPosters matches={rest} stage={stage} images={images} t={t} />
          </section>
        )}
      </div>
    );
  }

  return (
    <>
      <LiveRefresh watch="matches" intervalMs={5000} />
      <div>
        {/* ── настройки игрока */}
        <header>
          <div className="flex flex-wrap gap-2">
            {printable.map((r) => (
              <Button key={r.id} href={`/tournaments/${r.tournament.slug}/application`} size="sm" icon={<FileText />}>
                {t("Скачать заявку")}{printable.length > 1 ? ` · ${r.tournament.name}` : ""}
              </Button>
            ))}
            <Button href="/me/settings" variant="secondary" size="sm" icon={<Settings />}>
              {t("Настройки профиля")}
            </Button>
          </div>
        </header>

        {/* ── текущее действие — главное на странице */}
        {current && <CurrentActivity c={current} />}

        <div className="mt-8 grid items-start gap-8 2xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-6">
            {next && (
              <Section title={t("Ближайший матч")} action={<Status info={tournamentStatus[next.tournament.status]} size="sm" />}>
                <RowList>
                  <MatchListRow m={next} highlight={myTeamIds.find((id) => id === next.team1_id || id === next.team2_id)} meta={`${next.tournament.name} · BO${next.best_of}`} />
                </RowList>
              </Section>
            )}

            <Section title={t("Турниры")} action={<Link href="/tournaments" className="text-meta font-medium text-accent hover:text-accent-strong">{t("Все турниры →")}</Link>}>
              {activeRegs.length ? (
                <RowList>
                  {activeRegs.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                      <Trophy className="size-4 text-fg-3" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <Link href={`/tournaments/${r.tournament.slug}`} className="block truncate text-[14px] font-medium text-fg hover:text-accent">
                          {r.tournament.name}
                        </Link>
                        <div className="text-meta text-fg-3">{t("Старт {when}", { when: formatDateTime(r.tournament.starts_at, t.lang) })}</div>
                      </div>
                      <Status info={tournamentStatus[r.tournament.status]} size="sm" />
                      <Status info={registrationStatus[r.status]} size="sm" />
                      {r.tournament.status === "checkin" && r.status === "approved" && !r.checked_in_at && (isCaptain || solo) && (
                        <Button href={`/tournaments/${r.tournament.slug}/checkin`} size="sm">
                          {t("Check-in")}
                        </Button>
                      )}
                    </div>
                  ))}
                </RowList>
              ) : (
                <EmptyState compact icon={<Trophy />} title={t("Нет активных заявок")} text={t("Здесь появится турнир, в котором вы участвуете.")} action={<Button href="/tournaments" variant="secondary" size="sm">{t("Смотреть турниры")}</Button>} />
              )}
            </Section>

            <Section title={t("Команда")}>
              {membership ? (
                <Panel padded={false}>
                  <Link href="/team" className="flex items-center gap-4 rounded-surface p-4 transition-colors hover:bg-surface-2 sm:p-5">
                    <TeamLogo src={membership.team.logo_url} tag={membership.team.tag} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-title text-fg">{membership.team.name}</div>
                      <div className="text-meta text-fg-3">
                        {isCaptain ? t("Вы капитан") : t("Вы игрок")} · {t("основа {n}", { n: mains })}
                        {members.length > mains ? ` · ${t("запас {n}", { n: members.length - mains })}` : ""}
                      </div>
                    </div>
                    <div className="hidden -space-x-1.5 sm:flex">
                      {members.slice(0, 7).map((m) => (
                        <span key={m.id} className="rounded-full ring-2 ring-surface">
                          <Avatar src={m.player.avatar_url} name={m.player.nickname} size="xs" />
                        </span>
                      ))}
                    </div>
                    <ArrowRight className="size-4 text-fg-3" aria-hidden />
                  </Link>
                </Panel>
              ) : (
                <EmptyState
                  compact
                  icon={<Users />}
                  title={t("Вы пока не в команде")}
                  text={t("Создайте свою, попросите капитана прислать приглашение или разместите объявление.")}
                  action={
                    <>
                      <Button href="/team/create" size="sm">
                        {t("Создать команду")}
                      </Button>
                      <Button href="/find" variant="secondary" size="sm">
                        {t("Найти команду")}
                      </Button>
                    </>
                  }
                />
              )}
            </Section>

            <Section title={t("Последние матчи")}>
              {recent.length || upcoming.length > 1 ? (
                <RowList>
                  {[...upcoming.filter((m) => m.id !== next?.id), ...recent].slice(0, 8).map((m) => (
                    <MatchListRow key={m.id} m={m} highlight={myTeamIds.find((id) => id === m.team1_id || id === m.team2_id)} meta={m.tournament.name} />
                  ))}
                </RowList>
              ) : (
                <EmptyState compact icon={<Gamepad2 />} title={t("Матчей пока нет")} text={t("Ваши матчи появятся здесь после публикации сетки турнира.")} />
              )}
            </Section>
          </div>

          {/* ── уведомления */}
          <aside id="notifications" className="scroll-mt-24 2xl:sticky 2xl:top-[calc(var(--shell-h)+24px)]">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-heading text-fg">
                {t("Уведомления")}
                {unread > 0 && <span className="num ml-2 rounded-chip bg-accent-dim px-1.5 align-middle text-micro text-accent">{unread}</span>}
              </h2>
              <div className="flex items-center gap-3">
                {unread > 0 && <MarkAllReadButton size="sm" />}
                <Link href="/notifications" className="text-meta font-medium text-accent hover:text-accent-strong">
                  {t("Все →")}
                </Link>
              </div>
            </div>
            {notifications.length === 0 ? (
              <p className="rounded-surface border border-dashed border-line px-4 py-6 text-meta text-fg-3">{t("Уведомлений нет — здесь появятся приглашения, заявки, вето и готовность сервера.")}</p>
            ) : (
              <div className="divide-y divide-line-subtle rounded-surface border border-line-subtle bg-surface px-4">
                {notifications.map((n) => (
                  <NotificationItem key={n.id} n={n} compact />
                ))}
              </div>
            )}
          </aside>
        </div>
      </div>
    </>
  );
}

async function CurrentActivity({ c }: { c: Current }) {
  const t = await getT();
  const body = (
    <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <Eyebrow tone={c.tone === "neutral" ? "muted" : c.tone === "danger" ? "live" : c.tone}>{c.eyebrow}</Eyebrow>
        <div className="mt-2 break-words text-heading text-fg">{c.title}</div>
        <p className="mt-1.5 max-w-read text-[14px] leading-relaxed text-fg-2">{c.text}</p>
        {c.steps && <Steps direction="horizontal" steps={c.steps} className="mt-5 max-w-md" />}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3 md:flex-col md:items-end">
        {c.deadline && (
          <div className="text-right">
            <div className="text-micro text-fg-3">{t("Осталось")}</div>
            <Timer deadline={c.deadline} className="text-[28px] font-semibold" />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {c.connect && <CopyConnect address={c.connect} />}
          {c.cta && (
            <Button href={c.cta.href} size="lg" variant={c.connect ? "secondary" : "primary"} iconRight={<ArrowRight />}>
              {c.cta.label}
            </Button>
          )}
          {c.secondary?.map((s) => (
            <Button key={s.href} href={s.href} size="lg" variant="secondary">
              {s.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
  return (
    <section aria-label={t("Текущее действие")} className="mt-5">
      {c.tone === "neutral" ? <Panel className="p-5 sm:p-7">{body}</Panel> : <CriticalSurface tone={c.tone}>{body}</CriticalSurface>}
    </section>
  );
}
