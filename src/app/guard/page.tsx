import type { Metadata } from "next";
import Link from "next/link";
import { statSync } from "node:fs";
import path from "node:path";
import { Download, EyeOff, Gauge, MonitorCheck, ShieldCheck, Wifi } from "lucide-react";
import { Container, PageTitle, Section, Stack, buttonClass } from "@/components/ds";
import { GuardHero } from "@/components/guard/hero";
import { GuardAppeal } from "@/components/guard/appeal";
import { getCurrentPlayer } from "@/lib/auth";
import { Avatar } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { guardOnline, guardState, latestClient } from "@/lib/guard";
import { publicBans } from "@/lib/guard-admin";
import { tr } from "@/lib/i18n/core";
import { getT } from "@/lib/i18n/server";
import { newUi } from "@/lib/ui-version-server";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("F16 Guard — античит"),
    description: "F16 Guard — античит F16 Arena для CS2. Без него сервер с включённым античитом не пустит в матч. Установка за секунды, без перезагрузки.",
    alternates: { canonical: "/guard" },
  };
}

const STEPS = [
  { title: tr("Скачайте F16 Guard"), text: tr("Один файл, около 6 МБ. Ничего дополнительно ставить не нужно.") },
  {
    title: tr("Запустите файл"),
    text: tr("Windows может показать «Система Windows защитила ваш компьютер» — нажмите «Подробнее», затем «Выполнить в любом случае». Это окно появляется один раз. Перезагрузка не нужна."),
  },
  { title: tr("Войдите"), text: tr("В окне Guard нажмите «Войти через F16 Arena» и на сайте подтвердите «Продолжить как …». Дальше Guard сам запускается вместе с Windows.") },
  { title: tr("Заходите на сервер"), text: tr("Steam должен быть запущен под тем же аккаунтом. Если в лобби включён античит, без работающего Guard сервер напишет в чат и через 25 секунд отключит.") },
];

const CHECKS = [
  {
    Icon: ShieldCheck,
    title: tr("Аккаунт и компьютер"),
    items: [
      tr("что вы вошли в Guard своим аккаунтом, а в Steam на этом компьютере — тот же аккаунт"),
      tr("что Guard запущен на том же компьютере, с которого вы играете"),
      tr("подписанные отметки каждые 10 секунд: подделать или повторить их нельзя"),
      tr("отпечаток железа — чтобы заблокированный игрок не вернулся с нового аккаунта"),
    ],
  },
  {
    Icon: MonitorCheck,
    title: tr("Во время игры"),
    items: [tr("пока запущена CS2: чужие программы внутри игры, прозрачные окна поверх неё, окна, скрытые от записи экрана")],
  },
  {
    Icon: Wifi,
    title: tr("Сеть и файлы"),
    items: [tr("заходил ли компьютер недавно на сайты продавцов читов"), tr("нет ли известных читов и загрузчиков в Загрузках, на Рабочем столе, в Документах и AppData")],
  },
];

/** Как включить защиту Windows, которую может требовать античит (кнопка «Как включить» в окне Guard ведёт сюда) */
const SECURITY_HOWTO = [
  {
    title: tr("Целостность памяти"),
    steps: [
      tr("Пуск → «Безопасность Windows» → «Безопасность устройства» → «Изоляция ядра» → «Сведения об изоляции ядра»."),
      tr("Включите «Целостность памяти» и перезагрузите компьютер."),
      tr("Если не включается — Windows покажет несовместимые драйверы: обновите или удалите их и попробуйте снова."),
    ],
  },
  {
    title: tr("Secure Boot (безопасная загрузка)"),
    steps: [
      tr("Проверить: Win+R → msinfo32 → «Состояние безопасной загрузки». Должно быть «Вкл.»."),
      tr("Включается в BIOS/UEFI (клавиша Del или F2 при включении ПК): раздел Boot или Security → Secure Boot → Enabled."),
      tr("Если Windows установлена в старом режиме (Legacy/CSM, диск MBR), сначала нужно перевести диск в GPT — лучше доверить это мастеру."),
    ],
  },
  {
    title: tr("TPM 2.0"),
    steps: [
      tr("Проверить: Win+R → tpm.msc. Должно быть «Версия спецификации: 2.0»."),
      tr("Если «TPM не найден» — включите в BIOS/UEFI: Intel PTT или AMD fTPM → Enabled."),
    ],
  },
];

