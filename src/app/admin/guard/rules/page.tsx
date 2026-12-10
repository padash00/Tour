import type { Metadata } from "next";
import { guardRuleAddAction, guardRuleDeleteAction } from "@/app/actions/guard-admin";
import { AdminHeader, Panel } from "@/components/admin/control";
import { ActionForm, SubmitButton } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { BUILTIN_DEVICES, BUILTIN_DOMAINS, BUILTIN_FILES } from "@/lib/guard-rules";
import { db } from "@/lib/supabase";

export const metadata: Metadata = { title: "Что ищет Guard — F16 Control" };
export const dynamic = "force-dynamic";

const SECTIONS = [
  {
    kind: "domain",
    title: "Сайты читов",
    hint: "Guard смотрит, заходил ли компьютер недавно на эти сайты (кэш DNS Windows). Поддомены тоже считаются.",
    placeholder: "cheat.example",
    builtin: BUILTIN_DOMAINS,
  },
  {
    kind: "file",
    title: "Имена файлов и папок",
    hint: "Часть имени без пробелов. Ищется в Загрузках, на Рабочем столе, в Документах и AppData: файлы .exe .dll .sys .zip .rar .7z .lua и папки.",
    placeholder: "loadername",
    builtin: BUILTIN_FILES,
  },
  {
    kind: "device",
    title: "Устройства",
    hint: "Платы для читов через вторую машину (DMA) и «аим-приставки». Начало ИД оборудования из «Диспетчера устройств» → «Сведения» → «ИД оборудования». Проверяется, пока запущена CS2.",
    placeholder: "USB\\VID_1234&PID_5678",
    builtin: BUILTIN_DEVICES,
  },
  {
    kind: "hash",
    title: "Суммы файлов (SHA-256)",
    hint: "Точный файл, даже переименованный. Проверяются .exe и .dll до 50 МБ в тех же папках.",
    placeholder: "64 знака 0–9 a–f",
    builtin: [] as string[],
  },
] as const;

/** Пульт → «Античит» → «Что ищет Guard»: списки поиска, которые Guard получает с отметкой */
export default async function AdminGuardRulesPage() {
  await requireAdmin("/admin/guard");
  const { data } = await db().from("guard_rules").select("id, kind, value, note, created_at").order("created_at", { ascending: false }).limit(5000);
  const rows = data ?? [];
  return (
    <div className="space-y-6">
      <AdminHeader
        title="Что ищет Guard"
        description="Находки попадают в журнал игрока, Guard за них не кикает. Новое Guard получает со следующей отметкой — без новой версии."
        back={{ href: "/admin/guard", label: "Античит" }}
      />
      {SECTIONS.map((s) => {
        const mine = rows.filter((r) => r.kind === s.kind);
        return (
          <Panel key={s.kind} title={s.title}>
            <p className="mb-3 text-[14px] text-fg-2">{s.hint}</p>
            <ActionForm action={guardRuleAddAction} className="mb-4 flex flex-wrap items-center gap-2">
              <input type="hidden" name="kind" value={s.kind} />
              <input name="value" required placeholder={s.placeholder} aria-label={s.title} className="field !h-10 w-72 text-[14px]" />
              <input name="note" placeholder="Заметка" aria-label="Заметка" className="field !h-10 w-56 text-[14px]" />
              <SubmitButton size="sm">Добавить</SubmitButton>
            </ActionForm>
            <div className="flex flex-wrap gap-2">
              {mine.map((r) => (
                <ActionForm key={r.id} action={guardRuleDeleteAction} inline>
                  <input type="hidden" name="id" value={r.id} />
                  <span className="inline-flex items-center gap-1.5 rounded-control bg-surface-2 py-1 pl-3 pr-1 text-[14px]" title={r.note ?? undefined}>
                    <span className="num break-all">{r.value}</span>
                    <SubmitButton size="sm" variant="ghost" className="!h-7 !px-2 text-fg-3 hover:text-danger" confirm={`Убрать «${r.value}» из поиска?`}>
                      Убрать
                    </SubmitButton>
                  </span>
                </ActionForm>
              ))}
              {s.builtin.map((v) => (
                <span key={v} className="num rounded-control bg-surface py-1 px-3 text-[14px] text-fg-3 shadow-[inset_0_0_0_1px_var(--color-line-subtle)]" title="Встроенное">
                  {v}
                </span>
              ))}
              {mine.length === 0 && s.builtin.length === 0 && <span className="text-[14px] text-fg-3">Пока пусто</span>}
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
