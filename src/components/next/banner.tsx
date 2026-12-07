import Link from "next/link";
import { buttonClass } from "@/components/ds";
import { money } from "@/components/twenty/money";
import { seasonDaysLeft, seasonLabel } from "@/components/twenty/season";
import type { T } from "@/lib/i18n/core";
import { playersNeeded, potBank } from "@/lib/lobby-settings";
import type { listOpenLobbies } from "@/lib/lobby";
import { SEASON_PRIZES, seasonMinMaps } from "@/lib/twenty";

type OpenLobby = Awaited<ReturnType<typeof listOpenLobbies>>[number];

export type BannerLeader = { steam_id: string; nickname: string; avatar_url: string | null; rating: number };

/**
 * Баннер главной во всю ширину. Открыт микс — сколько мест занято, банк и вход; нет — призовой фонд сезона.
 * quiet — рядом уже есть главное действие (запись на сбор), здесь оранжевой кнопки нет.
 */
export function HomeBanner({ lobby, season, image, quiet, leaders = [], t }: { lobby: OpenLobby | null; season: string; image: string | null; quiet: boolean; /** кто сейчас на призовых местах — вместо фото карты */ leaders?: BannerLeader[]; t: T }) {
  const need = lobby ? playersNeeded(lobby.settings) : 0;
  const bank = lobby && lobby.settings.pot_fee > 0 ? potBank(lobby.settings) : 0;
  const playing = lobby?.status === "playing";
  const days = seasonDaysLeft(season);
  const fund = SEASON_PRIZES.reduce((a, b) => a + b, 0);
  return (
    <section className="nx-banner">
      {leaders.length === 3 ? (
        <ol className="nx-banner-top">
          {leaders.map((p, i) => (
            <li key={p.steam_id}>
              <Link href={`/players/${p.steam_id}`}>
                {p.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                  <img src={p.avatar_url.replace(/_medium\.jpg$/, "_full.jpg")} alt="" />
                ) : (
                  <span className="nx-banner-letter">{p.nickname.slice(0, 1).toUpperCase()}</span>
                )}
                <b>{money(SEASON_PRIZES[i], t)}</b>
                <strong>{p.nickname}</strong>
                <small>
                  {t("{n} место", { n: i + 1 })} · {p.rating.toFixed(2)}
                </small>
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        image && (
          // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
          <img src={image} alt="" />
        )
      )}
      <div>
        {lobby ? (
          <>
            <p className="nx-banner-tag">{playing ? t("Идут матчи") : t("Идёт набор")}</p>
            <h2>{t("Микс на {n} игроков", { n: need })}</h2>
            <p>{[`#${lobby.code}`, lobby.host?.nickname, `BO${lobby.settings.best_of}`, lobby.visibility === "closed" && t("по паролю")].filter(Boolean).join(" · ")}</p>
            <dl>
              <div>
                <dd>
                  {lobby.pool}/{need}
                </dd>
                <dt>{t("игроков")}</dt>
              </div>
              {bank > 0 && (
                <div>
                  <dd>{money(bank, t)}</dd>
                  <dt>{t("банк")}</dt>
                </div>
              )}
            </dl>
            <div className="nx-actions">
              <Link href={`/lobby/${lobby.code}`} className={buttonClass(quiet ? "secondary" : "primary", "lg")}>
                {playing ? t("Смотреть матчи") : t("Войти в лобби")}
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="nx-banner-tag">{t("Сезон: {name}", { name: seasonLabel(season, t) })}</p>
            <h2>{t("Играй микс, забирай призы")}</h2>
            <p>{t("Призы получают те, кто сыграл за месяц от {n} карт.", { n: seasonMinMaps(season) })}</p>
            <dl>
              <div>
                <dd>{money(fund, t)}</dd>
                <dt>{t("призовой фонд")}</dt>
              </div>
              <div>
                <dd>{days}</dd>
                <dt>{t.plural(days, "день до конца сезона", "дня до конца сезона", "дней до конца сезона")}</dt>
              </div>
            </dl>
            <div className="nx-actions">
              <Link href="/twenty" className={buttonClass(quiet ? "secondary" : "primary", "lg")}>
                {t("Перейти в Микс")}
              </Link>
              <Link href="/tg" className="nx-ghost">
                {t("Telegram-чат")}
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
