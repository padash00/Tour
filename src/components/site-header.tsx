import Link from "next/link";
import { BrandLogo } from "./brand";
import { HeaderUser } from "./header-user";
import { HeaderShell, PublicOnly } from "./nav-links";
import { SECONDARY_NAV } from "./shell/nav";
import { MobileActivityBar } from "./shell/activity";
import { SidebarToggle } from "./shell/sidebar";
import { getT } from "@/lib/i18n/server";
import { newUi } from "@/lib/ui-version-server";
import { getMapImages } from "@/lib/settings";
import { TopNav } from "./next/top-nav";

/** Логотип-ссылка на главную: утверждённый горизонтальный логотип */
export async function Logo({ height = 30 }: { height?: number }) {
  const t = await getT();
  return (
    <Link href="/" className="flex shrink-0 items-center rounded-control" aria-label={t("F16 Arena — главная")}>
      <BrandLogo height={height} priority />
    </Link>
  );
}

/**
 * Верхняя строка (64 px, --header-h): поиск · уведомления · профиль. Разделы — в боковом меню (shell/sidebar),
 * на телефоне — в нижней панели; там же в строке логотип.
 * Одинакова для всех (страницы кэшируются CDN) — персональная правая часть подгружается на клиенте.
 */
export async function SiteHeader() {
  const isNew = await newUi();
  return (
    <HeaderShell>
      <div className="nx-wrap flex h-[var(--header-h)] w-full items-center gap-3 px-4 sm:px-6 lg:px-8">
        <span className={isNew ? undefined : "lg:hidden"}>
          <Logo height={26} />
        </span>
        {isNew ? <TopNav images={await getMapImages()} /> : <SidebarToggle />}
        <HeaderUser isNew={isNew} />
      </div>
      {/* на телефоне срочное действие — отдельной строкой под шапкой (на десктопе — внутри шапки) */}
      <MobileActivityBar />
    </HeaderShell>
  );
}

/** Подвал: одна строка — логотип, кто мы, год и второстепенные ссылки (разделы — в боковом меню и нижней панели) */
export async function SiteFooter() {
  const t = await getT();
  return (
    <PublicOnly>
      <footer className="mt-12 border-t border-line-subtle bg-shell">
        <div className="nx-wrap flex flex-col gap-4 px-4 py-6 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Logo height={22} />
            <span className="text-meta text-fg-3">{t("Турниры и лобби по CS2 на серверах клуба F16 Arena")} · © {new Date().getFullYear()}</span>
            <Link href="/teamspeak" className="inline-flex items-center gap-2 text-meta text-fg-3 transition-colors hover:text-fg">
              {t("Голосовая связь")}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/teamspeak.svg" alt="TeamSpeak" width={74} height={20} className="h-5 w-auto [[data-theme=dark]_&]:brightness-0 [[data-theme=dark]_&]:invert" />
            </Link>
          </div>
          <nav aria-label={t("Помощь")} className="flex flex-wrap gap-x-5 gap-y-1">
            {SECONDARY_NAV.map((i) => (
              <Link key={i.href} href={i.href} className="inline-flex min-h-9 items-center text-[14px] text-fg-3 transition-colors hover:text-fg">
                {t(i.label)}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </PublicOnly>
  );
}
