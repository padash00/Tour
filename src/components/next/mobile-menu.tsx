"use client";

import Link from "next/link";
import { BarChart3, Crosshair, Crown, Home, LogOut, Mail, Medal, Menu as MenuIcon, MessagesSquare, Newspaper, RotateCcw, Search, Settings, Shield, Trophy, User, Users, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Avatar, cn, useModal } from "@/components/ds";
import { SteamMark } from "@/components/ds/icons";
import { LangSwitch } from "@/components/lang-switch";
import type { UserInfo } from "@/components/nav-links";
import { isActive, type NavItem } from "@/components/shell/nav";
import { ThemeSwitch } from "@/components/theme-switch";
import { useT } from "@/lib/i18n/client";
import { tr } from "@/lib/i18n/core";

type Item = NavItem & { Icon: typeof Home };

/** Плитки разделов; «Микс» — первым и во всю ширину */
const TILES: Item[] = [
  { href: "/twenty", label: tr("Микс"), match: ["/twenty"], Icon: Crown },
  { href: "/", label: tr("Главная"), match: ["/"], Icon: Home },
  { href: "/lobbies", label: tr("Лобби"), match: ["/lobbies", "/lobby"], Icon: Users },
  { href: "/tournaments", label: tr("Турниры"), match: ["/tournaments"], Icon: Trophy },
  { href: "/matches", label: tr("Матчи"), match: ["/matches"], Icon: Crosshair },
  { href: "/moments", label: tr("Моменты"), match: ["/moments"], Icon: RotateCcw },
  { href: "/stats", label: tr("Рейтинг"), match: ["/stats", "/players"], Icon: BarChart3 },
  { href: "/teams", label: tr("Команды"), match: ["/teams", "/team"], Icon: Shield },
  { href: "/ranking", label: tr("Рейтинг команд"), match: ["/ranking"], Icon: Medal },
  { href: "/chat", label: tr("Чат"), match: ["/chat"], Icon: MessagesSquare },
  { href: "/news", label: tr("Новости"), match: ["/news"], Icon: Newspaper },
];
const MORE: [href: string, label: string][] = [
  ["/find", tr("Поиск команды")],
  ["/players", tr("Игроки")],
  ["/guard", tr("Античит F16 Guard")],
  ["/help", tr("Как это работает")],
  ["/rules", tr("Правила и FAQ")],
  ["/support", tr("Поддержка")],
  ["/tg", tr("Telegram-чат")],
  ["/about", tr("О платформе")],
  ["/privacy", tr("Персональные данные")],
];

/** Меню телефона в новой версии: чёрный экран целиком, профиль сверху, разделы крупными плитками */
export function NextMobileMenu({ user }: { user: UserInfo | null }) {
  const t = useT();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const panel = useModal(open, close);
  const search = () => {
    close();
    // поиск слушает Ctrl+K — открываем его тем же путём
    setTimeout(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true })), 0);
  };
  const mine: [href: string, label: string, Icon: typeof Home, count: number][] = user
    ? [
        [`/players/${user.steamId}`, t("Профиль"), User, 0],
        ["/messages", t("Сообщения"), Mail, user.dmUnread ?? 0],
        ["/team", t("Моя команда"), Users, 0],
        ["/me/settings", t("Настройки"), Settings, 0],
      ]
    : [];
  return (
    <div className="lg:hidden">
      <button type="button" onClick={() => setOpen(true)} className="nx-burger" aria-label={t("Меню")} aria-expanded={open} aria-haspopup="dialog">
        <MenuIcon className="size-6" />
      </button>
      {open &&
        createPortal(
          <div ref={panel} role="dialog" aria-modal="true" aria-label={t("Меню сайта")} className="nx-menu">
            <header>
              {/* eslint-disable-next-line @next/next/no-img-element -- логотип из папки сайта */}
              <img src="/brand/f16-arena-white.svg" alt="F16 Arena" />
              <button type="button" onClick={search} aria-label={t("Поиск")}>
                <Search className="size-6" />
              </button>
              <button type="button" onClick={close} aria-label={t("Закрыть меню")}>
                <X className="size-7" />
              </button>
            </header>

            {user ? (
              <section className="nx-menu-me">
                <Link href={`/players/${user.steamId}`} onClick={close}>
                  <Avatar src={user.avatar} name={user.nickname} size="lg" />
                  <span>
                    <strong>{user.nickname}</strong>
                    <small>{user.admin ? t("Администратор") : t("Игрок F16 Arena")}</small>
                  </span>
                </Link>
                <nav aria-label={t("Меню игрока")}>
                  {mine.map(([href, label, Icon, count]) => (
                    <Link key={href} href={href} onClick={close}>
                      <Icon className="size-5" />
                      {label}
                      {count > 0 && <b>{count > 99 ? "99+" : count}</b>}
                    </Link>
                  ))}
                </nav>
              </section>
            ) : (
              <Link href={`/login?next=${encodeURIComponent(pathname)}`} onClick={close} className="nx-menu-login">
                <SteamMark className="size-6" />
                {t("Войти через Steam")}
              </Link>
            )}

            <nav className="nx-menu-tiles" aria-label={t("Основное меню")}>
              {TILES.map((x) => {
                const active = x.href === "/" ? pathname === "/" : isActive(pathname, x);
                return (
                  <Link key={x.href} href={x.href} onClick={close} aria-current={active ? "page" : undefined} className={cn(active && "on")}>
                    <x.Icon aria-hidden />
                    {t(x.label)}
                  </Link>
                );
              })}
            </nav>

            <nav className="nx-menu-more" aria-label={t("Помощь")}>
              {MORE.map(([href, label]) => (
                <Link key={href} href={href} onClick={close}>
                  {t(label)}
                </Link>
              ))}
              {user?.admin && (
                <Link href="/admin" onClick={close}>
                  {t("Пульт организатора")}
                </Link>
              )}
            </nav>

            <footer>
              <LangSwitch />
              <ThemeSwitch />
              {user && (
                <form action="/api/auth/logout" method="post">
                  <button type="submit">
                    <LogOut className="size-5" /> {t("Выйти")}
                  </button>
                </form>
              )}
            </footer>
          </div>,
          document.body,
        )}
    </div>
  );
}
