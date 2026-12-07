"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brush, Gem, IdCard, Link2, UserRound } from "lucide-react";
import { cn } from "@/components/ds";
import { useT } from "@/lib/i18n/client";

/** Разделы настроек игрока — слева на большом экране, лентой сверху на телефоне */
export function SettingsNav({ isNew = false }: { isNew?: boolean }) {
  const t = useT();
  const path = usePathname();
  const items = [
    { href: "/me/settings", label: t("Профиль"), hint: t("ник и аватар"), icon: UserRound },
    { href: "/me/profile", label: t("Анкета"), hint: t("данные для турниров и связь"), icon: IdCard },
    { href: "/me/settings/premium", label: t("Подписка"), hint: t("что даёт и как оформить"), icon: Gem },
    { href: "/me/settings/links", label: t("Привязки"), hint: "Steam, FACEIT, Telegram, TeamSpeak", icon: Link2 },
    { href: "/me/skins", label: t("Скины"), hint: t("оружие, ножи, перчатки"), icon: Brush },
  ];
  if (isNew) {
    return (
      <nav className="ds-tabs" aria-label={t("Настройки")}>
        <div className="flex overflow-x-auto">
          {items.map((i) => (
            <Link key={i.href} href={i.href} aria-current={path === i.href ? "page" : undefined} className="flex shrink-0 items-center gap-2.5 text-fg-2">
              <i.icon className="size-[18px]" aria-hidden />
              {i.label}
            </Link>
          ))}
        </div>
      </nav>
    );
  }
  return (
    <nav aria-label={t("Настройки")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0 lg:pb-0">
      {items.map((i) => {
        const active = path === i.href;
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-3 rounded-control px-3 py-2.5 transition-colors duration-[var(--dur-hover)]",
              active ? "bg-accent-dim text-fg shadow-[inset_3px_0_0_0_var(--color-accent)]" : "text-fg-2 hover:bg-ink/[0.06] hover:text-fg",
            )}
          >
            <i.icon className={cn("size-5 shrink-0", active ? "text-accent" : "text-fg-3")} aria-hidden />
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold leading-tight">{i.label}</span>
              <span className="hidden text-micro text-fg-3 lg:block">{i.hint}</span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
