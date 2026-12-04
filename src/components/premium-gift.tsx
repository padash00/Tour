"use client";

import { giftPremium } from "@/app/actions/premium";
import { ActionForm, SubmitButton } from "@/components/forms";
import { useT } from "@/lib/i18n/client";
import { PREMIUM_GIFT_DAYS } from "@/lib/premium";

/** Подарок подписки: кому (ник или ссылка на профиль) и сколько дней из своего срока. daysLeft — сколько целых дней осталось у дарителя */
export function PremiumGift({ daysLeft, to }: { daysLeft: number; to?: string }) {
  const t = useT();
  const options = PREMIUM_GIFT_DAYS.filter((d) => d <= daysLeft);
  if (!options.length) {
    return <p className="text-[14.5px] text-fg-3">{t("Подарить можно от {n} дней. У вас осталось меньше — продлите подписку, и подарок станет доступен.", { n: PREMIUM_GIFT_DAYS[0] })}</p>;
  }
  return (
    <ActionForm action={giftPremium} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
      <label className="grid gap-1.5">
        <span className="text-[13.5px] font-semibold text-fg-2">{t("Кому — ник или ссылка на профиль")}</span>
        <input name="to" required maxLength={120} defaultValue={to ?? ""} placeholder={t("Например: OLZHAS777")} className="h-11 rounded-control border border-line bg-surface-3 px-3 text-[15px] text-fg outline-none focus:border-accent" />
      </label>
      <label className="grid gap-1.5">
        <span className="text-[13.5px] font-semibold text-fg-2">{t("Сколько дней")}</span>
        <select name="days" defaultValue={options[0]} className="h-11 rounded-control border border-line bg-surface-3 px-3 text-[15px] text-fg">
          {options.map((d) => (
            <option key={d} value={d}>
              {t("{n} дней", { n: d })}
            </option>
          ))}
        </select>
      </label>
      <SubmitButton confirm={t("Подарить дни своей подписки? У вас срок уменьшится на столько же, вернуть подарок нельзя.")}>{t("Подарить")}</SubmitButton>
    </ActionForm>
  );
}
