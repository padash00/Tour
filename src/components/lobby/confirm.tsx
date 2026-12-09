"use client";

import { useState, type ReactNode } from "react";
import { Button, Dialog } from "@/components/ds";
import { useT } from "@/lib/i18n/client";

type Ask = { title: string; text: ReactNode; label: string; run: () => void };

/**
 * Подтверждение опасного действия (отменить игру, остановить матчи, закрыть лобби): одно случайное нажатие
 * ничего не ломает — сначала окно с предупреждением. 09.12.2026 на «тридцатке» матч 9:10 остановили случайным кликом.
 * const [ask, dialog] = useConfirm(); ask({ title, text, label, run }); {dialog} — в разметке.
 */
export function useConfirm() {
  const t = useT();
  const [state, setState] = useState<Ask | null>(null);
  const dialog = (
    <Dialog
      open={!!state}
      onClose={() => setState(null)}
      title={state?.title ?? ""}
      description={state?.text}
    >
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={() => setState(null)}>
          {t("Нет, оставить")}
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            const run = state?.run;
            setState(null);
            run?.();
          }}
        >
          {state?.label}
        </Button>
      </div>
    </Dialog>
  );
  return [setState as (ask: Ask) => void, dialog] as const;
}

/** Обёртка для кнопки: {(open) => <Button onClick={open} />} — нажатие сначала спрашивает подтверждение */
export function Confirm({
  title,
  text,
  label,
  onConfirm,
  children,
}: {
  title: string;
  text: ReactNode;
  label: string;
  onConfirm: () => void;
  children: (open: () => void) => ReactNode;
}) {
  const [ask, dialog] = useConfirm();
  return (
    <>
      {children(() => ask({ title, text, label, run: onConfirm }))}
      {dialog}
    </>
  );
}
