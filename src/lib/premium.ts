/** Подписка игрока: действует, пока premium_until в будущем. Срок ставит админ (оплата на сайте — позже). */

/** Сроки, которые админ выдаёт одной кнопкой */
export const PREMIUM_TERMS = [30, 90, 365] as const;
/** Пробный период — выдаётся тому, у кого подписки сейчас нет */
export const PREMIUM_TRIAL_DAYS = 3;
/** Больше этого за один раз не выдаём — защита от опечатки в поле «дней» */
export const PREMIUM_MAX_DAYS = 730;

export function isPremium(until: string | null | undefined, now = Date.now()) {
  return !!until && new Date(until).getTime() > now;
}

/** Сколько часов подписки осталось; null — подписки нет */
export function premiumHoursLeft(until: string | null | undefined, now = Date.now()) {
  return isPremium(until, now) ? (new Date(until!).getTime() - now) / 3_600_000 : null;
}

/** Новый срок: продление считается от конца действующей подписки, а не от сегодняшнего дня */
export function extendPremium(until: string | null | undefined, days: number, now = Date.now()) {
  const from = isPremium(until, now) ? new Date(until!).getTime() : now;
  return new Date(from + days * 86_400_000).toISOString();
}

/** Уровни подписки: порог — прожитые дни подписки */
export const PREMIUM_LEVELS = [
  { key: "subscriber", label: "Subscriber", days: 0, color: "var(--color-premium)" },
  { key: "gold", label: "Gold", days: 30, color: "#e9b949" },
  { key: "platinum", label: "Platinum", days: 90, color: "#8fc1e8" },
  { key: "diamond", label: "Diamond", days: 180, color: "#b08cff" },
  { key: "legend", label: "Legend", days: 365, color: "#ff7a45" },
] as const;
export type PremiumLevel = (typeof PREMIUM_LEVELS)[number];

/** Стаж в днях: выданные дни минус ещё не использованный остаток срока */
export function premiumTenure(days: number | null | undefined, until: string | null | undefined, now = Date.now()) {
  const left = isPremium(until, now) ? (new Date(until!).getTime() - now) / 86_400_000 : 0;
  return Math.max(0, Math.floor((days ?? 0) - left));
}

/** Сколько дней можно подарить другому игроку за один раз. Меньше недели нельзя: пробные три дня не дарятся */
export const PREMIUM_GIFT_DAYS = [7, 14, 30] as const;

/**
 * Оформление по уровню: с Gold рамка в лобби, ник и значок красятся в цвет уровня, а на значке — его название.
 * null — подписки нет или уровень начальный: остаётся обычный цвет подписки.
 */
export function premiumStyle(days: number | null | undefined, until: string | null | undefined, now = Date.now()): { color: string; label: string } | null {
  if (!isPremium(until, now)) return null;
  const { level } = premiumLevel(premiumTenure(days, until, now));
  return level.days > 0 ? { color: level.color, label: level.label } : null;
}

/** Уровень по стажу и следующий за ним (null — выше некуда) */
export function premiumLevel(tenure: number): { level: PremiumLevel; next: PremiumLevel | null } {
  let i = 0;
  for (let k = 0; k < PREMIUM_LEVELS.length; k++) if (tenure >= PREMIUM_LEVELS[k].days) i = k;
  return { level: PREMIUM_LEVELS[i], next: PREMIUM_LEVELS[i + 1] ?? null };
}
