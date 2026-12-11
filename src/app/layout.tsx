import type { Metadata, Viewport } from "next";
import { Exo_2, Golos_Text, Inter_Tight, JetBrains_Mono } from "next/font/google";
import localFont from "next/font/local";
import { SiteFooter, SiteHeader } from "@/components/site-header";
import { MobileTabBar, ShellFrame, SiteSidebar } from "@/components/shell/sidebar";
import { ToastProvider } from "@/components/toast";
import { RouteTransition } from "@/components/route-transition";
import { NavProgress } from "@/components/nav-progress";
import { ProfileNudge } from "@/components/profile/profile-nudge";
import { RulesAckModal } from "@/components/rules-gate";
import { TelegramChatGate } from "@/components/telegram-chat-gate";
import { Suspense } from "react";
import { SITE_URL } from "@/lib/site";
import { SITE_DESCRIPTION, SITE_KEYWORDS, SITE_NAME } from "@/lib/seo";
import { LangProvider } from "@/lib/i18n/client";
import { getLang } from "@/lib/i18n/server";
import { makeT } from "@/lib/i18n/core";
import { cookies } from "next/headers";
import { THEME_COOKIE, isTheme } from "@/lib/theme";
import { newUi } from "@/lib/ui-version-server";
import { PageMotion, SwitchReveal } from "@/components/next/page-motion";
import { VersionBar } from "@/components/next/version-bar";
import "./globals.css";
import "./ui-new.css";
import "./ui-new-shapes.css";
import "./ui-new-room.css";
import "./ui-new-games.css";
import "./ui-new-match.css";
import "./ui-new-cup.css";
import "./ui-new-tabs.css";
import "./ui-new-profile.css";
import "./ui-new-pages.css";
import "./ui-new-header.css";
import "./ui-new-cups.css";
import "./ui-new-draw.css";
import "./ui-new-info.css";
import "./ui-new-plays.css";
import "./ui-new-quick.css";
import "./ui-new-set.css";
import "./ui-new-team.css";
import "./ui-new-moments.css";
import "./ui-new-guard.css";

// Inter Tight — чёткий гротеск с кириллицей: весь интерфейс
const interTight = Inter_Tight({
  variable: "--font-inter-tight",
  subsets: ["latin", "cyrillic"],
  display: "swap",
});

// адреса серверов и коды
const jetbrains = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin", "cyrillic"],
  display: "swap",
});

// новая версия сайта (data-ui="new"): Exo 2 — заголовки, кнопки и ники, Golos — текст, Tektur — только цифры
// (у его букв «д» похожа на «g», а «S» на «5», поэтому в файле оставлены одни цифры, точка и двоеточие; лицензия OFL).
// заранее не грузим: в прежнем виде эти шрифты не нужны
const exo = Exo_2({
  variable: "--font-exo",
  subsets: ["latin", "cyrillic", "cyrillic-ext"],
  display: "swap",
  preload: false,
});
const digits = localFont({
  src: "./fonts/tektur-digits.woff2",
  variable: "--font-digits",
  weight: "400 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0030-0039, U+002E, U+003A" }],
});
const golos = Golos_Text({
  variable: "--font-golos",
  subsets: ["latin", "cyrillic", "cyrillic-ext"],
  display: "swap",
  preload: false,
});

// заголовок вкладки — на языке страницы; описания для поисковиков остаются русскими
export async function generateMetadata(): Promise<Metadata> {
  const t = makeT(await getLang());
  return { ...BASE_METADATA, title: { default: t("Турниры по CS2 в Усть-Каменогорске — F16 Arena"), template: "%s · F16 Arena" } };
}

const BASE_METADATA: Metadata = {
  metadataBase: new URL(SITE_URL),
  description: SITE_DESCRIPTION,
  keywords: SITE_KEYWORDS,
  applicationName: SITE_NAME,
  creator: SITE_NAME,
  publisher: SITE_NAME,
  category: "esports",
  openGraph: { type: "website", siteName: SITE_NAME, locale: "ru_RU", description: SITE_DESCRIPTION },
  twitter: { card: "summary_large_image" },
  // автоперевод браузера ломает React-страницы (insertBefore/removeChild); у сайта свой переключатель ҚАЗ/РУС
  other: { google: "notranslate" },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 } },
  // коды подтверждения Google Search Console и Яндекс.Вебмастера — переменные окружения в Vercel
  verification: {
    google: process.env.GOOGLE_SITE_VERIFICATION || undefined,
    yandex: process.env.YANDEX_VERIFICATION || undefined,
  },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  colorScheme: "light",
};

/** Обычный ES5 без зависимостей: должен выполниться даже там, где основной код сайта не запускается */
const OLD_BROWSER_NOTICE = `(function(){try{
var ok=window.CSS&&CSS.supports&&CSS.supports("color","color-mix(in srgb, red, blue)");
if(ok)return;
var d=document.createElement("div");
d.setAttribute("role","alert");
d.style.cssText="position:fixed;left:0;right:0;top:0;z-index:2147483647;background:#5f9a00;color:#fff;font:600 16px/1.4 -apple-system,system-ui,sans-serif;padding:14px 16px;text-align:center";
d.innerHTML="Ваш браузер устарел — сайт может работать неправильно.<br>Обновите iPhone: Настройки → Основные → Обновление ПО, или откройте сайт в Chrome.";
(document.body||document.documentElement).appendChild(d);
}catch(e){}})();`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const lang = await getLang();
  const t = makeT(lang);
  const themeCookie = (await cookies()).get(THEME_COOKIE)?.value;
  const theme = isTheme(themeCookie) ? themeCookie : "light";
  const isNew = await newUi();
  return (
    <html lang={lang} data-theme={theme} data-ui={isNew ? "new" : undefined} translate="no" className={`notranslate ${interTight.variable} ${jetbrains.variable} ${exo.variable} ${digits.variable} ${golos.variable} h-full`}>
      <body className="min-h-full flex flex-col">
        {/* Очень старый браузер (iOS < 16.2): стили сайта ему не по силам — сразу говорим, что делать */}
        <script dangerouslySetInnerHTML={{ __html: OLD_BROWSER_NOTICE }} />
        <LangProvider lang={lang}>
        <ToastProvider>
          <Suspense fallback={null}>
            <NavProgress />
          </Suspense>
          <a
            href="#main-content"
            className="fixed left-3 top-3 z-[200] -translate-y-20 rounded-control bg-accent px-4 py-2 text-[14px] font-semibold text-accent-ink shadow-[var(--shadow-pop)] transition-transform focus:translate-y-0"
          >
            {t("Перейти к содержимому")}
          </a>
          {/* в новой версии разделы — в строке шапки, бокового меню нет */}
          {!isNew && <SiteSidebar />}
          <ShellFrame>
            <VersionBar isNew={isNew} />
            <SwitchReveal />
            {isNew && <PageMotion />}
            <SiteHeader />
            <ProfileNudge />
            <RulesAckModal />
            <TelegramChatGate />
            {/* anim-in — только при первой загрузке: main не пересоздаётся ни при переходах, ни при живом обновлении */}
            <main id="main-content" tabIndex={-1} className="flex-1 anim-in">
              <RouteTransition off={isNew}>{children}</RouteTransition>
            </main>
            <SiteFooter />
          </ShellFrame>
          <MobileTabBar isNew={isNew} />
        </ToastProvider>
        </LangProvider>
      </body>
    </html>
  );
}
