"use client";

import { ArrowLeft, Sparkles } from "lucide-react";
import { usePathname } from "next/navigation";
import { noChrome } from "@/components/shell/nav";
import { useT } from "@/lib/i18n/client";
import { UI_COOKIE } from "@/lib/ui-version";

/** Полоса вверху сайта: включить новую версию или вернуть прежнюю. Страница перезагружается — сервер сразу отдаёт нужный вид */
export function VersionBar({ isNew }: { isNew: boolean }) {
  const pathname = usePathname();
  const t = useT();
  if (noChrome(pathname)) return null;
  const toggle = () => {
    document.cookie = `${UI_COOKIE}=${isNew ? "old" : "new"}; path=/; max-age=31536000; samesite=lax`;
    window.location.reload();
  };
  return (
    <div className="nx-bar">
      <span>{isNew ? t("Вы смотрите новую версию сайта") : t("Готовим новую версию сайта")}</span>
      <button type="button" onClick={toggle}>
        {isNew ? <ArrowLeft className="size-4" /> : <Sparkles className="size-4" />}
        {isNew ? t("Вернуть прежнюю") : t("Посмотреть новую версию")}
      </button>
    </div>
  );
}
