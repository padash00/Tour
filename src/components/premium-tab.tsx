import { PlusView } from "@/components/next/settings";
import { newUi } from "@/lib/ui-version-server";
import { Clapperboard, Gem, Gift, Map as MapIcon, Palette, Sparkles } from "lucide-react";
import { PremiumGift } from "@/components/premium-gift";
import { Section } from "@/components/ds";
import { getT } from "@/lib/i18n/server";
import { PREMIUM_LEVELS, isPremium, premiumHoursLeft, premiumLevel, premiumTenure } from "@/lib/premium";

/** «Подписка» — вкладка в собственном профиле: действует ли она, что даёт и как оформить. Оплаты на сайте пока нет. */
export async function PremiumTab({ until, days = 0, giftTo }: { until: string | null; days?: number; /** кому подарить — подставляется в форму (переход из профиля игрока) */ giftTo?: string }) {
  const t = await getT();
  const on = isPremium(until);
  const tenure = premiumTenure(days, until);
  const { level, next } = premiumLevel(tenure);
  const span = next ? next.days - level.days : 1;
  const done = next ? Math.min(100, Math.round((100 * (tenure - level.days)) / span)) : 100;
  const date = (iso: string) => new Date(iso).toLocaleDateString(t.lang === "kk" ? "kk-KZ" : "ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Almaty" });
  const perks = [
    { icon: <Clapperboard className="size-5" aria-hidden />, title: t("Все ваши хайлайты"), text: t("Каждый клип открыт вам и всем, кому вы отправите ссылку. Без подписки хайлайты закрыты.") },
    { icon: <MapIcon className="size-5" aria-hidden />, title: t("Разбор своей игры"), text: t("2D-повтор каждого раунда, сравнение с топами и ИИ-тренер — по каждой карте, которую вы сыграли на серверах клуба.") },
    { icon: <Sparkles className="size-5" aria-hidden />, title: t("Значок в лобби и профиле"), text: t("Цветной ник, кольцо вокруг аватара, плашка PLUS и рамка в лобби.") },
    { icon: <Palette className="size-5" aria-hidden />, title: t("Цвет своего уровня"), text: t("С уровня Gold рамка в лобби, ник в чате и значок красятся в цвет уровня, а на значке — его название.") },
    { icon: <Gift className="size-5" aria-hidden />, title: t("Подарок другу"), text: t("Дни своей подписки можно подарить другому игроку — от недели.") },
  ];
  const daysLeft = Math.floor((premiumHoursLeft(until) ?? 0) / 24);
  if (await newUi()) {
    return (
      <PlusView
        t={t}
        on={on}
        title={on ? t("Активна до {date}", { date: date(until!) }) : until ? t("Закончилась {date}", { date: date(until) }) : t("Не оформлена")}
        how={on ? [t("Продлить подписку можно у администратора клуба — новый срок прибавится к текущему.")] : [t("Подойдите к администратору клуба F16 Arena или напишите ему."), t("Оплатите подписку и назовите свой ник на сайте."), t("Администратор включит подписку — она заработает сразу, обновите страницу.")]}
        level={level}
        next={next ?? null}
        tenure={tenure}
        done={done}
        perks={perks}
        gift={on ? <PremiumGift daysLeft={daysLeft} to={giftTo} /> : null}
      />
    );
  }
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
      <Section title={t("Уровень подписки")} description={t("Уровень растёт от стажа: считаются дни, когда подписка действовала. Перерыв стаж не сбрасывает.")}>
        <div className="rounded-surface bg-surface p-5 shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-[20px] font-extrabold" style={{ color: level.color }}>{level.label}</div>
            <div className="num text-[14px] text-fg-2">
              {next ? t("{n} из {m} дней до {level}", { n: tenure, m: next.days, level: next.label }) : t("{n} дней стажа — высший уровень", { n: tenure })}
            </div>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-ink/[0.08]">
            <div className="h-full rounded-full" style={{ width: `${done}%`, background: level.color }} />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {PREMIUM_LEVELS.map((l) => {
              const got = tenure >= l.days && (on || tenure > 0);
              return (
                <div key={l.key} className={`rounded-control border px-3 py-2 ${l.key === level.key ? "bg-ink/[0.06]" : "bg-bg/60"} ${got ? "" : "opacity-55"}`} style={{ borderColor: l.key === level.key ? l.color : "var(--color-line-subtle)" }}>
                  <div className="flex items-center gap-1.5 text-[14px] font-bold" style={{ color: l.color }}>
                    <Gem className="size-3.5" aria-hidden />
                    {l.label}
                  </div>
                  <div className="num mt-0.5 text-[12px] text-fg-3">{l.days === 0 ? t("с первого дня") : t("от {n} дней", { n: l.days })}</div>
                </div>
              );
            })}
          </div>
        </div>
      </Section>
      <Section title={on ? t("Что вам открыто") : t("Что даёт подписка")}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {perks.map((p) => (
            <div key={p.title} className="rounded-surface bg-surface p-4 shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
              <span className="grid size-10 place-items-center rounded-full bg-premium/[0.14] text-premium">{p.icon}</span>
              <div className="mt-3 text-[16px] font-bold text-fg">{p.title}</div>
              <p className="mt-1 text-[14px] leading-relaxed text-fg-2">{p.text}</p>
            </div>
          ))}
        </div>
      </Section>
      {on && (
        <Section title={t("Подарить подписку")} description={t("Дни берутся из вашего срока: у вас он уменьшится, у друга — прибавится. Ваш уровень при этом не падает.")}>
          <div className="rounded-surface bg-surface p-5 shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
            <PremiumGift daysLeft={daysLeft} to={giftTo} />
          </div>
        </Section>
      )}
    </div>
  );
}
