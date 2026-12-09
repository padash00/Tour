import type { Metadata } from "next";
import { Container, PageTitle, buttonClass } from "@/components/ds";
import { tr } from "@/lib/i18n/core";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("F16 Guard — античит"),
    description: "F16 Guard — античит F16 Arena для CS2. Без него сервер с включённым античитом не пустит в матч. Установка за секунды, без перезагрузки.",
    alternates: { canonical: "/guard" },
  };
}

const STEPS = [
  { title: tr("Скачайте F16 Guard"), text: tr("Один файл, около 5 МБ. Ничего дополнительно ставить не нужно.") },
  {
    title: tr("Запустите файл"),
    text: tr("Windows может показать «Система Windows защитила ваш компьютер» — нажмите «Подробнее», затем «Выполнить в любом случае». Это окно появляется один раз."),
  },
  { title: tr("Готово"), text: tr("Перезагрузка не нужна. Guard работает в фоне — значок щита рядом с часами — и сам запускается вместе с Windows.") },
  { title: tr("Заходите на сервер"), text: tr("Steam должен быть запущен. Если в лобби включён античит, без работающего Guard сервер напишет в чат и через 25 секунд отключит.") },
];

const CHECKS = [
  tr("что Guard запущен на том же компьютере, с которого вы играете, и под вашим Steam"),
  tr("подписанные отметки каждые 10 секунд: подделать или повторить их нельзя"),
  tr("отпечаток железа — чтобы заблокированный игрок не вернулся с нового аккаунта"),
];

/** F16 Guard: скачать античит и как он работает */
export default async function GuardPage() {
  const t = await getT();
  return (
    <Container className="flex flex-col gap-6 pb-16 pt-8 sm:pt-10">
      <div>
        <PageTitle>{t("F16 Guard — античит")}</PageTitle>
        <p className="mt-2 max-w-[760px] text-[15px] leading-relaxed text-fg-2">
          {t("Античит F16 Arena для CS2. В лобби, где хост включил «Только с F16 Guard», сервер пускает в матч только игроков с работающим Guard.")}
        </p>
        <a href="/guard/F16Guard.exe" download className={buttonClass("primary", "lg", "mt-5")}>
          {t("Скачать F16 Guard для Windows")}
        </a>
      </div>
      <ol className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex flex-col gap-2 rounded-surface border border-line-subtle bg-surface p-5">
            <span className="grid size-9 place-items-center rounded-full bg-accent text-[15px] font-extrabold text-accent-ink">{i + 1}</span>
            <span className="text-[17px] font-bold text-fg">{t(s.title)}</span>
            <span className="text-[15px] text-fg-2">{t(s.text)}</span>
          </li>
        ))}
      </ol>
      <section className="rounded-surface border border-line-subtle bg-surface p-5">
        <h2 className="text-[17px] font-bold text-fg">{t("Что проверяет Guard")}</h2>
        <ul className="mt-2 list-disc pl-5 text-[15px] text-fg-2">
          {CHECKS.map((c) => (
            <li key={c}>{t(c)}</li>
          ))}
        </ul>
        <p className="mt-3 text-[14px] text-fg-3">{t("Guard не читает ваши личные файлы и переписку и почти не нагружает компьютер. Выйти можно в меню значка, но тогда сервер с античитом не пустит в матч.")}</p>
      </section>
    </Container>
  );
}
