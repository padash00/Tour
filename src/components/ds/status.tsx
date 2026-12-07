import type { MatchStatus, RegistrationStatus, TournamentStatus } from "@/lib/types";
import { tr } from "@/lib/i18n/core";
import { cn } from "./cn";
import { Tt } from "./tt";

/*
 * Статусы F16 DS — одна система для турнира, матча, заявки и лобби.
 * Статус = подпись + точка/тон. Цвет никогда не единственный носитель смысла: подпись есть всегда.
 * Пульсирует только то, что идёт прямо сейчас (LIVE, ваш ход).
 *   neutral — нейтральное / прошедшее · accent — открыто, можно действовать · ok — готово, одобрено
 *   warn — ждёт, скоро, требует внимания · danger — отказ, ошибка · live — идёт игра
 */
export type StatusTone = "neutral" | "accent" | "ok" | "warn" | "danger" | "live";
export type StatusInfo = { label: string; tone: StatusTone; pulse?: boolean };

const TONE: Record<StatusTone, string> = {
  neutral: "text-fg-2 bg-surface-4 border-transparent",
  accent: "text-accent bg-accent-dim border-accent/30",
  ok: "text-ok bg-ok-dim border-ok/30",
  warn: "text-warn bg-warn-dim border-warn/30",
  danger: "text-danger bg-danger-dim border-danger/30",
  live: "text-live bg-danger-dim border-live/35",
};

export function Status({ info, size = "md", className }: { info: StatusInfo; size?: "sm" | "md"; className?: string }) {
  return (
    <span
      data-tone={info.tone}
      className={cn(
        "ds-status inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border font-bold",
        size === "sm" ? "h-7 px-2.5 text-[12.5px]" : "h-8 px-3 text-[14px]",
        TONE[info.tone],
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full bg-current", info.pulse && "animate-pulse")} aria-hidden />
      <Tt text={info.label} />
    </span>
  );
}

export const tournamentStatus: Record<TournamentStatus, StatusInfo> = {
  draft: { label: tr("Черновик"), tone: "neutral" },
  registration: { label: tr("Регистрация открыта"), tone: "accent" },
  registration_closed: { label: tr("Регистрация закрыта"), tone: "warn" },
  checkin: { label: tr("Check-in"), tone: "warn", pulse: true },
  live: { label: tr("Турнир идёт"), tone: "live", pulse: true },
  finished: { label: tr("Завершён"), tone: "neutral" },
  cancelled: { label: tr("Отменён"), tone: "danger" },
};

/** Матч: «готов» без сервера — ждёт сервер, с сервером — «Сервер готов» */
export function matchStatus(status: MatchStatus, serverReady?: boolean, underReview?: boolean): StatusInfo {
  if (underReview && status === "finished") return { label: tr("На проверке"), tone: "warn" };
  switch (status) {
    case "pending":
      return { label: tr("Ждёт соперника"), tone: "neutral" };
    case "upcoming":
      return { label: tr("Скоро"), tone: "neutral" };
    case "veto":
      return { label: tr("Вето"), tone: "accent", pulse: true };
    case "ready":
      return serverReady ? { label: tr("Сервер готов"), tone: "ok", pulse: true } : { label: tr("Готовим сервер"), tone: "warn" };
    case "live":
      return { label: tr("Идёт игра"), tone: "live", pulse: true };
    case "finished":
      return { label: tr("Матч окончен"), tone: "neutral" };
    case "cancelled":
      return { label: tr("Отменён"), tone: "danger" };
  }
}

export const registrationStatus: Record<RegistrationStatus, StatusInfo> = {
  pending: { label: tr("На рассмотрении"), tone: "warn" },
  approved: { label: tr("Одобрена"), tone: "ok" },
  rejected: { label: tr("Отклонена"), tone: "danger" },
  withdrawn: { label: tr("Отозвана"), tone: "neutral" },
};

export type LobbyPhase = "waiting" | "ready_check" | "draft" | "veto" | "server" | "live" | "finished" | "closed";

export const lobbyStatus: Record<LobbyPhase, StatusInfo> = {
  waiting: { label: tr("Набор игроков"), tone: "accent" },
  ready_check: { label: tr("Проверка готовности"), tone: "warn", pulse: true },
  draft: { label: tr("Драфт"), tone: "accent", pulse: true },
  veto: { label: tr("Вето"), tone: "accent", pulse: true },
  server: { label: tr("Сервер"), tone: "warn" },
  live: { label: tr("Идёт игра"), tone: "live", pulse: true },
  finished: { label: tr("Матч окончен"), tone: "neutral" },
  closed: { label: tr("Закрыто"), tone: "neutral" },
};
