"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActive, type NavItem } from "@/components/shell/nav";
import { useNavSection } from "@/components/shell/section";
import { useT } from "@/lib/i18n/client";
import { tr } from "@/lib/i18n/core";

/** Разделы новой версии — в строке шапки. Микс первым: это главное, во что играют в клубе */
const ITEMS: NavItem[] = [
  { href: "/", label: tr("Главная"), match: ["/"] },
  { href: "/quick", label: tr("Быстрая игра"), match: ["/quick"] },
  { href: "/twenty", label: tr("Микс"), match: ["/twenty"] },
  { href: "/lobbies", label: tr("Лобби"), match: ["/lobbies", "/lobby"] },
  { href: "/tournaments", label: tr("Турниры"), match: ["/tournaments"] },
  { href: "/matches", label: tr("Матчи"), match: ["/matches"] },
  { href: "/moments", label: tr("Моменты"), match: ["/moments"] },
  { href: "/stats", label: tr("Рейтинг"), match: ["/stats", "/players", "/ranking"] },
  { href: "/teams", label: tr("Команды"), match: ["/teams", "/team", "/find", "/join"] },
  { href: "/news", label: tr("Новости"), match: ["/news"] },
];

export function TopNav() {
  const pathname = usePathname();
  const section = useNavSection() ?? pathname;
  const t = useT();
  return (
      <nav className="nx-nav" aria-label={t("Основное меню")}>
        {ITEMS.map((item) => {
          const active = item.href === "/" ? section === "/" : isActive(section, item);
          return (
            <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined}>
              {t(item.label)}
            </Link>
          );
        })}
      </nav>
  );
}
