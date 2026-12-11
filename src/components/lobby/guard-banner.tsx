"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ds";
import { useT } from "@/lib/i18n/client";

export const REASON: Record<string, string> = {
  offline: "F16 Guard не запущен",
  logged_out: "Войдите в F16 Guard своим аккаунтом",
  no_steam: "Запустите Steam — Guard проверяет аккаунт",
  wrong_steam: "В Steam другой аккаунт, не тот, что в Guard",
  banned: "Компьютер заблокирован античитом",
  outdated: "F16 Guard устарел — скачайте новую версию",
  tampered: "F16 Guard на вашем компьютере изменён — скачайте его заново",
  insecure: "Включите защиту Windows, которую требует античит (Secure Boot, TPM, «Целостность памяти»)",
};

/**
 * Лобби с античитом, как у FACEIT: сначала F16 Guard, потом игра. Пока Guard не работает — плашка, и сайт не даёт
 * занять место и нажать «Готов». Состояние перепроверяется каждые 3 секунды: запустил Guard — плашка исчезает сама.
 */
export function GuardBanner({ required }: { required: boolean }) {
  const t = useT();
  const [state, setState] = useState<{ ok: boolean; reason: string } | null>(null);
  useEffect(() => {
    if (!required) return;
    let alive = true;
    const check = () =>
      fetch("/api/guard/me", { cache: "no-store" })
        .then((r) => r.json())
        .then((s) => alive && setState(s))
        .catch(() => {});
    check();
    const id = setInterval(check, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [required]);
  if (!required || !state || state.reason === "anon") return null;
  if (state.ok)
    return (
      <p className="flex items-center gap-2 text-[14px] font-semibold text-ok">
        <ShieldCheck className="size-4" aria-hidden />
        {t("F16 Guard работает — можно играть")}
      </p>
    );
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-surface border border-danger/40 bg-danger/10 p-4" role="alert">
      <ShieldAlert className="size-8 shrink-0 text-danger" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[16px] font-bold text-fg">{t("В этом лобби включён античит")}</p>
        <p className="text-[14px] text-fg-2">
          {t(REASON[state.reason] ?? "F16 Guard не запущен")}. {t("Без него нельзя занять место в команде и нажать «Готов».")}
        </p>
      </div>
      <a href="/guard" className={buttonClass("primary", "md")}>
        {t("Скачать F16 Guard")}
      </a>
    </section>
  );
}
