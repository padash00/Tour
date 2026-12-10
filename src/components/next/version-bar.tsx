"use client";

import { ArrowLeft, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LangSwitch } from "@/components/lang-switch";
import { noChrome } from "@/components/shell/nav";
import { ThemeSwitch } from "@/components/theme-switch";
import { useT } from "@/lib/i18n/client";
import { switchVersion } from "./page-motion";
import { UI_COOKIE } from "@/lib/ui-version";

/** Полоса вверху сайта: вернуть прежний вид или снова открыть новый; в новой здесь же язык и тема. Страница перезагружается — сервер сразу отдаёт нужный вид */
export function VersionBar({ isNew }: { isNew: boolean }) {
  const pathname = usePathname();
  const t = useT();
  if (noChrome(pathname)) return null;
  const toggle = () => {
    document.cookie = `${UI_COOKIE}=${isNew ? "old" : "new"}; path=/; max-age=31536000; samesite=lax`;
    void switchVersion();
  };
  return (
    <div className="nx-bar">
      <span>{isNew ? t("Новый вид сайта") : t("Вы смотрите прежний вид сайта")}</span>
      <button type="button" onClick={toggle}>
        {isNew ? <ArrowLeft className="size-4" /> : <Sparkles className="size-4" />}
        {isNew ? t("Вернуть прежний") : t("Открыть новый")}
      </button>
      {isNew && (
        <div className="nx-bar-tools">
          <Link href="/news">{t("Что нового")}</Link>
          <Link href="/guard">{t("Античит")}</Link>
          <Link href="/help">{t("Как это работает")}</Link>
          <Link href="/tg">Telegram</Link>
          <LangSwitch />
          <ThemeSwitch />
        </div>
      )}
    </div>
  );
}