const FAQ = [
  { q: tr("Нужны права администратора или перезагрузка?"), a: tr("Нет. Guard ставится в папку вашего пользователя, без драйвера и без перезагрузки, и сам обновляется.") },
  {
    q: tr("Почему Windows предупреждает при запуске?"),
    a: tr("У файла пока нет платной подписи издателя, поэтому SmartScreen его не знает. Скачивайте Guard только с этой страницы."),
  },
  {
    q: tr("Он тормозит игру?"),
    a: tr("Нет. Guard занимает около 35 МБ памяти и сотые доли процента процессора; проверку папок делает в фоновом режиме Windows."),
  },
  { q: tr("Где он нужен?"), a: tr("В лобби, где хост включил «Только с F16 Guard». В остальных играх можно играть и без него.") },
  {
    q: tr("Как его удалить?"),
    a: tr("Параметры Windows → Приложения → F16 Guard → Удалить."),
  },
  {
    q: tr("Меня заблокировали по ошибке"),
    a: tr("Находки Guard смотрит человек, автоматически Guard никого не банит. Если считаете бан ошибкой — напишите в поддержку."),
    support: true,
  },
];

const MY: Record<string, { text: string; good?: boolean }> = {
  ok: { text: tr("Защита работает — можно заходить на сервер"), good: true },
  offline: { text: tr("Guard не запущен на вашем компьютере") },
  logged_out: { text: tr("Guard запущен, но вы не вошли в нём в аккаунт") },
  no_steam: { text: tr("Guard работает, но Steam не запущен") },
  wrong_steam: { text: tr("В Steam на компьютере с Guard другой аккаунт") },
  banned: { text: tr("Компьютер заблокирован в F16 Guard") },
  outdated: { text: tr("Старая версия Guard — скачайте новую") },
  tampered: { text: tr("Guard на вашем компьютере изменён — скачайте его заново с этой страницы") },
  insecure: { text: tr("Включите защиту Windows, которую требует античит, — как это сделать, ниже") },
};

function sizeMb(): string | null {
  try {
    return (statSync(path.join(process.cwd(), "public", "guard", "F16Guard.exe")).size / 1048576).toFixed(1);
  } catch {
    return null;
  }
}

