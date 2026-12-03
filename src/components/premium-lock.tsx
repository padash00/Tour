import { Gem } from "lucide-react";

/** Заглушка на месте разбора игры для игрока без подписки: что это и как получить. Оплаты на сайте пока нет. */
export function PremiumLock() {
  return (
    <div className="mx-auto mt-6 max-w-xl rounded-surface border border-premium/40 bg-premium/[0.06] p-6 text-center sm:p-8">
      <span className="mx-auto grid size-12 place-items-center rounded-full bg-premium/[0.16] text-premium">
        <Gem className="size-6" aria-hidden />
      </span>
      <h2 className="mt-4 text-[20px] font-extrabold text-fg">Разбор своей игры — по подписке</h2>
      <p className="mt-2 text-[15px] leading-relaxed text-fg-2">
        С подпиской F16 открывается разбор каждой вашей карты: 2D-повтор раундов, сравнение с топами и ИИ-тренер.
      </p>
      <p className="mt-3 text-[14px] text-fg-3">Оформить подписку можно у администратора клуба.</p>
    </div>
  );
}
