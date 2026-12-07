"use client";

import { ChevronDown, LogOut, Mail, Settings, Shield, UserRound, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { Avatar, Menu } from "@/components/ds";
import { useT } from "@/lib/i18n/client";

type User = { nickname: string; avatar: string | null; steamId: string; dmUnread?: number; admin?: boolean };

/** Меню игрока новой версии: сам игрок сверху, четыре раздела плитками, пульт и выход. Уведомления рядом в шапке */
export function NextUserMenu({ user }: { user: User }) {
  const t = useT();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const tiles = [
    { href: "/team", label: t("Моя команда"), Icon: Users, count: 0 },
    { href: "/messages", label: t("Сообщения"), Icon: Mail, count: user.dmUnread ?? 0 },
    { href: `/players/${user.steamId}?tab=me`, label: t("Моя игра"), Icon: UserRound, count: 0 },
    { href: "/me/settings", label: t("Настройки"), Icon: Settings, count: 0 },
  ];
  return (
    <div className="hidden lg:block">
      {/* выход принимает только POST со своего сайта */}
      <form ref={form} action="/api/auth/logout" method="post" className="hidden" aria-hidden />
      <Menu
        label={t("Меню игрока")}
        trigger={
          <button type="button" className="flex h-11 items-center gap-2 rounded-full bg-pill pl-1 pr-2.5">
            <Avatar src={user.avatar} name={user.nickname} size="xs" className="!size-9 !rounded-full" />
            <span className="max-w-[130px] truncate text-[15px] font-semibold">{user.nickname}</span>
            <ChevronDown className="size-4 text-fg-3" />
          </button>
        }
      >
        <div className="nx-um">
          <button type="button" role="menuitem" className="nx-um-me" onClick={() => router.push(`/players/${user.steamId}`)}>
            {user.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element -- аватар игрока
              <img src={user.avatar.replace(/_medium\.jpg$/, "_full.jpg")} alt="" />
            ) : (
              <span>{user.nickname.slice(0, 1).toUpperCase()}</span>
            )}
            <span>
              <strong>{user.nickname}</strong>
              <small>{t("Открыть профиль")}</small>
            </span>
          </button>
          <div className="nx-um-tiles">
            {tiles.map(({ href, label, Icon, count }) => (
              <button key={href} type="button" role="menuitem" onClick={() => router.push(href)}>
                <Icon className="size-6" aria-hidden />
                {label}
                {count > 0 && <b>{count > 99 ? "99+" : count}</b>}
              </button>
            ))}
          </div>
          {user.admin && (
            <button type="button" role="menuitem" className="nx-um-admin" onClick={() => router.push("/admin")}>
              <Shield className="size-5" aria-hidden />
              {t("Пульт организатора")}
            </button>
          )}
          <button type="button" role="menuitem" className="nx-um-out" onClick={() => form.current?.requestSubmit()}>
            <LogOut className="size-4" aria-hidden />
            {t("Выйти")}
          </button>
        </div>
      </Menu>
    </div>
  );
}