/** F16 Guard: отдельная страница античита — скачать, состояние своего Guard, как начать, что проверяет, вопросы */
export default async function GuardPage() {
  const t = await getT();
  const [me, isNew, bans] = await Promise.all([getCurrentPlayer(), newUi(), publicBans().catch(() => [])]);
  const latest = latestClient();
  const size = sizeMb();
  const mine = me ? (guardState([me.steam_id])[me.steam_id]?.reason ?? "offline") : null;
  const my = mine ? (MY[mine] ?? MY.offline) : null;
  const intro = t("Античит F16 Arena для CS2. В лобби, где хост включил «Только с F16 Guard», сервер пускает в матч только игроков с работающим Guard.");

  const download = (
    <a href="/guard/F16Guard.exe" download className={isNew ? "nx-headlink inline-flex items-center gap-2" : buttonClass("primary", "lg", "mt-5")}>
      <Download className="size-5" />
      {t("Скачать F16 Guard для Windows")}
    </a>
  );

  return (
    <Container className="pb-16 pt-6 sm:pt-8">
      <Stack>
        {isNew ? (
          <>
            <GuardHero t={t} version={latest?.version ?? null} size={size} online={guardOnline()} nickname={me?.nickname ?? null} avatar={me?.avatar_url ?? null} />
          </>
        ) : (
          <div>
            <PageTitle>{t("F16 Guard — античит")}</PageTitle>
            <p className="mt-2 max-w-[760px] text-[15px] leading-relaxed text-fg-2">{intro}</p>
            {download}
          </div>
        )}

        <Section title={t("Ваш Guard")}>
          {my ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <span className={`size-3 rounded-full ${my.good ? "bg-ok" : "bg-warn"}`} aria-hidden />
                <span className="text-[17px] font-semibold text-fg">{t(my.text)}</span>
              </div>
              {mine === "offline" && <p className="mt-2 text-[15px] text-fg-2">{t("Скачайте и запустите Guard, войдите в нём — и обновите эту страницу.")}</p>}
            </>
          ) : (
            <p className="text-[15px] text-fg-2">
              {t("Войдите на сайт, чтобы увидеть, работает ли Guard на вашем компьютере.")}{" "}
              <Link href="/login?next=/guard" className="font-semibold text-accent hover:underline">
                {t("Войти")}
              </Link>
            </p>
          )}
        </Section>

        {me && <GuardAppeal playerId={me.id} t={t} />}

        <Section id="how" title={t("Как начать")}>
          <ol className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex flex-col gap-2 rounded-surface border border-line-subtle bg-surface-2 p-5">
                <span className="grid size-9 place-items-center rounded-full bg-accent text-[15px] font-extrabold text-accent-ink">{i + 1}</span>
                <span className="text-[17px] font-bold text-fg">{t(s.title)}</span>
                <span className="text-[15px] text-fg-2">{t(s.text)}</span>
              </li>
            ))}
          </ol>
        </Section>

        <Section title={t("Что проверяет Guard")}>
          <div className="grid gap-4 lg:grid-cols-3">
            {CHECKS.map((c) => (
              <div key={c.title} className="rounded-surface border border-line-subtle bg-surface-2 p-5">
                <div className="mb-3 flex items-center gap-2.5">
                  <c.Icon className="size-5 text-accent" />
                  <span className="text-[17px] font-bold text-fg">{t(c.title)}</span>
                </div>
                <ul className="list-disc space-y-1.5 pl-5 text-[15px] text-fg-2">
                  {c.items.map((x) => (
                    <li key={x}>{t(x)}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>

        <Section title={t("Заблокированы античитом")} description={t("Решение принимает администратор после разбора демки и находок Guard.")}>
          {bans.length === 0 ? (
            <p className="text-[15px] text-fg-3">{t("Пока никого")}</p>
          ) : (
            <ul className="divide-y divide-line-subtle">
              {bans.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0">
                  <Link href={`/players/${b.steam_id}`} className="flex items-center gap-2.5 font-semibold text-fg hover:text-accent">
                    <Avatar src={b.avatar_url} name={b.nickname} size={28} />
                    {b.nickname}
                  </Link>
                  <span className="num text-[14px] text-fg-3">{formatDate(b.at)}</span>
                  {b.reason && <span className="w-full text-[14px] text-fg-2 sm:w-auto sm:flex-1 sm:text-right">{b.reason}</span>}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section id="security" title={t("Как включить защиту Windows")} description={t("Античит может требовать эти функции, как FACEIT. Guard показывает в своём окне, чего не хватает.")}>
          <div className="grid gap-4 lg:grid-cols-3">
            {SECURITY_HOWTO.map((h) => (
              <div key={h.title} className="rounded-surface border border-line-subtle bg-surface-2 p-5">
                <div className="mb-2 text-[17px] font-bold text-fg">{t(h.title)}</div>
                <ol className="list-decimal space-y-1.5 pl-5 text-[15px] text-fg-2">
                  {h.steps.map((s) => (
                    <li key={s}>{t(s)}</li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </Section>

        <div className="grid gap-5 lg:grid-cols-2 lg:gap-6">
          <Section title={t("Чего Guard не делает")}>
            <ul className="space-y-3 text-[15px] text-fg-2">
              <li className="flex gap-3">
                <EyeOff className="mt-0.5 size-5 shrink-0 text-fg-3" />
                <span>
                  {t(
                    "Guard не открывает ваши документы и переписку: в папках он смотрит только имена файлов и суммы программ, а на сайт отправляет лишь совпадения с известными читами. Компьютер почти не нагружает.",
                  )}
                </span>
              </li>
              <li className="flex gap-3">
                <Gauge className="mt-0.5 size-5 shrink-0 text-fg-3" />
                <span>{t("Без драйвера и служб: после удаления на компьютере ничего не остаётся.")}</span>
              </li>
            </ul>
          </Section>
          <Section title={t("Частые вопросы")}>
            <div className="divide-y divide-line-subtle">
              {FAQ.map((f) => (
                <details key={f.q} className="group py-3 first:pt-0 last:pb-0">
                  <summary className="cursor-pointer list-none text-[16px] font-semibold text-fg group-open:text-accent">{t(f.q)}</summary>
                  <p className="mt-2 text-[15px] text-fg-2">
                    {t(f.a)}
                    {f.support && (
                      <>
                        {" "}
                        <Link href="/support" className="font-semibold text-accent hover:underline">
                          {t("Поддержка")}
                        </Link>
                      </>
                    )}
                  </p>
                </details>
              ))}
            </div>
          </Section>
        </div>
      </Stack>
    </Container>
  );
}
