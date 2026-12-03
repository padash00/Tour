import { Clapperboard, Gem, Map as MapIcon, Sparkles } from "lucide-react";
import { Section } from "@/components/ds";
import { getT } from "@/lib/i18n/server";
import { isPremium } from "@/lib/premium";

/** «Подписка» — вкладка в собственном профиле: действует ли она, что даёт и как оформить. Оплаты на сайте пока нет. */
export async function PremiumTab({ until }: { until: string | null }) {
  const t = await getT();
  const on = isPremium(until);
  const date = (iso: string) => new Date(iso).toLocaleDateString(t.lang === "kk" ? "kk-KZ" : "ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Almaty" });
  const perks = [
    { icon: <Clapperboard className="size-5" aria-hidden />, title: t("Все ваши хайлайты"), text: t("Каждый клип открыт вам и всем, кому вы отправите ссылку. Без подписки открыт один хайлайт в неделю.") },
    { icon: <MapIcon className="size-5" aria-hidden />, title: t("Разбор своей игры"), text: t("2D-повтор каждого раунда, сравнение с топами и ИИ-тренер — по каждой карте, которую вы сыграли на серверах клуба.") },
    { icon: <Sparkles className="size-5" aria-hidden />, title: t("Значок в лобби и профиле"), text: t("Золотой ник, значок подписчика и выделенная строка в лобби.") },
  ];
  return (
    <div className="space-y-6">
      <div className="rounded-surface border border-premium/40 bg-gradient-to-r from-premium/[0.16] via-premium/[0.05] to-transparent p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-premium/[0.18] text-premium">
            <Gem className="size-6" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="text-micro font-semibold uppercase tracking-[0.14em] text-premium">{t("Подписка F16")}</div>
            <div className="text-[22px] font-bold leading-tight text-fg">
              {on ? t("Активна до {date}", { date: date(until!) }) : until ? t("Закончилась {date}", { date: date(until) }) : t("Не оформлена")}
            </div>
          </div>
        </div>
        {!on && (
          <div className="mt-4 text-[15px] leading-relaxed text-fg-2">
            <div className="font-semibold text-fg">{t("Как оформить")}</div>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              <li>{t("Подойдите к администратору клуба F16 Arena или напишите ему.")}</li>
              <li>{t("Оплатите подписку и назовите свой ник на сайте.")}</li>
              <li>{t("Администратор включит подписку — она заработает сразу, обновите страницу.")}</li>
            </ol>
          </div>
        )}
        {on && <p className="mt-3 text-[15px] text-fg-2">{t("Продлить подписку можно у администратора клуба — новый срок прибавится к текущему.")}</p>}
      </div>
      <Section title={on ? t("Что вам открыто") : t("Что даёт подписка")}>
        <div className="grid gap-3 sm:grid-cols-3">
          {perks.map((p) => (
            <div key={p.title} className="rounded-surface bg-surface p-4 shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
              <span className="grid size-10 place-items-center rounded-full bg-premium/[0.14] text-premium">{p.icon}</span>
              <div className="mt-3 text-[16px] font-bold text-fg">{p.title}</div>
              <p className="mt-1 text-[14px] leading-relaxed text-fg-2">{p.text}</p>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
