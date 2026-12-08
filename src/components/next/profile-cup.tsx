import Link from "next/link";
import { cn } from "@/components/ds";
import { fmt, weaponName } from "@/components/stats-format";
import { awardTitle, type Award } from "@/lib/awards";
import { mapName } from "@/lib/format";
import type { T } from "@/lib/i18n/core";
import type { ProgressItem } from "@/lib/progress";
import type { HeadToHead, PlayerAgg, WeaponStat } from "@/lib/stats";

/* Профиль, новая версия: сыгранные игры карточками на фото карты, турниры, карты, оружие, соперники */

const Photo = ({ src }: { src: string | null | undefined }) =>
  src ? (
    // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
    <img src={src} alt="" loading="lazy" />
  ) : null;

// ───────────────────────── игра карточкой

export type GameCardData = { key: string; href: string; photo: string | null; /** null — ничья, undefined — исход не показываем */ won: boolean | null | undefined; score: string; title: string; sub: string; stats: [value: string, label: string][]; /** вторая ссылка под карточкой */ more?: { href: string; label: string } };

export function GameCards({ games, t }: { games: GameCardData[]; t: T }) {
  return (
    <div className="nx-part nx-plays">
      {games.map((g) => {
        const card = (
          <Link key={g.key} href={g.href} className={cn(g.won && "nx-play-won", g.won === undefined && "nx-play-plain")}>
            <span className="nx-play-top">
              <Photo src={g.photo} />
              <b>{g.score}</b>
              {g.won !== undefined && <em>{g.won === null ? t("Ничья") : g.won ? t("Победа") : t("Поражение")}</em>}
            </span>
            <strong>{g.title}</strong>
            <small>{g.sub}</small>
            <span className="nx-play-stats">
              {g.stats.map(([v, l]) => (
                <span key={l}>
                  <b>{v}</b> {l}
                </span>
              ))}
            </span>
          </Link>
        );
        return g.more ? (
          <div key={g.key}>
            {card}
            <Link href={g.more.href}>{g.more.label}</Link>
          </div>
        ) : (
          card
        );
      })}
    </div>
  );
}

// ───────────────────────── турниры

