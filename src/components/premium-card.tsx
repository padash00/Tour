import Link from "next/link";
import { Gem } from "lucide-react";
import { getT } from "@/lib/i18n/server";
import { isPremium } from "@/lib/premium";

/** Плашка подписки в собственном профиле: действует ли она и что даёт. Оплаты на сайте пока нет. */
export async function PremiumCard({ until, href }: { until: string | null; href: string }) {
  const t = await getT();
  const on = isPremium(until);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-surface border border-premium/40 bg-gradient-to-r from-premium/[0.14] via-premium/[0.05] to-transparent px-5 py-4">
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-premium/[0.18] text-premium">
        <Gem className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 basis-64">
        <div className="text-[16px] font-bold text-fg">
          {on
            ? t("Подписка F16 действует до {date}", { date: new Date(until!).toLocaleDateString(t.lang === "kk" ? "kk-KZ" : "ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Almaty" }) })
            : t("Подписка F16")}
        </div>
        <p className="mt-0.5 text-[14px] leading-relaxed text-fg-2">
          {on
            ? t("Открыты все ваши хайлайты и разбор каждой вашей игры, в лобби у вас значок подписчика.")
            : t("Все ваши хайлайты, разбор каждой вашей игры с 2D-повтором и значок в лобби. Оформить можно у администратора клуба.")}
        </p>
      </div>
      <Link href={href} scroll={false} className="inline-flex h-10 shrink-0 items-center rounded-control bg-premium/[0.18] px-4 text-[14px] font-semibold text-premium hover:bg-premium/[0.28]">
        {on ? t("Что открыто") : t("Как оформить")}
      </Link>
    </div>
  );
}
