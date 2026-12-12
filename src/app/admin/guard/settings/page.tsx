import type { Metadata } from "next";
import { guardSettingsAction } from "@/app/actions/guard-admin";
import { AdminHeader, Panel } from "@/components/admin/control";
import { ActionForm, SubmitButton } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { guardSettings } from "@/lib/guard";
import { AI_MODEL, aiAuto, aiConfigured, aiSpend } from "@/lib/guard-ai";
import Link from "next/link";

export const metadata: Metadata = { title: "Настройки античита — F16 Control" };
export const dynamic = "force-dynamic";

const SHOTS = [
  { value: "off", title: "Выключены", text: "Guard никогда не снимает экран." },
  { value: "request", title: "По запросу", text: "Кнопка «Снимок» в журнале игрока: Guard снимет окно CS2, если игра запущена и на переднем плане." },
  { value: "random", title: "По запросу и случайно в матче", text: "Плюс случайные снимки во время живого матча на наших серверах — в среднем 3–4 за карту. Ловит ESP глазами." },
];

/** Пульт → «Античит» → «Настройки»: античит в лобби, Telegram админам, защита Windows, снимки окна игры */
export default async function AdminGuardSettingsPage() {
  await requireAdmin("/admin/guard");
  const [s, ai, auto] = await Promise.all([guardSettings(), aiSpend(), aiAuto()]);
  const aiReady = aiConfigured();
  return (
    <div className="space-y-6">
      <AdminHeader title="Настройки античита" back={{ href: "/admin/guard", label: "Античит" }} />
      <ActionForm action={guardSettingsAction} className="space-y-5">
        <Panel title="Античит в лобби">
          <div className="space-y-3">
            <label className="flex items-start gap-3 text-[15px]">
              <input type="checkbox" name="lobby" defaultChecked={s.lobby} className="mt-0.5 size-5 accent-[var(--color-accent)]" />
              <span>
                <span className="font-semibold text-fg">Только с F16 Guard — во всех лобби</span>
                <span className="block text-fg-2">Без запущенного Guard, вошедшего в аккаунт игрока, нельзя занять место, нажать «Готов» и зайти на сервер. Касается и «Микса» 20/30/40. Хост лобби это не меняет.</span>
              </span>
            </label>
            <label className="flex items-start gap-3 text-[15px]">
              <input type="checkbox" name="lobby_strict" defaultChecked={s.lobbyStrict} className="mt-0.5 size-5 accent-[var(--color-accent)]" />
              <span>
                <span className="font-semibold text-fg">Строгий античит в лобби</span>
                <span className="block text-fg-2">Ещё и защита Windows из блока ниже. Старые ПК могут не пройти. Работает, только если включён пункт выше.</span>
              </span>
            </label>
          </div>
          <p className="mt-3 text-[13px] text-fg-3">Действует на все лобби сразу (через полминуты). Турниры — своей галочкой в настройках турнира. «Быстрая игра» всегда с Guard.</p>
        </Panel>
        <Panel title="ИИ-разбор подозрительных файлов (OpenAI)">
          <label className="flex items-start gap-3 text-[15px]">
            <input type="checkbox" name="ai_auto" defaultChecked={auto} className="mt-0.5 size-5 accent-[var(--color-accent)]" />
            <span>
              <span className="font-semibold text-fg">Разбирать новые файлы автоматически</span>
              <span className="block text-fg-2">Когда Guard находит новый подозрительный файл, сайт сам отправляет его техническое описание в {AI_MODEL}. Каждый файл — один раз (по SHA-256). Выключено — только кнопкой «Анализировать через AI».</span>
            </span>
          </label>
          <p className="mt-3 text-[14px] text-fg-2">
            {aiReady ? "Ключ OpenAI задан." : "Ключа OpenAI на сервере нет (OPENAI_API_KEY) — разбор не работает, античит работает как обычно."} Расход за месяц <b>${ai.month.toFixed(3)}</b> из ${ai.limitMonth}, всего <b>${ai.total.toFixed(3)}</b> из ${ai.limitTotal} · разборов {ai.calls} (в этом месяце {ai.monthCalls}) · токенов {ai.tokensIn} / {ai.tokensOut}.
          </p>
          <p className="mt-1 text-[13px] text-fg-3">
            Лимиты жёсткие: сверх них запрос не уходит. В ИИ не передаются игрок, Steam, адреса, снимки и содержимое файлов. Банов по заключению ИИ нет. <Link href="/admin/guard/files" className="text-accent hover:underline">Файлы на разбор →</Link>
          </p>
        </Panel>
        <Panel title="Сообщения админам в Telegram">
          <label className="flex items-start gap-3 text-[15px]">
            <input type="checkbox" name="tg" defaultChecked={s.tg} className="mt-0.5 size-5 accent-[var(--color-accent)]" />
            <span>
              Находка Guard и кик сервером — сразу сообщением всем админам, кто подтвердил Telegram на сайте. Не чаще раза в 30 минут на игрока и вид находки.
            </span>
          </label>
        </Panel>
        <Panel title="Защита Windows — требовать, как FACEIT">
          <div className="space-y-3">
            {[
              { key: "sb", title: "Secure Boot", text: "Безопасная загрузка: Windows и драйверы с проверенной подписью с самого старта. Включается в BIOS/UEFI." },
              { key: "tpm", title: "TPM 2.0", text: "Чип безопасности на материнской плате. Почти у всех ПК с 2017 года, иногда выключен в BIOS." },
              { key: "hvci", title: "Целостность памяти", text: "Защита ядра от неподписанных драйверов — главный путь читов уровня ядра. Безопасность Windows → Безопасность устройства → Изоляция ядра, нужна перезагрузка." },
              { key: "dma", title: "Защиту памяти от DMA (IOMMU)", text: "Kernel DMA Protection: платы DMA-читов не читают память напрямую. Включается в BIOS (VT-d / AMD-Vi / IOMMU) и есть не на всех платах — сначала смотрите, у скольких игроков она есть (Guard показывает это с 1.3.7), потом требуйте." },
            ].map((o) => (
              <label key={o.key} className="flex items-start gap-3 text-[15px]">
                <input type="checkbox" name={`req_${o.key}`} defaultChecked={s.require.includes(o.key as "sb")} className="mt-0.5 size-5 accent-[var(--color-accent)]" />
                <span>
                  <span className="font-semibold text-fg">Требовать {o.title}</span>
                  <span className="block text-fg-2">{o.text}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="mt-3 text-[13px] text-fg-3">
            Без требуемого в лобби и турнирах с античитом нельзя занять место, а сервер отключит через 25 секунд. Guard покажет игроку, что включить, со ссылкой на инструкцию. Сначала проверьте ПК в зале: на старых материнских платах Secure Boot бывает выключен.
          </p>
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
