"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { buttonClass, cn } from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import { ROLES, type MixTierInfo, type RadarKey, type RoleKey } from "@/lib/twenty-core";
import { mixTierTitle } from "@/components/twenty/bits";
import { PlayerCard } from "./player-card";
import { SkillsDuel } from "./skills";

export type BoardPlayer = {
  steam_id: string;
  nickname: string;
  avatar_url: string | null;
  rating: number;
  maps: number;
  matches: number;
  wins: number;
  kd: number;
  adr: number;
  hsPct: number;
  clutches: number;
  role: RoleKey | null;
  tier: MixTierInfo;
  radar: Record<RadarKey, number> | null;
  qualified: boolean;
};

/** Верх страницы: сезон (или вечер) и три призовых места */
export type BoardSeason = { title: string; text: string; daysLeft: number | null; /** вечер одного лобби: сколько матчей сыграно */ matches?: number; /** суммы призов готовым текстом; null — призов нет */ prizes: string[] | null; emptyText: string };

/** сколько карточек видно сразу; остальные — по кнопке */
const FIRST = 15;

/** Все игроки микса карточками: поиск, роли, сравнение двоих. Таблица — вторым видом, приходит готовой с сервера */
export function MixBoard({ season, players, need, startTable, table }: { season: BoardSeason; players: BoardPlayer[]; /** карт до зачёта сезона; 0 — не сезон */ need: number; startTable: boolean; table: ReactNode }) {
  const t = useT();
  const [asTable, setAsTable] = useState(startTable);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<RoleKey | null>(null);
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);

  const roles = useMemo(() => (Object.keys(ROLES) as RoleKey[]).map((key) => ({ key, n: players.filter((p) => p.role === key).length })).filter((r) => r.n > 0), [players]);
  const q = query.trim().toLowerCase();
  const found = players.map((p, place) => ({ p, place })).filter(({ p }) => (!role || p.role === role) && (!q || p.nickname.toLowerCase().includes(q)));
  // тройка лидеров уже стоит сверху — в общем списке её показываем только при поиске и выборе роли
  const top = players.filter((p) => p.qualified).slice(0, 3);
  const rest = q || role ? found : found.filter(({ p }) => !top.includes(p));
  const shown = all || q || role ? rest : rest.slice(0, FIRST);
  // ближе всех к зачёту: этим игрокам осталось доиграть несколько карт
  const chase = need > 0 ? players.filter((p) => !p.qualified && p.maps < need).sort((a, b) => b.maps - a.maps || b.rating - a.rating).slice(0, 3) : [];
  const pair = picked.map((id) => players.find((p) => p.steam_id === id)).filter((p): p is BoardPlayer => !!p);

  const toggle = (id: string) => setPicked((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v.slice(-1), id]));
  // выбрали второго — сразу показываем сравнение
  useEffect(() => {
    if (picked.length === 2 && !dialog.current?.open) dialog.current?.showModal();
  }, [picked]);

  const card = (p: BoardPlayer, place: number) => <PlayerCard p={{ ...p, role: p.role ? t(ROLES[p.role].label) : null, tier: { ...p.tier, title: mixTierTitle(p.tier, t) } }} place={place} labels={{ adr: "ADR", maps: t("карт") }} />;
  const compare = (p: BoardPlayer) => (
    <button type="button" aria-pressed={picked.includes(p.steam_id)} aria-label={`${t("Сравнить")}: ${p.nickname}`} onClick={() => toggle(p.steam_id)}>
      {picked.includes(p.steam_id) ? t("Выбран") : t("Сравнить")}
    </button>
  );

  return (
    <div className="nx-part">
      <section className="nx-top" aria-label={season.title}>
        <div className="nx-panel nx-dark nx-season">
          <h2>{season.title}</h2>
          {season.daysLeft != null && (
            <p className="nx-days">
              <b>{season.daysLeft}</b> {t.plural(season.daysLeft, "день до конца сезона", "дня до конца сезона", "дней до конца сезона")}
            </p>
          )}
          {season.matches != null && (
            <p className="nx-days">
              <b>{season.matches}</b> {t.plural(season.matches, "матч за вечер", "матча за вечер", "матчей за вечер")}
            </p>
          )}
          {chase.length > 0 && (
            <div>
              <p>{t("Скоро попадут в зачёт")}</p>
              <ul className="nx-chase">
                {chase.map((p) => (
                  <li key={p.steam_id}>
                    <Link href={`/players/${p.steam_id}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- аватар Steam */}
                      {p.avatar_url ? <img src={p.avatar_url} alt="" /> : <span>{p.nickname.slice(0, 1).toUpperCase()}</span>}
                      <strong>{p.nickname}</strong>
                      <b>
                        {p.maps}/{need}
                      </b>
                      <i aria-hidden>
                        <u style={{ width: `${(100 * p.maps) / need}%` }} />
                      </i>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p>{season.text}</p>
        </div>
        <ol className="nx-places">
          {[0, 1, 2].map((i) => (
            <li key={i} className={cn(top[i] && picked.includes(top[i].steam_id) && "nx-picked")}>
              {top[i] ? card(top[i], i) : <div className="nx-vacant">{season.emptyText}</div>}
              <div className="nx-place">
                <span>
                  {t("{n} место", { n: i + 1 })} {season.prizes?.[i] && <b>{season.prizes[i]}</b>}
                </span>
                {top[i] && compare(top[i])}
              </div>
            </li>
          ))}
        </ol>
      </section>
    <section aria-label={t("Все игроки")}>
      <div className="nx-title">
        <h2>{t("Все игроки")}</h2>
        <div className="nx-seg">
          <button type="button" aria-pressed={!asTable} onClick={() => setAsTable(false)}>
            {t("Карточки")}
          </button>
          <button type="button" aria-pressed={asTable} onClick={() => setAsTable(true)}>
            {t("Таблица")}
          </button>
        </div>
      </div>

      {asTable ? (
        table
      ) : (
        <>
          <div className="nx-filter">
            <label className="nx-search">
              <Search className="size-5" aria-hidden />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Найти игрока")} aria-label={t("Найти игрока")} />
            </label>
            <div className="nx-roles">
              <button type="button" aria-pressed={!role} onClick={() => setRole(null)}>
                {t("Все роли")}
              </button>
              {roles.map((r) => (
                <button key={r.key} type="button" aria-pressed={role === r.key} title={t(ROLES[r.key].hint)} onClick={() => setRole(role === r.key ? null : r.key)}>
                  {t(ROLES[r.key].label)} <span>{r.n}</span>
                </button>
              ))}
            </div>
          </div>

          {shown.length === 0 && <p className="nx-panel nx-none">{t("Никого не нашли")}</p>}
          <div className="nx-board">
            {shown.map(({ p, place }) => (
              <div key={p.steam_id} className={cn(picked.includes(p.steam_id) && "nx-picked")}>
                {card(p, place)}
                <div className="nx-place">
                  <span>{p.qualified ? t("{n} место", { n: place + 1 }) : t("до зачёта {n}", { n: Math.max(0, need - p.maps) })}</span>
                  {compare(p)}
                </div>
              </div>
            ))}
          </div>
          {shown.length < rest.length && (
            <button type="button" className={buttonClass("secondary", "md", "mt-5")} onClick={() => setAll(true)}>
              {t("Показать всех: {n}", { n: rest.length })}
            </button>
          )}
          {pair.length === 1 && (
            <div className="nx-pick" role="status">
              <span>{t("{name}: выберите второго игрока", { name: pair[0].nickname })}</span>
              <button type="button" onClick={() => setPicked([])}>
                {t("Отмена")}
              </button>
            </div>
          )}
        </>
      )}

    </section>
      <dialog ref={dialog} className="nx-dialog" aria-label={t("Сравнение")} onClose={() => setPicked([])} onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}>
        {pair.length === 2 && <Versus a={pair[0]} b={pair[1]} onClose={() => dialog.current?.close()} />}
      </dialog>
    </div>
  );
}

function Versus({ a, b, onClose }: { a: BoardPlayer; b: BoardPlayer; onClose: () => void }) {
  const t = useT();
  const winRate = (p: BoardPlayer) => (p.matches ? Math.round((100 * p.wins) / p.matches) : 0);
  // выделяем лучшее из двух; число карт — не «лучше», просто справка
  const lines: { label: string; get: (p: BoardPlayer) => number; show?: (v: number) => string; plain?: boolean }[] = [
    { label: t("Рейтинг"), get: (p) => p.rating, show: (v) => v.toFixed(2) },
    { label: "K/D", get: (p) => p.kd, show: (v) => v.toFixed(2) },
    { label: "ADR", get: (p) => Math.round(p.adr) },
    { label: "HS%", get: (p) => Math.round(p.hsPct), show: (v) => `${v}%` },
    { label: t("Победы"), get: winRate, show: (v) => `${v}%` },
    { label: t("Клатчи"), get: (p) => p.clutches, plain: true },
    { label: t("Карт"), get: (p) => p.maps, plain: true },
  ];
  return (
    <div className="nx-versus">
      <button type="button" className="nx-close" onClick={onClose} aria-label={t("Закрыть")}>
        <X className="size-5" />
      </button>
      {[a, b].map((p, i) => (
        <div key={p.steam_id} className="nx-side">
          <PlayerCard p={{ ...p, role: p.role ? t(ROLES[p.role].label) : null, tier: { ...p.tier, title: mixTierTitle(p.tier, t) } }} place={i} labels={{ adr: "ADR", maps: t("карт") }} />
        </div>
      ))}
      <div className="nx-middle">
        {a.radar && b.radar ? (
          <SkillsDuel a={a.radar} b={b.radar} t={t} />
        ) : (
          <p className="nx-note">{t("Навыки появятся, когда оба сыграют от 3 карт.")}</p>
        )}
        <table>
          <tbody>
            {lines.map((l) => {
              const x = l.get(a);
              const y = l.get(b);
              const show = l.show ?? String;
              return (
                <tr key={l.label}>
                  <td className={cn(!l.plain && x > y && show(x) !== show(y) && "nx-best")}>{show(x)}</td>
                  <th scope="row">{l.label}</th>
                  <td className={cn(!l.plain && y > x && show(x) !== show(y) && "nx-best")}>{show(y)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
