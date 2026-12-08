import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ds";
import { awardTitle, type Award } from "@/lib/awards";
import type { T } from "@/lib/i18n/core";

/* Команда в новой версии: групповое фото состава вместо карточек, турниры полосами */

const full = (src: string) => src.replace(/_medium\.jpg$/, "_full.jpg");

// ───────────────────────── шапка

export function TeamTop({
  team,
  facts,
  nums = [],
  form = [],
  actions,
  children,
}: {
  team: { name: string; tag: string; logo_url: string | null; description?: string | null };
  facts: ReactNode[];
  nums?: { value: ReactNode; label: string }[];
  /** последние матчи, свежий слева */
  form?: ("W" | "L")[];
  actions?: ReactNode;
  /** состав */
  children?: ReactNode;
}) {
  return (
    <section className="nx-part nx-squadtop">
      <header>
        {/* eslint-disable-next-line @next/next/no-img-element -- логотип команды */}
        {team.logo_url ? <img src={team.logo_url} alt="" className="nx-tlogo" /> : <span className="nx-tlogo">{team.tag.slice(0, 4).toUpperCase()}</span>}
        <div>
          <h1>{team.name}</h1>
          <p>
            {facts.filter(Boolean).map((f, i) => (
              <span key={i}>{f}</span>
            ))}
          </p>
          {team.description && <p>{team.description}</p>}
        </div>
        {nums.length > 0 && (
          <dl>
            {nums.map((n) => (
              <div key={n.label}>
                <dd>{n.value}</dd>
                <dt>{n.label}</dt>
              </div>
            ))}
          </dl>
        )}
        {form.length > 0 && (
          <div className="nx-squadform" aria-hidden>
            {form.map((r, i) => (
              <i key={i} className={cn(r === "W" && "on")}>
                {r}
              </i>
            ))}
          </div>
        )}
        {actions && <div className="nx-squadtop-act">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

// ───────────────────────── состав

export type Face = { steam_id: string; nickname: string; avatar_url: string | null; faceit_elo?: number | null; is_banned?: boolean };
export type CrewFace = { id: string; role: string; player: Face };

const Photo = ({ p }: { p: Face }) =>
  p.avatar_url ? (
    // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
    <img src={full(p.avatar_url)} alt="" />
  ) : (
    <span>{p.nickname.slice(0, 1).toUpperCase()}</span>
  );

/** Основа — пять фото встык, под ними запасные и тренер. Свободное место ведёт туда, где его занимают */
export function TeamCrew({
  members,
  coach,
  max,
  rating,
  join,
  t,
}: {
  members: CrewFace[];
  coach: Face | null;
  max: number;
  rating?: (p: Face) => number | null | undefined;
  /** куда ведёт свободное место; null — место просто пустое */
  join: { href: string; label: string } | null;
  t: T;
}) {
  const mains = members.filter((m) => m.role !== "substitute").sort((a, b) => Number(b.role === "captain") - Number(a.role === "captain"));
  const bench = [...members.filter((m) => m.role === "substitute").map((m) => ({ p: m.player, label: t("Запас"), r: rating?.(m.player) })), ...(coach ? [{ p: coach, label: t("Тренер"), r: null }] : [])];
  return (
    <>
      <ul className="nx-squad5">
        {mains.map((m) => {
          const r = rating?.(m.player);
          return (
            <li key={m.id}>
              <Link href={`/players/${m.player.steam_id}`}>
                <Photo p={m.player} />
                <div>
                  {m.player.is_banned ? <em>{t("Заблокирован")}</em> : m.role === "captain" && <em>{t("Капитан")}</em>}
                  <strong>{m.player.nickname}</strong>
                  <small>
                    {r != null && <b>{r.toFixed(2)}</b>}
                    {m.player.faceit_elo ? `${m.player.faceit_elo} ELO` : null}
                  </small>
                </div>
              </Link>
            </li>
          );
        })}
        {Array.from({ length: Math.max(0, max - mains.length) }, (_, i) => (
          <li key={i} className="nx-squad-free">
            {join ? (
              <Link href={join.href}>
                <i aria-hidden>+</i>
                <strong>{join.label}</strong>
              </Link>
            ) : (
              <div>
                <strong>{t("Свободно")}</strong>
              </div>
            )}
          </li>
        ))}
      </ul>
      {bench.length > 0 && (
        <ul className="nx-bench">
          {bench.map(({ p, label, r }) => (
            <li key={label + p.steam_id}>
              <Link href={`/players/${p.steam_id}`}>
                <Photo p={p} />
                <div>
                  <small>{label}</small>
                  <strong>{p.nickname}</strong>
                </div>
                {r != null && <b>{r.toFixed(2)}</b>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ───────────────────────── турниры

export type TeamCup = { id: string; slug: string; name: string; note: string; /** почему заявку отклонили */ warn?: string | null };

export function TeamCups({ cups, awards, t }: { cups: TeamCup[]; awards: Award[]; t: T }) {
  return (
    <section className="nx-part nx-pcup" aria-label={t("Турниры")}>
      <h2>{t("Турниры")}</h2>
      {cups.map((c) => {
        const won = awards.filter((a) => a.tournament.id === c.id).sort((a, b) => (a.place ?? 9) - (b.place ?? 9));
        const place = won.find((a) => a.kind === "place")?.place;
        return (
          <Link key={c.id} href={`/tournaments/${c.slug}`} className={cn("nx-pcup-item", place === 1 && "nx-first")}>
            {place && <b>{place}</b>}
            <span>
              <strong>{c.name}</strong>
              {c.warn && <small>{c.warn}</small>}
              {won.length > 0 && (
                <span className="nx-pcup-tags">
                  {won.map((a) => (
                    <em key={a.kind}>{t(awardTitle(a))}</em>
                  ))}
                </span>
              )}
            </span>
            <span className="nx-pcup-note">{c.note}</span>
          </Link>
        );
      })}
    </section>
  );
}

// ───────────────────────── игрок без команды

export function NoTeam({ images, main, subs, t }: { images: Record<string, string>; main: number; subs: number; t: T }) {
  const ways = [
    { href: "/team/create", photo: images.de_inferno, title: t("Создать свою команду"), lines: [t("Вы — капитан: название, тег и логотип выбираете сами."), t("Зовёте игроков ссылкой или по нику."), t("Состав: до {main} основных и {subs} запасных.", { main, subs })], go: t("Создать команду") },
    { href: "/find", photo: images.de_mirage, title: t("Вступить в команду"), lines: [t("Смотрите команды, которым нужен игрок."), t("Отправляете заявку — решает капитан.")], go: t("Найти команду") },
    { href: "/lobbies", photo: images.de_dust2, title: t("Играть можно и без команды"), lines: [t("В лобби и Миксе составы собираются на месте — команда нужна только для турниров.")], go: t("Лобби") },
  ];
  return (
    <div className="nx-part nx-ways">
      {ways.map((w) => (
        <Link key={w.href} href={w.href}>
          {/* eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта */}
          {w.photo && <img src={w.photo} alt="" />}
          <h2>{w.title}</h2>
          <ul>
            {w.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <b>{w.go}</b>
        </Link>
      ))}
    </div>
  );
}
