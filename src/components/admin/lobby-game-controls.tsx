import { ActionForm, SubmitButton } from "@/components/forms";
import { lobbyGameControl } from "@/app/actions/admin-server";

/** Управление идущей игрой лобби с пульта: пауза, продолжение, переигровка текущего раунда */
export function LobbyGameControls({ instance }: { instance: string }) {
  const buttons = [
    { kind: "pause", label: "Поставить на паузу", confirm: undefined },
    { kind: "unpause", label: "Продолжить игру", confirm: undefined },
    { kind: "restore", label: "Переиграть раунд", confirm: `Переиграть текущий раунд на ${instance}? Счёт и деньги вернутся на его начало.` },
  ];
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {buttons.map((b) => (
        <ActionForm key={b.kind} action={lobbyGameControl} inline>
          <input type="hidden" name="instance" value={instance} />
          <input type="hidden" name="kind" value={b.kind} />
          <SubmitButton size="sm" variant="secondary" confirm={b.confirm}>
            {b.label}
          </SubmitButton>
        </ActionForm>
      ))}
    </div>
  );
}
