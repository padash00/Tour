import Link from "next/link";
import { Crown } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { EmptyState, cn } from "@/components/ds";
import { SelectNav } from "@/components/public/select-nav";
import { heatTone } from "@/components/twenty/bits";
import { money } from "@/components/twenty/money";
import { SORT_VALUE, type SortKey, type Who } from "@/components/twenty/tabs";
import { formatDate } from "@/lib/format";
import type { T } from "@/lib/i18n/core";
import { mapLabel } from "@/lib/maps";
import { DUO_MIN, MAP_MIN, ROLE_MIN_MAPS, type AchievementBoard, type Duo, type MapBoard, type RecordItem, type TwentyRow } from "@/lib/twenty";
import { ACH_GROUPS, RADAR_AXES, RECORDS, ROLES, weaponBoards, type RoleKey, type Tier, type WeaponGroupKey } from "@/lib/twenty-core";
import { PlayerCard } from "./player-card";
import { SkillsDuel } from "./skills";

/* Вкладки «Микса» в новой версии. Данные те же, что у components/twenty, расположение другое. */

const full = (src: string | null) => src?.replace(/_medium\.jpg$/, "_full.jpg") ?? null;
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);

function Face({ src, name }: { src: string | null; name: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
  return src ? <img src={src} alt="" className="nx-cut" loading="lazy" /> : <span className="nx-cut">{name.slice(0, 1).toUpperCase()}</span>;
}

function Head({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  return (
    <div className="nx-title nx-t-head">
      <div>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      {children}
    </div>
  );
}

// ───────────────────────── таблица игроков

type TableRow = { steam_id: string; name: string | null; place: number | null; rating: number; trend?: number | null; notes: string[]; prize?: string | null; cells: { text: string; tone?: "up" | "down" }[] };

/** Таблица микса: место скошенной плашкой, под ником — роль и коронная карта, рейтинг с полосой */
function PlayersTable({ rows, columns, who, me, t }: { rows: TableRow[]; columns: { label: string; href?: string; sorted?: boolean; hint?: string }[]; who: Who; me: string | null; t: T }) {
  return (
    <div className="nx-m-squad nx-t-table">
      <div className="nx-m-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{t("Игрок")}</th>
              {columns.map((c) => (
                <th key={c.label} scope="col" title={c.hint} aria-sort={c.sorted ? "descending" : undefined}>
                  {c.href ? (
                    <Link href={c.href} scroll={false} title={t("Сортировать по столбцу «{name}»", { name: c.label })}>
                      {c.label}
                    </Link>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const p = who(r.steam_id, r.name);
              const notes = [r.steam_id === me && t("вы"), p.admin && t("Админ"), p.premium && "Plus"].filter((x): x is string => !!x);
              return (
                <tr key={r.steam_id} className={cn(r.steam_id === me && "nx-t-me")}>
                  <td>{r.place == null ? <span title={t("Вне зачёта сезона")}>—</span> : <b className={cn("nx-place-n", r.place <= 3 && `nx-place-${r.place}`)}>{r.place}</b>}</td>
                  <th scope="row">
                    <Link href={`/players/${r.steam_id}`}>
                      {p.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                        <img src={p.avatar_url} alt="" className="nx-face" loading="lazy" />
                      ) : (
                        <span className="nx-face">{p.nickname.slice(0, 1).toUpperCase()}</span>
                      )}
                      <span>
                        <strong>
                          {p.nickname}
                          {r.prize && <em>{r.prize}</em>}
                        </strong>
                        <small>
                          {notes.length > 0 && <mark>{notes.join(" · ")}</mark>} {r.notes.join(" · ")}
                        </small>
                      </span>
                    </Link>
                  </th>
                  <td>
                    <span className={cn("nx-m-rating", r.rating >= 1.15 ? "nx-hi" : r.rating < 0.9 && "nx-lo")}>
                      <b>{r.rating.toFixed(2)}</b>
                      <i aria-hidden>
                        <u style={{ width: `${Math.min(100, r.rating * 50)}%` }} />
                      </i>
                    </span>
                  </td>
                  {r.cells.map((c, i) => (
                    <td key={i} className={c.tone && `nx-t-${c.tone}`}>
                      {c.text}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const tone = (v: number): "up" | "down" | undefined => (v > 0 ? "up" : v < 0 ? "down" : undefined);

/** Рейтинг таблицей. Место — всегда по рейтингу, как бы таблица ни была отсортирована */
export function MixTable({ rows, who, me, sort, sortHref, season, need, t }: { rows: TwentyRow[]; who: Who; me: string | null; sort: SortKey; sortHref: (key: SortKey) => string; season: boolean; need: number; t: T }) {
  const place = new Map(rows.map((r, i) => [r.steam_id, r.qualified ? i + 1 : null]));
  const list = sort === "rating" ? rows : [...rows].sort((x, y) => SORT_VALUE[sort](y) - SORT_VALUE[sort](x) || y.rating - x.rating);
  const columns: [SortKey, string][] = [["rating", t("Рейтинг")], ["maps", t("Карт")], ["wins", t("Побед")], ["kills", t("У–С")], ["diff", "±"], ["kd", "K/D"], ["adr", "ADR"], ["hs", "HS%"], ["mvp", "MVP"], ["swing", "Swing"]];
  return (
    <PlayersTable
      who={who}
      me={me}
      t={t}
      columns={columns.map(([key, label]) => ({ label, href: sortHref(key), sorted: sort === key }))}
      rows={list.map((r) => ({
        steam_id: r.steam_id,
        name: r.name,
        place: place.get(r.steam_id) ?? null,
        rating: r.rating,
        prize: r.prize != null ? money(r.prize, t) : null,
        notes: [season && !r.qualified && t("до зачёта карт: {n}", { n: Math.max(1, need - r.maps) }), r.role && t(ROLES[r.role].label), r.best && `${mapLabel(r.best.map)} ${r.best.rating.toFixed(2)}`].filter((x): x is string => !!x),
        cells: [
          { text: String(r.maps) },
          { text: `${r.wins}/${r.matches}` },
          { text: `${r.kills}–${r.deaths}` },
          { text: `${r.kills - r.deaths > 0 ? "+" : ""}${r.kills - r.deaths}`, tone: tone(r.kills - r.deaths) },
          { text: r.kd.toFixed(2) },
          { text: String(Math.round(r.adr)) },
          { text: `${Math.round(r.hsPct)}%` },
          { text: String(r.mvp) },
          { text: r.swing == null ? "—" : `${r.swing > 0 ? "+" : ""}${r.swing.toFixed(1)}%`, tone: r.swing == null || Math.abs(r.swing) < 1 ? undefined : tone(r.swing) },
        ],
      }))}
    />
  );
}

// ───────────────────────── карты

export function MixMaps({ boards, rows, who, images, selected, href, me, t }: { boards: MapBoard[]; rows: TwentyRow[]; who: Who; images: Record<string, string>; selected: string | null; href: (params: Record<string, string>) => string; me: string | null; t: T }) {
  if (!boards.length) return <EmptyState title={t("Карт пока нет")} text={t("Рейтинг по картам появится после первых сыгранных матчей.")} />;
  const board = boards.find((b) => b.map === selected) ?? boards[0];
  const roleOf = new Map(rows.map((r) => [r.steam_id, r.role]));
  const matrix = rows.filter((r) => r.byMap.some((c) => c.maps >= MAP_MIN)).slice(0, 40);
  return (
    <div className="nx-part nx-tab">
      <section className="nx-match nx-t-map">
        <nav className="nx-m-maps" aria-label={t("Карты")}>
          {boards.map((b) => (
            <Link key={b.map} href={href({ map: b.map })} scroll={false} aria-current={b.map === board.map ? "true" : undefined}>
              {images[b.map] && (
                // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                <img src={images[b.map]} alt="" />
              )}
              <span>{mapLabel(b.map)}</span>
              <small>{t("игр: {n}", { n: b.played })}</small>
            </Link>
          ))}
        </nav>
        <div className="nx-t-mapbody">
          {images[board.map] && (
            // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
            <img src={images[board.map]} alt="" />
          )}
          <div>
            <h2>{mapLabel(board.map)}</h2>
            <p>{board.minMaps > 1 ? t("В таблице — сыгравшие на карте от {n} игр", { n: board.minMaps }) : t("Карту играли редко — в таблице все, кто на ней был")}</p>
          </div>
          <ol>
            {board.rows.slice(0, 3).map((r, i) => {
              const p = who(r.steam_id, r.name);
              const role = roleOf.get(r.steam_id);
              return (
                <li key={r.steam_id}>
                  <PlayerCard p={{ steam_id: r.steam_id, nickname: p.nickname, avatar_url: full(p.avatar_url), rating: r.rating, maps: r.maps, adr: r.adr, role: i === 0 ? t("Хозяин карты") : role ? t(ROLES[role].label) : null }} place={i} labels={{ adr: "ADR", maps: t("игр") }} />
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <section>
        <Head title={t("Рейтинг на {map}", { map: mapLabel(board.map) })} note={t("Игроков в таблице: {n}", { n: board.rows.length })} />
        <PlayersTable
          who={who}
          me={me}
          t={t}
          columns={[t("Рейтинг"), t("Игр"), t("Побед"), t("Винрейт"), t("У–С"), "K/D", "ADR", "HS%"].map((label) => ({ label }))}
          rows={board.rows.map((r, i) => ({
            steam_id: r.steam_id,
            name: r.name,
            place: i + 1,
            rating: r.rating,
            notes: [],
            cells: [String(r.maps), String(r.wins), `${pct(r.wins, r.maps)}%`, `${r.kills}–${r.deaths}`, r.kd.toFixed(2), String(Math.round(r.adr)), `${Math.round(r.hsPct)}%`].map((text) => ({ text })),
          }))}
        />
      </section>

      {matrix.length > 0 && (
        <section>
          <Head title={t("Кто на какой карте силён")} note={t("Рейтинг игрока на каждой карте. Бледные числа — одна игра, это ещё не показатель.")} />
          <div className="nx-m-squad nx-t-heat">
            <div className="nx-m-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t("Игрок")}</th>
                    {boards.map((b) => (
                      <th key={b.map} scope="col">
                        {mapLabel(b.map)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.map((r) => {
                    const p = who(r.steam_id, r.name);
                    return (
                      <tr key={r.steam_id}>
                        <th scope="row">
                          <Link href={`/players/${r.steam_id}`}>
                            {p.avatar_url ? (
                              // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                              <img src={p.avatar_url} alt="" className="nx-face" loading="lazy" />
                            ) : (
                              <span className="nx-face">{p.nickname.slice(0, 1).toUpperCase()}</span>
                            )}
                            <strong>{p.nickname}</strong>
                          </Link>
                        </th>
                        {boards.map((b) => {
                          const c = r.byMap.find((x) => x.map === b.map);
                          return (
                            <td key={b.map}>
                              {c && (
                                <b className={cn(heatTone(c.rating), c.maps < MAP_MIN && "nx-dim", r.best?.map === b.map && "nx-crown")} title={t("{map}: игр {n}, побед {wins}, K/D {kd}", { map: mapLabel(b.map), n: c.maps, wins: c.wins, kd: c.kd.toFixed(2) })}>
                                  {c.rating.toFixed(2)}
                                </b>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <p className="nx-note">{t("Оранжевая рамка — коронная карта игрока.")}</p>
        </section>
      )}
    </div>
  );
}

// ───────────────────────── стиль игры

const ROLE_ORDER: RoleKey[] = ["fragger", "sniper", "entry", "multi", "clutch", "headshot", "support", "survivor", "bomber", "stable", "universal"];

/** Строка сравнения: подпись в середине, полосы расходятся в стороны; длина — доля от большего из двух */
function Duel({ label, a, b, show, neutral }: { label: string; a: number | null; b: number | null; show: (v: number) => string; neutral?: boolean }) {
  const max = Math.max(a ?? 0, b ?? 0);
  // одинаковые на экране числа — ничья, даже если дальше знаки разные
  const win = neutral || a == null || b == null || show(a) === show(b) ? 0 : a > b ? 1 : 2;
  const bar = (v: number | null) => ({ "--w": `${v != null && max > 0 ? Math.max(3, (100 * v) / max) : 0}%` }) as CSSProperties;
  return (
    <li>
      <b className={cn(win === 1 && "on")}>{a == null ? "—" : show(a)}</b>
      <i style={bar(a)} aria-hidden />
      <span>{label}</span>
      <i style={bar(b)} aria-hidden />
      <b className={cn(win === 2 && "on")}>{b == null ? "—" : show(b)}</b>
    </li>
  );
}

export function MixStyle({ rows, who, a, b, href, t }: { rows: TwentyRow[]; who: Who; a: string | null; b: string | null; href: (params: Record<string, string>) => string; t: T }) {
  const styled = rows.filter((r) => r.radar && r.role);
  if (styled.length < 2) return <EmptyState title={t("Стиль игры пока не виден")} text={t("Роли и сравнение появятся, когда хотя бы двое сыграют от {n} карт.", { n: ROLE_MIN_MAPS })} />;
  const first = styled.find((r) => r.steam_id === a) ?? styled[0];
  const second = styled.find((r) => r.steam_id === b && r.steam_id !== first.steam_id) ?? styled.find((r) => r.steam_id !== first.steam_id)!;
  const nick = (r: TwentyRow) => who(r.steam_id, r.name).nickname;
  const sorted = [...styled].sort((x, y) => nick(x).localeCompare(nick(y)));
  const options = (self: "a" | "b") => sorted.map((r) => ({ value: r.steam_id, label: nick(r), href: href(self === "a" ? { a: r.steam_id, b: second.steam_id } : { a: first.steam_id, b: r.steam_id }) }));
  const f2 = (v: number) => v.toFixed(2);
  const metrics: [string, (r: TwentyRow) => number, (v: number) => string, boolean?][] = [
    ["K/D", (r) => r.kd, f2],
    ["ADR", (r) => r.adr, (v) => String(Math.round(v))],
    ["HS%", (r) => r.hsPct, (v) => `${Math.round(v)}%`],
    [t("Клатчей за карту"), (r) => r.clutches / r.maps, f2],
    [t("3+ убийства за карту"), (r) => r.multi / r.maps, f2],
    [t("Урон гранатами за карту"), (r) => r.utility / r.maps, (v) => String(Math.round(v))],
    [t("Ослеплено за карту"), (r) => r.flashed / r.maps, (v) => v.toFixed(1)],
    // из лога раундов — только когда он есть у обоих: сравнение с нулём ничего не значит
    ...(first.sides && second.sides
      ? ([
          [t("Первых убийств за карту"), (r) => r.entries / r.maps, f2],
          [t("K/D за защиту"), (r) => r.sides!.ct.kd, f2],
          [t("K/D за атаку"), (r) => r.sides!.t.kd, f2],
        ] as [string, (r: TwentyRow) => number, (v: number) => string][])
      : []),
    [t("Побед в матчах"), (r) => pct(r.wins, r.matches), (v) => `${v}%`],
    [t("Карт сыграно"), (r) => r.maps, String, true],
  ];
  const mapsOf = (r: TwentyRow) => new Map(r.byMap.map((c) => [c.map, c.rating]));
  const [ma, mb] = [mapsOf(first), mapsOf(second)];
  const maps = [...new Set([...ma.keys(), ...mb.keys()])].sort((x, y) => Number(ma.has(y) && mb.has(y)) - Number(ma.has(x) && mb.has(x)));
  const card = (r: TwentyRow, place: number) => {
    const p = who(r.steam_id, r.name);
    return <PlayerCard p={{ steam_id: r.steam_id, nickname: p.nickname, avatar_url: full(p.avatar_url), rating: r.rating, maps: r.maps, adr: r.adr, role: t(ROLES[r.role!].label) }} place={place} labels={{ adr: "ADR", maps: t("карт") }} />;
  };
  return (
    <div className="nx-part nx-tab">
      <section className="nx-duel">
        <div>
          <SelectNav value={first.steam_id} options={options("a")} label={t("Первый игрок")} />
          {card(first, 0)}
        </div>
        <div className="nx-duel-mid">
          <SkillsDuel a={first.radar!} b={second.radar!} t={t} />
          <p>{t("100 — лучший среди всех игроков микса")}</p>
        </div>
        <div>
          <SelectNav value={second.steam_id} options={options("b")} label={t("Второй игрок")} />
          {card(second, 1)}
        </div>
      </section>
      <div className="nx-duels">
        <section className="nx-panel">
          <header>
            <h2>{t("Показатели")}</h2>
          </header>
          <ul>
            {metrics.map(([label, f, show, neutral]) => (
              <Duel key={label} label={label} a={f(first)} b={f(second)} show={show} neutral={neutral} />
            ))}
          </ul>
        </section>
        <section className="nx-panel">
          <header>
            <h2>{t("Рейтинг по картам")}</h2>
          </header>
          <ul>
            {maps.map((m) => (
              <Duel key={m} label={mapLabel(m)} a={ma.get(m) ?? null} b={mb.get(m) ?? null} show={f2} />
            ))}
          </ul>
        </section>
      </div>
      <section>
        <Head title={t("Кто как играет")} note={t("Роль — то, чем игрок сильнее всего выделяется среди остальных. Считается от {n} карт.", { n: ROLE_MIN_MAPS })} />
        <div className="nx-roles-list">
          {ROLE_ORDER.map((role) => {
            const list = styled.filter((r) => r.role === role);
            if (!list.length) return null;
            return (
              <article key={role} className="nx-panel">
                <div>
                  <h3>{t(ROLES[role].label)}</h3>
                  <p>{t(ROLES[role].hint)}</p>
                </div>
                <ul>
                  {list.map((r) => {
                    const p = who(r.steam_id, r.name);
                    return (
                      <li key={r.steam_id}>
                        <Link href={href({ a: r.steam_id })} title={`${t("Сравнить")}: ${p.nickname}`}>
                          <Face src={p.avatar_url} name={p.nickname} />
                          <strong>{p.nickname}</strong>
                          <b>{r.rating.toFixed(2)}</b>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </article>
            );
          })}
        </div>
        <p className="nx-note">
          {t("Что значат навыки")}: {RADAR_AXES.map((x) => `${t(x.label)} — ${t(x.hint).toLowerCase()}`).join("; ")}.
        </p>
      </section>
    </div>
  );
}

// ───────────────────────── оружие

/** Картинки оружия — оттуда же, откуда их берёт раздел «Скины». Где есть раскраска Asiimov, показываем её: это цвета сайта */
const GUN_IMG = "https://raw.githubusercontent.com/Nereziel/cs2-WeaponPaints/main/website/img/skins/";
const GUNS: Partial<Record<WeaponGroupKey, string>> = {
  ak47: "weapon_ak47-801",
  m4: "weapon_m4a1-255",
  awp: "weapon_awp-279",
  deagle: "weapon_deagle",
  pistols: "weapon_p250-551",
  smg: "weapon_p90-359",
  scout: "weapon_ssg08",
  rifles: "weapon_galilar",
  heavy: "weapon_nova",
  melee: "weapon_knife_karambit",
};

export function MixWeapons({ rows, who, me, t }: { rows: TwentyRow[]; who: Who; me: string | null; t: T }) {
  const boards = weaponBoards(rows);
  if (!boards.length) return <EmptyState title={t("Оружие")} text={t("Здесь пока пусто: в выбранных играх ещё нет записи убийств по оружию.")} />;
  return (
    <div className="nx-part nx-tab">
      <p className="nx-note">{t("Кто больше всех убил из каждого оружия. Считаются игры с 24 ноября 2026 года.")}</p>
      <div className="nx-guns">
        {boards.map((b) => {
          const lead = b.rows[0];
          const p = who(lead.steam_id, lead.name);
          return (
            <article key={b.key} className="nx-gun">
              <header>
                <div>
                  <h2>{t(b.label)}</h2>
                  <p>{t("всего убийств: {n}", { n: b.total })}</p>
                </div>
                {GUNS[b.key] && (
                  // eslint-disable-next-line @next/next/no-img-element -- картинка оружия, тот же источник, что в разделе «Скины»
                  <img src={`${GUN_IMG}${GUNS[b.key]}.png`} alt="" loading="lazy" />
                )}
              </header>
              <Link href={`/players/${lead.steam_id}`} className="nx-gun-lead">
                <Face src={full(p.avatar_url)} name={p.nickname} />
                <strong>{p.nickname}</strong>
                <b>{lead.kills}</b>
              </Link>
              <ol start={2}>
                {b.rows.slice(1).map((r, i) => {
                  const x = who(r.steam_id, r.name);
                  return (
                    <li key={r.steam_id} className={cn(r.steam_id === me && "nx-t-me")}>
                      <Link href={`/players/${r.steam_id}`}>
                        <span>{i + 2}</span>
                        <strong>{x.nickname}</strong>
                        <b>{r.kills}</b>
                        <i style={{ width: `${(100 * r.kills) / lead.kills}%` }} aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </article>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────── рекорды и связки

export function MixRecords({ records, duos, who, t }: { records: RecordItem[]; duos: Duo[]; who: Who; t: T }) {
  return (
    <div className="nx-part nx-tab">
      <section>
        <Head title={t("Рекорды")} note={t("За всё время. Побьёте — запись перейдёт к вам.")} />
        <div className="nx-recs">
          {records.map((r) => {
            const p = who(r.steam_id, r.name);
            return (
              <Link key={r.key} href={r.game_id ? `/lobbies/games/${r.game_id}` : `/players/${r.steam_id}`} className="nx-rec">
                <Face src={full(p.avatar_url)} name={p.nickname} />
                <span>{t(RECORDS[r.key])}</span>
                <b>{r.value}</b>
                <strong>{p.nickname}</strong>
                <small>{[r.map ? mapLabel(r.map) : null, r.note, r.at ? formatDate(r.at, t.lang) : null].filter(Boolean).join(" · ")}</small>
              </Link>
            );
          })}
        </div>
      </section>
      <section>
        <Head title={t("Лучшие связки")} note={t("Пары, которые чаще всего выигрывают в одной команде. От {n} матчей вместе.", { n: DUO_MIN })} />
        {duos.length === 0 && <p className="nx-panel">{t("Пока никто не сыграл вместе {n} матча.", { n: DUO_MIN })}</p>}
        <div className="nx-duos">
          {duos.map((d, i) => (
            <article key={`${d.a}:${d.b}`} className={cn("nx-panel", i === 0 && "nx-duo-top")}>
              {[d.a, d.b].map((id) => {
                const p = who(id);
                return (
                  <Link key={id} href={`/players/${id}`}>
                    <Face src={full(p.avatar_url)} name={p.nickname} />
                    <strong>{p.nickname}</strong>
                  </Link>
                );
              })}
              <div>
                <b>{pct(d.wins, d.games)}%</b>
                <span>{t("{wins} из {games}", { wins: d.wins, games: d.games })}</span>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

// ───────────────────────── достижения

const TIER_LABEL: Record<Tier, string> = { gold: "Золото", silver: "Серебро", bronze: "Бронза" };

export function MixAwards({ board, who, players, t }: { board: AchievementBoard[]; who: Who; players: number; t: T }) {
  const tally = new Map<string, number>();
  for (const a of board) for (const id of a.holders) tally.set(id, (tally.get(id) ?? 0) + 1);
  const top = [...tally.entries()].sort((x, y) => y[1] - x[1]).slice(0, 10);
  const byKey = new Map(board.map((a) => [a.key, a]));
  return (
    <div className="nx-part nx-tab">
      {top.length > 0 && (
        <section>
          <Head title={t("Больше всего достижений")} note={t("Всего достижений: {n}", { n: board.length })} />
          <ol className="nx-aces">
            {top.map(([id, n], i) => {
              const p = who(id);
              return (
                <li key={id}>
                  <Link href={`/players/${id}`}>
                    <Face src={full(p.avatar_url)} name={p.nickname} />
                    <span className={cn("nx-place-n", i < 3 && `nx-place-${i + 1}`)}>{i + 1}</span>
                    <strong>{p.nickname}</strong>
                    <b>{n}</b>
                    <i aria-hidden>
                      <u style={{ width: `${(100 * n) / board.length}%` }} />
                    </i>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {ACH_GROUPS.map((group) => {
        const items = group.keys.map((k) => byKey.get(k)).filter((a): a is AchievementBoard => !!a);
        if (!items.length) return null;
        return (
          <section key={group.key}>
            <Head title={t(group.label)} note={t("Уже кто-то получил: {n} из {m}", { n: items.filter((a) => a.holders.length).length, m: items.length })} />
            <div className="nx-awards">
              {items.map((a) => (
                <article key={a.key} className={cn("nx-award", `nx-${a.tier}`, !a.holders.length && "nx-closed")}>
                  <span className="nx-medal" title={t(TIER_LABEL[a.tier])}>
                    <Crown aria-hidden />
                  </span>
                  <h3>{t(a.label)}</h3>
                  <p>{t(a.hint)}</p>
                  <footer>
                    {a.holders.length === 0 ? (
                      <span>{t("Ещё никто не получил — будьте первым")}</span>
                    ) : (
                      <>
                        {a.holders.slice(0, 4).map((id) => {
                          const p = who(id);
                          return (
                            <Link key={id} href={`/players/${id}`} title={p.nickname}>
                              <Face src={p.avatar_url} name={p.nickname} />
                            </Link>
                          );
                        })}
                        <span>{t("{n} из {m}", { n: a.holders.length, m: players })}</span>
                      </>
                    )}
                  </footer>
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
