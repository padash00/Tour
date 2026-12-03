import { ActionForm, SubmitButton, type FormAction } from "@/components/forms";
import { NICK_MAX, NICK_MIN } from "@/lib/nick";

/** Поле смены ника: игрок меняет свой, админ — любого (тогда передаётся playerId и подписи без перевода) */
export function NickForm({
  action,
  current,
  playerId,
  disabled,
  labels,
}: {
  action: FormAction;
  current: string;
  playerId?: string;
  /** почему сейчас менять нельзя (срок ещё не вышел) */
  disabled?: string;
  labels: { field: string; save: string; saving: string };
}) {
  return (
    <ActionForm action={action}>
      {playerId && <input type="hidden" name="playerId" value={playerId} />}
      <fieldset disabled={!!disabled} className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0 disabled:opacity-60">
        <input
          name="nickname"
          defaultValue={current}
          aria-label={labels.field}
          minLength={playerId ? undefined : NICK_MIN}
          maxLength={NICK_MAX}
          required={!playerId}
          autoComplete="off"
          spellCheck={false}
          className="field min-w-[200px] flex-1"
        />
        <SubmitButton variant="secondary" pendingText={labels.saving}>
          {labels.save}
        </SubmitButton>
      </fieldset>
      {disabled && <p className="mt-2 text-meta text-fg-3">{disabled}</p>}
    </ActionForm>
  );
}
