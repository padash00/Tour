"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, BookOpen, Medal, ChevronRight, CircleHelp, Newspaper, Copy, Crosshair, Crown, Home, MessagesSquare, Search, Shield, Trophy, User, UserRound, Users, type LucideIcon, LifeBuoy, Menu as MenuIcon } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { BrandLogo } from "../brand";
import { Avatar, Timer, cn } from "@/components/ds";
import { useToast } from "../toast";
import { useViewer, type Activity } from "../viewer";
import { isActive, noChrome, type NavItem } from "./nav";
import { useNavSection } from "./section";
import { tr } from "@/lib/i18n/core";
import { useT } from "@/lib/i18n/client";
import { LangSwitch } from "../lang-switch";

/*
 * Каркас сайта: боковое меню слева (от 1024px) и нижняя панель на телефоне.
 * Вверху меню — «Мой матч»: самое срочное действие игрока (lib/activity.ts) — подключиться, ход в вето, check-in.
 */

type SideItem = NavItem & { hint: string; Icon: LucideIcon };

/** Разделы бокового меню: группы и короткое пояснение под каждым пунктом — понятно, куда ведёт */
export const GROUPS: { title: string; items: SideItem[] }[] = [
  {
    title: tr("Играть"),
    items: [
      { href: "/", label: tr("Главная"), hint: tr("что идёт сейчас"), match: ["/"], Icon: Home },
      { href: "/tournaments", label: tr("Турниры"), hint: tr("заявки, сетка, итоги"), match: ["/tournaments"], Icon: Trophy },
      { href: "/matches", label: tr("Матчи"), hint: tr("счёт и расписание"), match: ["/matches"], Icon: Crosshair },
      { href: "/lobbies", label: tr("Лобби"), hint: tr("сыграть без турнира"), match: ["/lobbies", "/lobby"], Icon: Users },
      { href: "/twenty", label: tr("Микс"), hint: tr("игры на банк и рейтинг"), match: ["/twenty"], Icon: Crown },
    ],
  },
  {
    title: tr("Сообщество"),
    items: [
      { href: "/stats", label: tr("Рейтинг"), hint: tr("лучшие игроки и статистика"), match: ["/stats"], Icon: BarChart3 },
      { href: "/ranking", label: tr("Рейтинг команд"), hint: tr("лучшие команды по турнирам"), match: ["/ranking"], Icon: Medal },
      { href: "/teams", label: tr("Команды"), hint: tr("составы и капитаны"), match: ["/teams", "/team", "/join"], Icon: Shield },
      { href: "/find", label: tr("Поиск команды"), hint: tr("найти тиммейтов"), match: ["/find"], Icon: Search },
      { href: "/chat", label: tr("Чат"), hint: tr("общение игроков"), match: ["/chat"], Icon: MessagesSquare },
      { href: "/players", label: tr("Игроки"), hint: tr("все игроки сайта"), match: ["/players"], Icon: UserRound },
    ],
  },
];

export const HELP = [
  { href: "/news", label: tr("Что нового"), Icon: Newspaper },
  { href: "/help", label: tr("Как это работает"), Icon: CircleHelp },
  { href: "/rules", label: tr("Правила и FAQ"), Icon: BookOpen },
  { href: "/support", label: tr("Поддержка"), Icon: LifeBuoy },
];

const navActive = (pathname: string, item: NavItem) => (item.href === "/" ? pathname === "/" : isActive(pathname, item));

/**
 * Комната лобби занимает всю ширину экрана: боковое меню там скрыто и открывается кнопкой в шапке поверх страницы.
 * Открыто ли меню — помним вместе с адресом страницы: переход по ссылке закрывает его сам.
 */
const wideRoom = (pathname: string) => /^\/lobby\/[^/]+/.test(pathname);
let menuOpenAt: string | null = null;
const menuSubs = new Set<() => void>();
const setMenuOpenAt = (pathname: string | null) => {
  menuOpenAt = pathname;
  menuSubs.forEach((f) => f());
};
const subscribeMenu = (f: () => void) => {
  menuSubs.add(f);
  return () => {
    menuSubs.delete(f);
  };
};
const useMenuOpen = (pathname: string) => useSyncExternalStore(subscribeMenu, () => menuOpenAt, () => null) === pathname;

/** Кнопка «меню сайта» в шапке — только там, где боковое меню скрыто */
export function SidebarToggle() {
  const pathname = usePathname();
  const t = useT();
  if (!wideRoom(pathname)) return null;
  return (
    <button type="button" onClick={() => setMenuOpenAt(pathname)} aria-label={t("Меню сайта")} title={t("Меню сайта")} className="hidden size-10 shrink-0 place-items-center rounded-control text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg lg:grid">
      <MenuIcon className="size-5" />
    </button>
  );
}

