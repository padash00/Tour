import { Download, Monitor, RotateCcw, ShieldCheck, UserRound } from "lucide-react";
import { BrandLogo } from "@/components/brand";
import type { T } from "@/lib/i18n/core";

/**
 * Шапка страницы античита: слева — что это и кнопка скачать, справа — само окно F16 Guard, каким его видит игрок
 * (свёрстано тем же стилем, что ui/index.html клиента), снизу — живые цифры.
 */
export function GuardHero({
  t,
  version,
  size,
  online,
  nickname,
  avatar,
}: {
  t: T;
  version: string | null;
  size: string | null;
  online: number;
  nickname: string | null;
  avatar: string | null;
}) {
  return (
    <section className="gx-hero">
      <div className="gx-copy">
        <span className="gx-eyebrow">{t("Античит F16 Arena")}</span>
        <h1>F16 Guard</h1>
        <p className="gx-lead">{t("Сначала Guard, потом игра — как у FACEIT. В лобби и турнирах с античитом сервер пускает только игроков с работающим Guard на том же компьютере.")}</p>
        <div className="gx-cta">
          <a href="/guard/F16Guard.exe" download className="gx-download">
            <Download className="size-5" />
            {t("Скачать для Windows")}
          </a>
          <a href="#how" className="gx-ghost">
            {t("Как начать")}
          </a>
        </div>
        <ul className="gx-facts">
          <li>
            <Monitor className="size-4" />
            Windows 10 / 11
          </li>
          <li>
            <RotateCcw className="size-4" />
            {t("без перезагрузки")}
          </li>
          <li>
            <ShieldCheck className="size-4" />
            {t("без драйвера и прав администратора")}
          </li>
        </ul>
      </div>

      {/* окно Guard — как у игрока */}
      <div className="gx-window" aria-hidden>
        <div className="gx-titlebar">
          <span className="gx-dot" />
          F16 Guard
        </div>
        <div className="gx-head">
          <BrandLogo height={18} variant="white" />
          <span className="gx-tab">GUARD</span>
        </div>
        <div className="gx-body">
          <div className="gx-acc">
            {avatar ? (
              // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
              <img src={avatar} alt="" />
            ) : (
              <span className="gx-ava">
                <UserRound className="size-6" />
              </span>
            )}
            <div>
              <b>{nickname ?? t("Ваш ник")}</b>
              <small>{t("вошёл через F16 Arena")}</small>
            </div>
          </div>
          <div className="gx-chips">
            {["Secure Boot", "TPM 2.0", t("Целостность памяти")].map((c) => (
              <span key={c}>
                <i />
                {c}
              </span>
            ))}
          </div>
        </div>
        <div className="gx-status">
          <span className="gx-on" />
          <b>{t("Защита работает")}</b>
          <em>{t("CS2 запущена")}</em>
        </div>
      </div>

      <dl className="gx-stats">
        {version && (
          <div>
            <dd>{version}</dd>
            <dt>{t("версия")}</dt>
          </div>
        )}
        <div>
          <dd>{online}</dd>
          <dt>{t("сейчас под защитой")}</dt>
        </div>
        {size && (
          <div>
            <dd>
              {size.replace(".", ",")} <small>{t("МБ")}</small>
            </dd>
            <dt>{t("один файл")}</dt>
          </div>
        )}
        <div>
          <dd>
            0,02 <small>%</small>
          </dd>
          <dt>{t("нагрузка на ПК во время игры")}</dt>
        </div>
      </dl>
    </section>
  );
}
