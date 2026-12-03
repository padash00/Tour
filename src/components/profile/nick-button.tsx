"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { Button, Dialog } from "@/components/ds";
import type { FormAction } from "@/components/forms";
import { NickForm } from "./nick-form";

/** Кнопка «Сменить ник»: поле открывается в окне поверх страницы, без перехода на анкету */
export function NickButton({
  action,
  current,
  disabled,
  labels,
}: {
  action: FormAction;
  current: string;
  /** почему сейчас менять нельзя (30 дней ещё не прошли) */
  disabled?: string;
  labels: { button: string; title: string; text: string; field: string; save: string; saving: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" icon={<Pencil />} onClick={() => setOpen(true)}>
        {labels.button}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={labels.title} description={labels.text} size="sm">
        <NickForm action={action} current={current} disabled={disabled} labels={labels} />
      </Dialog>
    </>
  );
}
