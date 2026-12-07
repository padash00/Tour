"use client";

import { Check, Copy, Download } from "lucide-react";
import { useState } from "react";
import { buttonClass } from "@/components/ds";
import { useToast } from "@/components/toast";
import { useT } from "@/lib/i18n/client";

export type DemoItem = { key: string; /** карта и, если запись разбита, номер части */ label: string; image: string | null; size: string; href: string; /** имя, под которым файл сохранится у игрока */ file: string };

/** Демо матча: кнопка на каждую карту и три шага, как его открыть. Команда для консоли готовая — её копируют, а не набирают */
export function DemoPanel({ items, online }: { items: DemoItem[]; /** серверный ПК на связи: выключен — скачать нельзя */ online: boolean }) {
  const t = useT();
  const toast = useToast();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (file: string) => {
    const command = `playdemo ${file.replace(/\.dem$/, "")}`;
    navigator.clipboard.writeText(command).then(
      () => {
        setCopied(file);
        toast.success(t("Скопировано — вставьте в консоль CS2 (~)"));
        setTimeout(() => setCopied(null), 1600);
      },
      () => toast.error(t("Не удалось скопировать: {cmd}", { cmd: command })),
    );
  };
  return (
    <section className="nx-part nx-panel nx-demos" id="demo">
      <header>
        <h2>{t("Запись матча (демо)")}</h2>
        <span>{t("Хранится 7 дней после игры")}</span>
      </header>
      {items.length === 0 ? (
        <p className="nx-note">{t("Записей этого матча нет: они появляются после карты и удаляются через 7 дней.")}</p>
      ) : (
        <>
          {!online && <p className="nx-note">{t("Сервер клуба сейчас выключен. Скачать запись можно будет, когда он включится.")}</p>}
          <ul className="nx-d-maps">
            {items.map((d) => (
              <li key={d.key}>
                {d.image && (
                  // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                  <img src={d.image} alt="" loading="lazy" />
                )}
                <div>
                  <strong>{d.label}</strong>
                  <span>{d.size}</span>
                </div>
                {online && (
                  <a href={d.href} rel="nofollow" className={buttonClass("primary", "md")} aria-label={`${t("Скачать")}: ${d.label}`}>
                    <Download className="size-5" /> {t("Скачать")}
                  </a>
                )}
              </li>
            ))}
          </ul>
          <ol className="nx-d-steps">
            <li>
              <b>1</b>
              <div>
                <h3>{t("Скачайте запись")}</h3>
                <p>{t("Нажмите «Скачать» у нужной карты. Файл большой, загрузка займёт несколько минут.")}</p>
              </div>
            </li>
            <li>
              <b>2</b>
              <div>
                <h3>{t("Положите файл в папку игры")}</h3>
                <p>{t("В Steam нажмите правой кнопкой на Counter-Strike 2, выберите «Управление», затем «Просмотреть локальные файлы». Откройте папку game, в ней csgo, и перенесите файл туда.")}</p>
              </div>
            </li>
            <li>
              <b>3</b>
              <div>
                <h3>{t("Запустите в CS2")}</h3>
                <p>{t("Откройте консоль клавишей ~, вставьте команду и нажмите Enter. Если консоль не открывается, включите её в настройках игры.")}</p>
                <div className="nx-d-copy">
                  {items.map((d) => (
                    <button key={d.key} type="button" onClick={() => copy(d.file)}>
                      {copied === d.file ? <Check className="size-4" /> : <Copy className="size-4" />}
                      {t("Команда для {map}", { map: d.label })}
                    </button>
                  ))}
                </div>
              </div>
            </li>
          </ol>
        </>
      )}
    </section>
  );
}
