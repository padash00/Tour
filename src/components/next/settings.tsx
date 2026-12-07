import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ds";
import { SettingsNav } from "@/components/me/settings-nav";
import type { T } from "@/lib/i18n/core";
import { PREMIUM_LEVELS, type PremiumLevel } from "@/lib/premium";

/* Настройки игрока в новой версии: шапка с лицом, разделы вкладками, содержимое во всю ширину */

const full = (src: string | null) => src?.replace(/_medium\.jpg$/, "_full.jpg") ?? null;

export function SettingsFrame({ player, children, t }: { player: { steam_id: string; nickname: string; avatar_url: string | null } | null; children: ReactNode; t: T }) {
  return (
    <div className="nx-set">
      {player && (
        <header className="nx-part">
          {player.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element -- аватар игрока
            <img src={full(player.avatar_url)!} alt="" className="nx-cut" />
          ) : (
            <span className="nx-cut">{player.nickname.slice(0, 1).toUpperCase()}</span>
          )}
          <div>
            <p>{t("Настройки")}</p>
            <strong>{player.nickname}</strong>
          </div>
          <Link href={`/players/${player.steam_id}`}>{t("Мой профиль")}</Link>
        </header>
      )}
      <SettingsNav isNew />
      <div className="nx-set-body">{children}</div>
    </div>
  );
}

// ───────────────────────── профиль

export function AvatarAndNick({ player, avatarNote, nickNote, upload, remove, nick, t }: { player: { nickname: string; avatar_url: string | null }; avatarNote: string; nickNote: string; upload: ReactNode; remove: ReactNode; nick: ReactNode; t: T }) {
  return (
    <section className="nx-part nx-me-card">
      {player.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- аватар игрока
        <img src={full(player.avatar_url)!} alt="" />
      ) : (
        <span>{player.nickname.slice(0, 1).toUpperCase()}</span>
      )}
      <div>
        <h2>{t("Ник на сайте")}</h2>
        {nick}
        <p>{nickNote}</p>
        <h2>{t("Аватар")}</h2>
        {upload}
        <p>{avatarNote}</p>
        {remove}
      </div>
    </section>
  );
}

// ───────────────────────── привязки

export type LinkItem = { name: string; on: boolean; value: ReactNode; text: string; action?: ReactNode };

export function LinkCards({ items, t }: { items: LinkItem[]; t: T }) {
  return (
    <div className="nx-part nx-links">
      {items.map((x) => (
        <section key={x.name} className={cn(x.on && "nx-on")}>
          <header>
            <h2>{x.name}</h2>
            <em>{x.on ? t("Привязан") : t("Не привязан")}</em>
          </header>
          <strong>{x.value}</strong>
          <p>{x.text}</p>
          {x.action && <div>{x.action}</div>}
        </section>
      ))}
    </div>
  );
}

// ───────────────────────── подписка

export function PlusView({
  on,
  title,
  how,
  level,
  next,
  tenure,
  done,
  perks,
  gift,
  t,
}: {
  on: boolean;
  title: string;
  /** как оформить или продлить */
  how: string[];
  level: PremiumLevel;
  next: PremiumLevel | null;
  tenure: number;
  /** процент до следующего уровня */
  done: number;
  perks: { icon: ReactNode; title: string; text: string }[];
  gift: ReactNode;
  t: T;
}) {
  const at = PREMIUM_LEVELS.findIndex((l) => l.key === level.key);
  return (
    <div className="nx-part nx-plus" style={{ "--lvl": level.color } as React.CSSProperties}>
      <section className="nx-plus-top">
        <div>
          <p>{t("Подписка F16")}</p>
          <h2>{title}</h2>
          {how.length > 1 ? (
            <ol>
              {how.map((x, i) => (
                <li key={x}>
                  <b>{i + 1}</b>
                  {x}
                </li>
              ))}
            </ol>
          ) : (
            <p>{how[0]}</p>
          )}
        </div>
        {on && (
          <div>
            <p>{t("Ваш уровень")}</p>
            <strong>{level.label}</strong>
            <p>{next ? t("{n} из {m} дней до {level}", { n: tenure, m: next.days, level: next.label }) : t("{n} дней стажа — высший уровень", { n: tenure })}</p>
          </div>
        )}
      </section>
      <ol className="nx-levels" aria-label={t("Уровень подписки")}>
        {PREMIUM_LEVELS.map((l, i) => (
          <li key={l.key} style={{ "--c": l.color } as React.CSSProperties} className={cn(on && i <= at && "nx-got")}>
            <strong>{l.label}</strong>
            <span>{l.days === 0 ? t("с первого дня") : t("от {n} дней", { n: l.days })}</span>
            {/* полоса показывает путь к следующему уровню */}
            <i aria-hidden>
              <u style={{ width: `${!on || i > at ? 0 : i < at ? 100 : done}%` }} />
            </i>
          </li>
        ))}
      </ol>
      <ul className="nx-perks">
        {perks.map((p) => (
          <li key={p.title}>
            <span>{p.icon}</span>
            <div>
              <strong>{p.title}</strong>
              <p>{p.text}</p>
            </div>
          </li>
        ))}
      </ul>
      {gift && (
        <section className="nx-panel nx-gift">
          <h2>{t("Подарить подписку")}</h2>
          <p>{t("Дни возьмутся из вашего срока: у вас он уменьшится, у друга прибавится.")}</p>
          {gift}
        </section>
      )}
    </div>
  );
}
