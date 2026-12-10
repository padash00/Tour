"use client";

import { Flag } from "lucide-react";
import { useState } from "react";
import { reportCheaterAction } from "@/app/actions/guard-report";
import { Button, Dialog } from "@/components/ds";
import { useToast } from "@/components/toast";
import { useT } from "@/lib/i18n/client";
import type { ViewMember } from "@/lib/lobby-view";

/** «Пожаловаться на читера» в комнате: игрок из комнаты, раунд, что было видно. Жалоба уходит в пульт «Античит» */
export function CheatReport({ code, members, meId }: { code: string; members: ViewMember[]; meId: string }) {
  const t = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState("");
  const [round, setRound] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const others = members.filter((m) => m.id !== meId && m.slot !== "spec");
  if (others.length === 0) return null;
  const send = async () => {
    if (!who) return toast.error(t("Выберите игрока"));
    setBusy(true);
    const r = await reportCheaterAction(code, who, round ? Number(round) : null, note).catch(() => ({ error: t("Не сохранилось") }));
    setBusy(false);
    if (r.error) return toast.error(r.error);
    toast.success(t("Жалоба отправлена — её посмотрит администратор"));
    setOpen(false);
    setWho("");
    setRound("");
    setNote("");
  };
  return (
    <>
      <div className="flex justify-end">
        <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-fg-3 transition-colors hover:text-danger">
          <Flag className="size-3.5" />
          {t("Пожаловаться на читера")}
        </button>
      </div>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("Пожаловаться на читера")}
        description={t("Жалобу увидит только администратор. Укажите раунд — так быстрее найти момент в демке.")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t("Отмена")}
            </Button>
            <Button onClick={send} disabled={busy}>
              {t("Отправить")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block text-[14px] font-semibold text-fg">
            {t("Игрок")}
            <select value={who} onChange={(e) => setWho(e.target.value)} className="field mt-1 w-full">
              <option value="">{t("Выберите игрока")}</option>
              {others.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nickname}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[14px] font-semibold text-fg">
            {t("Раунд (если помните)")}
            <input type="number" min={1} max={99} value={round} onChange={(e) => setRound(e.target.value)} className="field mt-1 w-32" />
          </label>
          <label className="block text-[14px] font-semibold text-fg">
            {t("Что было видно")}
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={3} className="field mt-1 w-full" placeholder={t("Например: вёл прицелом сквозь стену на B")} />
          </label>
        </div>
      </Dialog>
    </>
  );
}
