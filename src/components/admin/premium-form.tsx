import { ActionForm, SubmitButton, type FormAction } from "@/components/forms";
import { PREMIUM_TERMS } from "@/lib/premium";

/** Выдача подписки админом: кнопка на срок (продлевает действующую) и снятие */
export function PremiumForm({ action, playerId, active }: { action: FormAction; playerId: string; active: boolean }) {
  return (
    <ActionForm action={action}>
      <input type="hidden" name="playerId" value={playerId} />
      <div className="flex flex-wrap gap-2">
        {PREMIUM_TERMS.map((d) => (
          <SubmitButton key={d} name="days" value={String(d)} variant="secondary" pendingText="Сохраняем…">
            {active ? `Продлить на ${d} дней` : `Выдать на ${d} дней`}
          </SubmitButton>
        ))}
        {active && (
          <SubmitButton name="days" value="0" variant="ghost" pendingText="Сохраняем…">
            Снять подписку
          </SubmitButton>
        )}
      </div>
    </ActionForm>
  );
}
