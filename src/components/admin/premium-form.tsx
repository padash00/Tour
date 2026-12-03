import { ActionForm, SubmitButton, type FormAction } from "@/components/forms";
import { PREMIUM_MAX_DAYS, PREMIUM_TERMS, PREMIUM_TRIAL_DAYS } from "@/lib/premium";

/** Выдача подписки админом: пробные дни, готовые сроки, свой срок в днях и снятие. Продление прибавляется к действующему сроку. */
export function PremiumForm({ action, playerId, active }: { action: FormAction; playerId: string; active: boolean }) {
  return (
    <ActionForm action={action}>
      <input type="hidden" name="playerId" value={playerId} />
      <div className="flex flex-wrap items-center gap-2">
        {!active && (
          <SubmitButton name="days" value={String(PREMIUM_TRIAL_DAYS)} variant="outline" size="sm" pendingText="Сохраняем…">
            Пробные {PREMIUM_TRIAL_DAYS} дня
          </SubmitButton>
        )}
        {PREMIUM_TERMS.map((d) => (
          <SubmitButton key={d} name="days" value={String(d)} variant="secondary" size="sm" pendingText="Сохраняем…">
            {active ? `+${d} дней` : `${d} дней`}
          </SubmitButton>
        ))}
        <span className="flex items-center gap-1.5">
          <input name="custom" type="number" min={1} max={PREMIUM_MAX_DAYS} inputMode="numeric" placeholder="дней" aria-label="Свой срок в днях" className="field !h-9 w-20 text-[14px]" />
          <SubmitButton name="days" value="custom" variant="secondary" size="sm" pendingText="Сохраняем…">
            {active ? "Продлить" : "Выдать"}
          </SubmitButton>
        </span>
        {active && (
          <SubmitButton name="days" value="0" variant="ghost" size="sm" className="text-danger/80 hover:text-danger" confirm="Снять подписку с игрока?" pendingText="Сохраняем…">
            Снять
          </SubmitButton>
        )}
      </div>
    </ActionForm>
  );
}