/** Отступ под боковое меню и нижнюю панель — только на страницах с оболочкой сайта */
export function ShellFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (noChrome(pathname)) return <>{children}</>;
  return <div className={cn("flex min-h-full flex-1 flex-col pb-[calc(68px+env(safe-area-inset-bottom,0px))] lg:pb-0", !wideRoom(pathname) && "lg:pl-[var(--sidebar-w)]")}>{children}</div>;
}

const TONE: Record<Activity["tone"], { box: string; dot: string }> = {
  live: { box: "bg-danger-dim text-live", dot: "bg-live" },
  ok: { box: "bg-ok-dim text-ok", dot: "bg-ok" },
  accent: { box: "bg-accent-dim text-accent", dot: "bg-accent" },
  warn: { box: "bg-warn-dim text-warn", dot: "bg-warn" },
};

/** «Мой матч»: срочное действие крупно — что случилось, до когда, кнопки «Открыть» и «Скопировать адрес» */
export function MyMatchCard({ activity, more }: { activity: Activity; more: number }) {
  const toast = useToast();
  const t = useT();
  const tone = TONE[activity.tone];
  return (
    <div className={cn("flex flex-col gap-2 rounded-surface p-3.5", tone.box)}>
      <span className="flex items-center gap-2 text-[12.5px] font-extrabold uppercase tracking-[0.04em]">
        <span className={cn("size-2 shrink-0 rounded-full", tone.dot, activity.priority <= 3 && "animate-pulse")} aria-hidden />
        {activity.label}
        {more > 0 && <span className="ml-auto rounded-full bg-ink/[0.08] px-1.5 text-[11px] text-fg-2">+{more}</span>}
      </span>
      <span className="text-[15px] font-semibold leading-snug text-fg">{activity.detail}</span>
      {activity.deadline && (
        <span className="text-meta text-fg-2">
          {t("Осталось")} <Timer deadline={activity.deadline} urgentAt={activity.priority === 4 ? 300 : 10} className="font-bold text-fg" />
        </span>
      )}
      <Link href={activity.href} className="mt-1 inline-flex h-11 items-center justify-center rounded-control bg-fg text-[15px] font-bold text-bg transition-opacity hover:opacity-90">
        {t("Открыть")}
      </Link>
      {activity.connect && (
        <button
          type="button"
          onClick={() =>
            navigator.clipboard.writeText(`connect ${activity.connect}`).then(
              () => toast.success(t("Скопировано: connect {addr} — вставьте в консоль CS2 (~)", { addr: activity.connect })),
              () => toast.error(t("Адрес сервера: {addr}", { addr: activity.connect })),
            )
          }
          className="inline-flex h-10 items-center justify-center gap-2 rounded-control bg-surface text-[14px] font-semibold text-fg shadow-[inset_0_0_0_1px_var(--color-line)]"
        >
          <Copy className="size-4" />
          {t("Скопировать адрес сервера")}
        </button>
      )}
    </div>
  );
}

