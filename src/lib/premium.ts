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

/** Новый срок: продление считается от конца действующей подписки, а не от сегодняшнего дня */
export function extendPremium(until: string | null | undefined, days: number, now = Date.now()) {
  const from = isPremium(until, now) ? new Date(until!).getTime() : now;
  return new Date(from + days * 86_400_000).toISOString();
}
