import type { Metadata } from "next";
import { AdminHeader, Panel } from "@/components/admin/control";
import { GuardArtifacts, type ArtifactRow } from "@/components/admin/guard-artifacts";
import { requireAdmin } from "@/lib/auth";
import { AI_MODEL, aiAuto, aiConfigured, aiSpend, listArtifacts } from "@/lib/guard-ai";

export const metadata: Metadata = { title: "Файлы на разбор — F16 Control" };
export const dynamic = "force-dynamic";

/** Пульт → «Античит» → «Файлы»: подозрительные файлы от Guard и ИИ-заключения (F16 Guard AI Engine) */
export default async function AdminGuardFilesPage() {
  await requireAdmin("/admin/guard");
  const [rows, spend, auto] = await Promise.all([listArtifacts({ limit: 150 }), aiSpend(), aiAuto()]);
  const ready = aiConfigured();
  return (
    <div className="space-y-6">
      <AdminHeader
        title="Файлы на разбор"
        back={{ href: "/admin/guard", label: "Античит" }}
        description="Неподписанные DLL в игре, программы с доступом к памяти игры, программы от администратора, драйверы и файлы из списка. В ИИ уходит только техническое описание файла — без игрока, адресов и содержимого. Заключение ИИ — подсказка, банит только человек."
      />
      <Panel title="ИИ-разбор">
        <div className="space-y-1 text-[14px] text-fg-2">
          <p>
            {ready ? `Модель ${AI_MODEL}` : "Ключ OpenAI на сервере не задан — разбор выключен, остальной античит работает."} · автоматически: {auto ? "включено" : "выключено"} (Античит → Настройки)
          </p>
          <p>
            Расход за месяц ${spend.month.toFixed(3)} из ${spend.limitMonth} · всего ${spend.total.toFixed(3)} из ${spend.limitTotal} · разборов {spend.calls} · токенов {spend.tokensIn} входных, {spend.tokensOut} выходных
          </p>
        </div>
      </Panel>
      <Panel title={`Файлы · ${rows.length}`}>
        <GuardArtifacts rows={rows as ArtifactRow[]} aiReady={ready} />
      </Panel>
    </div>
  );
}