/** Боковое меню (от 1024px): логотип · «Мой матч» · разделы · второстепенное · игрок или вход */
export function SiteSidebar() {
  const pathname = usePathname();
  const section = useNavSection();
  const { status, player, activity, moreActivity } = useViewer();
  const t = useT();
  const hidden = wideRoom(pathname);
  const open = useMenuOpen(pathname);
  if (noChrome(pathname)) return null;
  return (
    <>
    {hidden && open && <div className="fixed inset-0 z-40 hidden bg-bg/60 lg:block" onClick={() => setMenuOpenAt(null)} aria-hidden />}
    <aside className={cn("fixed inset-y-0 left-0 z-40 hidden w-[var(--sidebar-w)] flex-col gap-4 overflow-y-auto border-r border-line-subtle bg-shell px-3.5 py-4", hidden ? open && "shadow-[var(--shadow-pop)] lg:flex" : "lg:flex")} aria-label={t("Меню сайта")}>
      <Link href="/" className="mx-2 mb-1 mt-1 block w-fit rounded-control" aria-label={t("F16 Arena — главная")}>
        <BrandLogo height={30} />
      </Link>
      <LangSwitch className="mx-2 self-start" />

      {activity && <MyMatchCard activity={activity} more={moreActivity} />}

      {GROUPS.map((g) => (
        <nav key={g.title} className="flex flex-col gap-1.5" aria-label={t(g.title)}>
          <div className="px-4 pb-0.5 text-[11.5px] font-bold uppercase tracking-[0.08em] text-fg-4">{t(g.title)}</div>
          {g.items.map((item) => {
            const active = navActive(section ?? pathname, item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                title={t(item.hint)}
                className={cn(
                  // каждый пункт — «таблетка» светлее панели: видно, что это кнопка, ещё до наведения.
                  // Открытый раздел — зелёная обводка, зелёный текст и точка справа. Пояснение — в подсказке (title)
                  "flex items-center gap-3 rounded-full px-4 py-2 transition-[background-color,box-shadow,color] duration-[var(--dur-hover)]",
                  active ? "bg-accent-dim text-accent shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-pill text-fg hover:bg-ink/[0.14]",
                )}
              >
                <item.Icon className={cn("size-5 shrink-0", active ? "text-accent" : "text-fg-2")} />
                <span className={cn("min-w-0 flex-1 truncate text-[15px] leading-tight", active ? "font-bold" : "font-semibold")}>{t(item.label)}</span>
                {active && <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent" />}
              </Link>
            );
          })}
        </nav>
      ))}

      <div className="flex-1" />

      <div className="rounded-surface bg-surface-2 p-1.5">
        {HELP.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className="flex items-center gap-2.5 rounded-control px-2.5 py-2 text-[14px] font-semibold text-fg-2 transition-colors hover:bg-surface hover:text-fg">
            <Icon className="size-[18px] text-fg-3" />
            {t(label)}
            <ChevronRight className="ml-auto size-4 text-fg-4" />
          </Link>
        ))}
        <div className="flex flex-wrap gap-x-3 px-2.5 pb-1 pt-1.5 text-[12.5px] text-fg-3">
          <Link href="/about" className="hover:text-fg">
            {t("О платформе")}
          </Link>
          <Link href="/privacy" className="hover:text-fg">
            {t("Персональные данные")}
          </Link>
        </div>
      </div>

      {status === "loading" ? (
        <span aria-hidden className="h-[60px] rounded-surface bg-ink/[0.04]" />
      ) : player ? (
        <Link
          href="/me"
          aria-current={pathname === "/me" || pathname.startsWith("/me/") ? "page" : undefined}
          className="flex items-center gap-3 rounded-surface p-2.5 shadow-[inset_0_0_0_1px_var(--color-line)] transition-colors hover:bg-surface-2 aria-[current=page]:bg-accent-dim aria-[current=page]:shadow-none"
        >
          <Avatar src={player.avatar_url} name={player.nickname} size="md" className="!rounded-full" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-bold">{player.nickname}</span>
            <span className="block text-[12.5px] text-fg-3">{t("Профиль")}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-fg-4" />
        </Link>
      ) : null /* гостю кнопка входа — в шапке справа, рядом с переключателем темы */}
    </aside>
    </>
  );
}

/** Нижняя панель на телефоне: пять разделов крупно, с подписями */
export function MobileTabBar({ isNew = false }: { /** новая версия сайта: Микс вместо матчей турниров */ isNew?: boolean }) {
  const pathname = usePathname();
  const { player } = useViewer();
  const t = useT();
  if (noChrome(pathname)) return null;
  const items = [
    { href: "/", label: tr("Главная"), Icon: Home, active: pathname === "/" },
    ...(isNew ? [{ href: "/twenty", label: tr("Микс"), Icon: Crown, active: pathname.startsWith("/twenty") }] : []),
    { href: "/tournaments", label: tr("Турниры"), Icon: Trophy, active: pathname.startsWith("/tournaments") },
    ...(isNew ? [] : [{ href: "/matches", label: tr("Матчи"), Icon: Crosshair, active: pathname.startsWith("/matches") }]),
    { href: "/lobbies", label: tr("Лобби"), Icon: Users, active: pathname.startsWith("/lobb") },
    player
      ? { href: "/me", label: tr("Профиль"), Icon: User, active: pathname === "/me" || pathname.startsWith("/team") }
      : { href: `/login?next=${encodeURIComponent(pathname)}`, label: tr("Войти"), Icon: User, active: pathname === "/login" },
  ];
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line-subtle bg-shell/95 px-1 pb-[env(safe-area-inset-bottom,0px)] pt-1.5 backdrop-blur-xl lg:hidden"
      aria-label={t("Разделы")}
    >
      {items.map(({ href, label, Icon, active }) => (
        <Link
          key={label}
          href={href}
          aria-current={active ? "page" : undefined}
          className={cn("flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-control text-[12px] font-bold", active ? "text-accent" : "text-fg-3")}
        >
          <Icon className="size-6" />
          {t(label)}
        </Link>
      ))}
    </nav>
  );
}
