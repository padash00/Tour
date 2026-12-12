"use client";

import { ChevronRight, UserRound } from "lucide-react";
import { useState, useTransition } from "react";
import { guardLoginAction, guardOtherAccountAction } from "@/app/actions/guard";
import { useT } from "@/lib/i18n/client";

/** Карточка входа в F16 Guard, как у клиента FACEIT: «Продолжить как …» или «Войти с другого аккаунта» */
export function GuardLogin({ code, valid, player, texts }: { code: string; valid: boolean; player: { nickname: string; avatar: string | null }; texts: { title: string; expired: string } }) {
  const t = useT();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(valid ? null : texts.expired);
  const [busy, start] = useTransition();
  return (
    <section className="w-full max-w-[520px] overflow-hidden rounded-surface border border-line-subtle bg-surface">
      <header className="flex items-center gap-3 bg-[#0f1012] px-6 py-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- логотип */}
        <img src="/brand/f16-arena-white.svg" alt="F16 Arena" className="h-5" />
        <span className="bg-[#ff6a13] px-4 py-1 text-[14px] font-extrabold uppercase tracking-wider text-[#111] [clip-path:polygon(8px_0,100%_0,calc(100%-8px)_100%,0_100%)]">Guard</span>
      </header>
      <div className="flex flex-col gap-3 p-6">
        <h1 className="text-center text-[22px] font-extrabold text-fg">{done ? t("Готово") : texts.title}</h1>
        {done ? (
          <p className="text-center text-[15px] text-fg-2">{t("F16 Guard вошёл в аккаунт {name}. Окно Guard откроется само — эту вкладку можно закрыть.", { name: player.nickname })}</p>
        ) : (
          <>
            {error && <p className="rounded-control bg-danger/10 px-3 py-2 text-center text-[14px] text-danger">{error}</p>}
            <button
              type="button"
              disabled={busy || !valid}
              onClick={() =>
                start(async () => {
                  const r = await guardLoginAction(code);
                  if ("error" in r) setError(r.error);
                  else setDone(true);
                })
              }
              className="flex items-center gap-3 rounded-control border border-line-subtle bg-bg px-3 py-3 text-left transition-colors hover:border-[#ff6a13] disabled:opacity-50"
            >
              {player.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                <img src={player.avatar} alt="" className="size-11 rounded-full" />
              ) : (
                <span className="grid size-11 place-items-center rounded-full bg-[#0f1012] font-bold text-white">{player.nickname.slice(0, 1).toUpperCase()}</span>
              )}
              <span className="flex-1 text-[16px] font-bold text-fg">{t("Продолжить как {name}", { name: player.nickname })}</span>
              <ChevronRight aria-hidden className="size-5 text-fg-3" />
            </button>
            <button
              type="button"
              disabled={busy || !valid}
              onClick={() => start(() => guardOtherAccountAction(code))}
              className="flex items-center gap-3 rounded-control border border-line-subtle bg-bg px-3 py-3 text-left transition-colors hover:border-fg-3 disabled:opacity-50"
            >
              <span className="grid size-11 place-items-center rounded-full bg-line-subtle text-fg-3">
                <UserRound aria-hidden className="size-5" />
              </span>
              <span className="flex-1 text-[16px] font-bold text-fg">{t("Войти с другого аккаунта")}</span>
              <ChevronRight aria-hidden className="size-5 text-fg-3" />
            </button>
          </>
        )}
      </div>
    </section>
  );
}
