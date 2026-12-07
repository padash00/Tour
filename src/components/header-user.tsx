"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ds";
import { SteamMark } from "@/components/ds/icons";
import { ActivityAnnouncer, GlobalActivity } from "./shell/activity";
import { SearchTrigger } from "./shell/search";
import { MessagesIcon, MobileMenu, NotificationsBell, UserMenu } from "./nav-links";
import { ViewerSync, useViewer } from "./viewer";
import { LangSwitch } from "./lang-switch";
import { ThemeSwitch } from "./theme-switch";
import { useT } from "@/lib/i18n/client";
import { ClipToast } from "./clips/clips";
import { NextMobileMenu } from "./next/mobile-menu";
import { NotificationsButton } from "./next/notifications-panel";
import { NextUserMenu } from "./next/user-menu";

/**
 * Правая часть шапки: поиск · глобальная активность · уведомления · профиль (на телефоне — меню).
 * Зависит от того, кто смотрит, поэтому рисуется на клиенте (страница — из кэша CDN).
 */
export function HeaderUser({ isNew = false }: { /** новая версия: уведомления панелью, а не страницей */ isNew?: boolean }) {
  const { status, player, unread, dmUnread } = useViewer();
  const pathname = usePathname();
  const t = useT();
  const user = player ? { nickname: player.nickname, avatar: player.avatar_url, steamId: player.steam_id, unread, dmUnread, admin: player.isAdmin } : null;

  return (
    <div className={cn("ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2", isNew && "nx-right")}>
      <ViewerSync />
      <ClipToast />
      <ActivityAnnouncer />
      <GlobalActivity />
      <SearchTrigger />
      <LangSwitch className="lg:hidden" />
      {/* в новой версии на компьютере тема — в верхней строке */}
      <ThemeSwitch className={isNew ? "lg:hidden" : undefined} />
      {status === "loading" ? (
        // место под профиль того же размера — без прыжка вёрстки
        <span aria-hidden className="hidden h-10 w-[150px] rounded-control bg-ink/[0.04] lg:block" />
      ) : user ? (
        <>
          <MessagesIcon unread={dmUnread} />
          {isNew ? <NotificationsButton unread={unread} /> : <NotificationsBell unread={unread} />}
          {isNew ? <NextUserMenu user={user} /> : <UserMenu user={user} />}
        </>
      ) : (
        <Link
          href={`/login?next=${encodeURIComponent(pathname)}`}
          className="hidden h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-control bg-fg px-3.5 text-[14px] font-bold text-bg transition-opacity duration-[var(--dur-hover)] hover:opacity-90 sm:inline-flex"
        >
          <SteamMark className="size-4" />
          {t("Войти через Steam")}
        </Link>
      )}
      {isNew ? <NextMobileMenu user={user} /> : <MobileMenu user={user} />}
    </div>
  );
}