export function ProfileCups({ agg, progress, awards, t }: { agg: PlayerAgg; progress: ProgressItem[]; awards: Award[]; t: T }) {
  const entries = agg.firstKills + agg.firstDeaths;
  const cells: [string | number, string][] = [
    [fmt.r(agg.rating), t("Рейтинг")],
    [agg.kd.toFixed(2), "K/D"],
    [fmt.d1(agg.adr), "ADR"],
    [fmt.pct(agg.kast), "KAST"],
    [agg.kills, t("Убийства")],
    ...(entries ? ([[agg.firstKills, t("Первые убийства")]] as [number, string][]) : []),
    [agg.k3 + agg.k4 + agg.k5, t("Раунды с 3+ убийствами")],
    [agg.maps, t("Карты")],
  ];
  return (
    <section className="nx-part nx-pcup" aria-label={t("Турниры")}>
      <h2>{t("Турниры")}</h2>
      {progress.map((p) => {
        const won = awards.filter((a) => a.tournament.id === p.tournament.id).sort((a, b) => (a.place ?? 9) - (b.place ?? 9));
        return (
          <Link key={p.tournament.id} href={`/tournaments/${p.tournament.slug}`} className={cn("nx-pcup-item", p.place === 1 && "nx-first")}>
            {p.place && <b>{p.place}</b>}
            <span>
              <strong>{p.tournament.name}</strong>
              {won.length > 0 && (
                <span className="nx-pcup-tags">
                  {won.map((a) => (
                    <em key={a.kind}>{t(awardTitle(a))}</em>
                  ))}
                </span>
              )}
            </span>
            {/* единственный турнир: его цифры и есть общие, второй раз их не пишем */}
            {progress.length > 1 && (
              <span className="nx-pcup-nums">
                <span>
                  <b>{p.rating.toFixed(2)}</b> {t("Рейтинг")}
                </span>
                <span>
                  <b>{p.kd.toFixed(2)}</b> K/D
                </span>
                <span>
                  <b>{p.adr.toFixed(1)}</b> ADR
                </span>
              </span>
            )}
          </Link>
        );
      })}
      <dl>
        {cells.map(([v, l]) => (
          <div key={l}>
            <dd>{v}</dd>
            <dt>{l}</dt>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ───────────────────────── карты

export function ProfileMaps({ maps, images, title, t }: { title?: string; maps: { map: string; played: number; wins: number; rating: number }[]; images: Record<string, string>; t: T }) {
  if (!maps.length) return null;
  return (
    <section className="nx-part">
      <div className="nx-over-title">
        <h2>{title ?? t("Карты на турнирах")}</h2>
      </div>
      <ul className="nx-pmaps">
        {maps.map((m) => (
          <li key={m.map}>
            <Photo src={images[m.map]} />
            <b>{fmt.r(m.rating)}</b>
            <strong>{mapName(m.map)}</strong>
            <small>{t("{wins}/{played} побед", { wins: m.wins, played: m.played })}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ───────────────────────── оружие

const GUN_IMG = "https://raw.githubusercontent.com/Nereziel/cs2-WeaponPaints/main/website/img/skins/";
/** Имя файла картинки; ножи в статистике записаны по-разному, показываем один */
const gunImage = (raw: string) => {
  const w = raw.replace(/^weapon_/, "").toLowerCase();
  if (w.startsWith("knife") || w === "bayonet") return `${GUN_IMG}weapon_knife_karambit.png`;
  return /^(hegrenade|molotov|incgrenade|inferno|flashbang|smokegrenade|decoy|taser|planted_c4|world)$/.test(w) ? null : `${GUN_IMG}weapon_${w}.png`;
};

export function ProfileGuns({ weapons, t }: { weapons: WeaponStat[]; t: T }) {
  const merged = new Map<string, WeaponStat & { name: string }>();
  for (const w of weapons) {
    const name = weaponName(w.weapon, t);
    const cur = merged.get(name);
    if (cur) {
      cur.kills += w.kills;
      cur.hs += w.hs;
    } else merged.set(name, { ...w, name });
  }
  const list = [...merged.values()].sort((a, b) => b.kills - a.kills).slice(0, 7);
  if (!list.length) return null;
  return (
    <section className="nx-part">
      <div className="nx-over-title">
        <h2>{t("Оружие на турнирах")}</h2>
      </div>
      <ul className="nx-pguns">
        {list.map((w) => {
          const img = gunImage(w.weapon);
          return (
            <li key={w.name}>
              {/* eslint-disable-next-line @next/next/no-img-element -- картинка оружия, тот же источник, что в разделе «Скины» */}
              {img && <img src={img} alt="" loading="lazy" />}
              <strong>{w.name}</strong>
              <b>{w.kills}</b>
              <small>{t("в голову {n}", { n: fmt.pct((100 * w.hs) / Math.max(1, w.kills)) })}</small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ───────────────────────── соперники

export function ProfileRivals({ items, title, t }: { title?: string; items: HeadToHead[]; t: T }) {
  if (!items.length) return null;
  return (
    <section className="nx-part">
      <div className="nx-over-title">
        <h2>{title ?? t("Против кого играл на турнирах")}</h2>
      </div>
      <div className="nx-others">
        {items.map((h) => (
          <Link key={h.opponent.id} href={h.href}>
            {/* eslint-disable-next-line @next/next/no-img-element -- логотип команды */}
            {h.opponent.logo_url ? <img src={h.opponent.logo_url} alt="" className="nx-tlogo" loading="lazy" /> : <span className="nx-tlogo">{h.opponent.tag.slice(0, 4).toUpperCase()}</span>}
            <div className="flex-1">
              <strong>{h.opponent.name}</strong>
              <small>
                {t("карты")} {h.mapWins}:{h.maps - h.mapWins}
              </small>
            </div>
            <b>
              {h.wins}:{h.matches - h.wins}
            </b>
          </Link>
        ))}
      </div>
    </section>
  );
}
