import type { Metadata } from "next";
import { guardSettingsAction } from "@/app/actions/guard-admin";
import { AdminHeader, Panel } from "@/components/admin/control";
import { ActionForm, SubmitButton } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { guardSettings } from "@/lib/guard";

export const metadata: Metadata = { title: "Настройки античита — F16 Control" };
export const dynamic = "force-dynamic";

const SHOTS = [
  { value: "off", title: "Выключены", text: "Guard никогда не снимает экран." },
  { value: "request", title: "По запросу", text: "Кнопка «Снимок» в журнале игрока: Guard снимет окно CS2, если игра запущена и на переднем плане." },
  { value: "random", title: "По запросу и случайно в матче", text: "Плюс случайные снимки во время живого матча на наших серверах — в среднем 3–4 за карту. Ловит ESP глазами." },
];

/** Пульт → «Античит» → «Настройки»: Telegram админам, снимки окна игры */
export default async function AdminGuardSettingsPage() {
  await requireAdmin("/admin/guard");
  const s = await guardSettings();
  return (
    <div className="space-y-6">
      <AdminHeader title="Настройки античита" back={{ href: "/admin/guard", label: "Античит" }} />
      <ActionForm action={guardSettingsAction} className="space-y-5">
        <Panel title="Сообщения админам в Telegram">
          <label className="flex items-start gap-3 text-[15px]">
            <input type="checkbox" name="tg" defaultChecked={s.tg} className="mt-0.5 size-5 accent-[var(--color-accent)]" />
            <span>
              Находка Guard и кик сервером — сразу сообщением всем админам, кто подтвердил Telegram на сайте. Не чаще раза в 30 минут на игрока и вид находки.
            </span>
          </label>
        </Panel>
        <Panel title="Снимки окна игры">
          <div className="space-y-3">
            {SHOTS.map((o) => (
              <label key={o.value} className="flex items-start gap-3 text-[15px]">
                <input type="radio" name="shots" value={o.value} defaultChecked={s.shots === o.value} className="mt-1 size-4 accent-[var(--color-accent)]" />
                <span>
                  <span className="font-semibold text-fg">{o.title}</span>
                  <span className="block text-fg-2">{o.text}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="mt-3 text-[13px] text-fg-3">
            Снимается только окно CS2 и только когда оно на переднем плане — рабочий стол и другие программы на снимок не попадают. Снимки видят только админы.
          </p>
        </Panel>
        <SubmitButton>Сохранить</SubmitButton>
      </ActionForm>
    </div>
  );
}
