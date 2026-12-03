"use client";

import { useState } from "react";
import { ImageUp } from "lucide-react";
import { Avatar, Button, Dialog } from "@/components/ds";
import { ActionForm, SubmitButton, type FormAction } from "@/components/forms";

/** Кнопка «Аватар»: загрузка своей картинки и удаление — в окне поверх страницы */
export function AvatarButton({
  upload,
  remove,
  current,
  name,
  labels,
}: {
  upload: FormAction;
  remove: FormAction;
  current: string | null;
  name: string;
  labels: { button: string; title: string; text: string; field: string; save: string; saving: string; remove: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" icon={<ImageUp />} onClick={() => setOpen(true)}>
        {labels.button}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={labels.title} description={labels.text} size="sm">
        <div className="mb-4 flex justify-center">
          <Avatar src={current} name={name} size="xl" />
        </div>
        <ActionForm action={upload}>
          <input name="avatar" type="file" accept="image/png,image/jpeg,image/webp" required aria-label={labels.field} className="field w-full py-2 text-[14px]" />
          <SubmitButton className="mt-3 w-full" pendingText={labels.saving}>
            {labels.save}
          </SubmitButton>
        </ActionForm>
        {current && (
          <ActionForm action={remove} className="mt-2">
            <SubmitButton variant="ghost" className="w-full" pendingText={labels.saving}>
              {labels.remove}
            </SubmitButton>
          </ActionForm>
        )}
      </Dialog>
    </>
  );
}
