import type { CSSProperties, ReactNode } from "react";
import { money } from "@/components/twenty/money";
import { seasonLabel } from "@/components/twenty/season";
import { mapLabel } from "@/lib/maps";
import type { T } from "@/lib/i18n/core";
import { seasonMinMaps, type getTwentyProfile } from "@/lib/twenty";
import { ROLES } from "@/lib/twenty-core";
import { mixTierTitle } from "@/components/twenty/bits";
import { PlayerCard } from "./player-card";
import { Skills } from "./skills";

type Profile = NonNullable<Awaited<ReturnType<typeof getTwentyProfile>>>;

/**
 * Верх профиля: карточка, ник, действия, цифры микса, сезон и навыки на фото коронной карты; ниже — строка фактов.
 * Подписка видна плашкой уровня и полосой его цвета. Кто микс не играл (mix null), у того только фото и факты.
 */
export function ProfileHero({
  player,
  mix,
  plus,
  admin,
  photo,
  actions,
  info,
  t,
}: {
  player: { steam_id: string; nickname: string; avatar_url: string | null };
  mix: Profile | null;
  plus: { label: string; color: string } | null;
  admin: boolean;
  photo: string | null;
  actions: ReactNode;
  info: { label: string; value: ReactNode }[];
  t: T;
}) {
  const row = mix?.row;
  const season = mix?.season;
  const need = season ? seasonMinMaps(season.key) : 0;
  const face = player.avatar_url?.replace(/_medium\.jpg$/, "_full.jpg") ?? null;
  const stats: [string, string | number][] = row
    ? [
        ["K/D", row.kd.toFixed(2)],
        ["ADR", Math.round(row.adr)],
        ["HS%", `${Math.round(row.hsPct)}%`],
        [t("Победы"), row.matches ? `${Math.round((100 * row.wins) / row.matches)}%` : "—"],
        [t("Клатчи"), row.clutches],
        [t("Карт"), row.maps],
      ]
    : [];
  return (
    <section className="nx-part nx-prof" style={plus ? ({ "--plus": plus.color } as CSSProperties) : undefined}>
      <div className={row ? "nx-prof-top" : "nx-prof-top nx-prof-plain"}>
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
          <img src={photo} alt="" className="nx-prof-photo" />
        )}
        <div className="nx-prof-card">
          {row ? (
            <PlayerCard still p={{ steam_id: player.steam_id, nickname: player.nickname, avatar_url: face, rating: row.rating, maps: row.maps, adr: row.adr, role: row.role ? t(ROLES[row.role].label) : null, tier: { ...row.tier, title: mixTierTitle(row.tier, t) } }} place={0} labels={{ adr: "ADR", maps: t("карт") }} />
          ) : face ? (
            // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
            <img src={face} alt="" className="nx-cut" />
          ) : (
            <span className="nx-cut">{player.nickname.slice(0, 1).toUpperCase()}</span>
          )}
        </div>
        <div className="nx-prof-main">
          {(plus || admin) && (
            <div className="nx-prof-tags">
              {plus && <span style={{ background: plus.color }}>PLUS · {plus.label}</span>}
              {admin && <span>{t("Администратор")}</span>}
            </div>
          )}
          <h1>{player.nickname}</h1>
          <p>{mix ? [t("Микс · {place} место из {total}", { place: mix.place, total: mix.total }), row?.best && t("лучшая карта {map}", { map: mapLabel(row.best.map) })].filter(Boolean).join(" · ") : t("В Миксе пока не играл")}</p>
          {actions && <div className="nx-prof-actions">{actions}</div>}
        </div>
        {row?.radar && (
          <div className="nx-prof-radar">
            <Skills values={row.radar} t={t} />
          </div>
        )}
      </div>

      {row && (
        <div className="nx-prof-row">
          <dl>
            {stats.map(([label, value]) => (
              <div key={label}>
                <dd>{value}</dd>
                <dt>{label}</dt>
              </div>
            ))}
          </dl>
          {row.form.length > 0 && (
            <div className="nx-form" role="img" aria-label={`${t("Последние матчи")}: ${[...row.form].reverse().join(" ")}`}>
              <span>{t("Последние матчи")}</span>
              {/* свежий матч справа */}
              {[...row.form].reverse().map((r, i) => (
                <i key={i} className={r === "W" ? "nx-won" : undefined}>
                  {r}
                </i>
              ))}
            </div>
          )}
          {season && (
            <div className="nx-hero-season">
              <span>{seasonLabel(season.key, t)}</span>
              <b>{season.qualified ? [t("{n} место", { n: season.place }), season.prize != null && money(season.prize, t)].filter(Boolean).join(" · ") : t("{n} из {total} карт до зачёта", { n: season.maps, total: need })}</b>
              <i style={{ width: `${Math.min(100, (100 * season.maps) / need)}%` }} aria-hidden />
            </div>
          )}
        </div>
      )}

      <dl className="nx-prof-info">
        {info.map((x) => (
          <div key={x.label}>
            <dt>{x.label}</dt>
            <dd>{x.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
