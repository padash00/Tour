// «Переиграй свой момент»: карточки моментов. Чистая логика — общая для сайта и тестов.
import RADARS from "./radar-maps.json";

export type MomentCard = {
  /** разбор карты, из которого взят момент */
  analysis: string;
  round: number;
  map: string;
  side: "T" | "CT";
  vs: number;
  won: boolean;
  kills: number;
  /** секунд до конца раунда или до взрыва */
  left: number;
  planted: boolean;
  place: string | null;
  hp: number;
  gun: string;
  me: [x: number, y: number];
  foes: { name: string; at: [x: number, y: number]; gun: string }[];
  /** когда сыграна карта */
  at: string;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 40) => (typeof v === "string" ? v.slice(0, max) : "");

const PISTOLS = /deagle|elite|fiveseven|glock|hkp2000|p250|usp|cz75|revolver|tec9/;
/** Главное оружие: винтовка или что вместо неё, потом пистолет. В руках в этот миг может быть нож или граната */
export function mainGun(guns: unknown): string {
  const list = (Array.isArray(guns) ? guns : []).filter((g): g is string => typeof g === "string" && !/knife|bayonet|grenade|flashbang|molotov|decoy|c4|taser/.test(g));
  return (list.find((g) => !PISTOLS.test(g)) ?? list[0] ?? "weapon_knife").slice(0, 40);
}

/** Карточка из полного момента (server/analyzer/moments.mjs). Непонятное — null */
export function cardOf(raw: unknown, analysis: string, at: string): { steamid: string; card: MomentCard } | null {
  const m = raw as Record<string, unknown> & { hero?: Record<string, unknown>; me?: Record<string, unknown>; foes?: Record<string, unknown>[] };
  const steamid = str(m?.hero?.steamid, 17);
  const round = num(m?.round), x = num(m?.me?.x), y = num(m?.me?.y), left = num(m?.left);
  if (!/^\d{17}$/.test(steamid) || !round || x === null || y === null || left === null || !Array.isArray(m.foes) || !m.foes.length || m.foes.length > 5) return null;
  if (m.side !== "T" && m.side !== "CT") return null;
  if (!/^[a-z0-9_]+$/.test(str(m.map))) return null;
  return {
    steamid,
    card: {
      analysis, round, map: str(m.map), side: m.side, vs: m.foes.length, won: m.won === true, kills: num(m.kills) ?? 0, left, planted: !!m.planted, place: str(m.place) || null,
      hp: num(m.me?.hp) ?? 100, gun: mainGun(m.me?.guns), me: [x, y],
      foes: m.foes.map((f) => ({ name: str(f.name, 64), at: [num(f.x) ?? 0, num(f.y) ?? 0] as [number, number], gun: mainGun(f.guns) })),
      at,
    },
  };
}

/** Сколько дуэлей (смертей от огнестрела) есть у игрока на карте в каждом разборе — для разминки */
export type DuelCount = { analysis: string; map: string; n: number; at: string };
export const WARMUP_DUELS = 10;
export const isDuel = (raw: unknown) => (raw as { kind?: unknown } | null)?.kind === "duel";

export function mergeDuels(old: DuelCount[], fresh: DuelCount): DuelCount[] {
  return [fresh, ...old.filter((d) => d.analysis !== fresh.analysis)].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
}

/** Карты для разминки: где набирается хотя бы пять дуэлей; чаще сыгранные первыми */
export function warmupMaps(list: DuelCount[]): { map: string; n: number }[] {
  const by = new Map<string, number>();
  for (const d of list) by.set(d.map, (by.get(d.map) ?? 0) + d.n);
  return [...by].map(([map, n]) => ({ map, n })).filter((m) => m.n >= 5).sort((a, b) => b.n - a.n);
}

/** «Развилка»: середина раунда, куда возвращается вся десятка */
export type ForkCard = { analysis: string; map: string; round: number; t: number; ct: number; left: number; planted: boolean; winner: "T" | "CT"; side: "T" | "CT"; /** где стоят террористы и спецназ */ pos: { T: [number, number][]; CT: [number, number][] }; at: string };

/** Карточки развилки — каждому из десятки со своей стороной */
export function forkCards(raw: unknown, analysis: string, at: string): { steamid: string; card: ForkCard }[] {
  const f = raw as { kind?: unknown; map?: unknown; round?: unknown; left?: unknown; planted?: unknown; winner?: unknown; players?: { team?: unknown; x?: unknown; y?: unknown }[]; roster?: { steamid?: unknown; team?: unknown }[] };
  const round = num(f?.round), left = num(f?.left);
  if (f?.kind !== "fork" || !round || left === null || !/^[a-z0-9_]{1,40}$/.test(str(f.map)) || (f.winner !== "T" && f.winner !== "CT") || !Array.isArray(f.players) || !Array.isArray(f.roster)) return [];
  const where = (team: string) => f.players!.filter((p) => p.team === team).map((p) => [num(p.x) ?? 0, num(p.y) ?? 0] as [number, number]);
  const pos = { T: where("T"), CT: where("CT") };
  const t = pos.T.length, ct = pos.CT.length;
  const winner = f.winner;
  return f.roster.slice(0, 10).flatMap((r) => {
    const steamid = str(r.steamid, 17);
    return /^\d{17}$/.test(steamid) && (r.team === "T" || r.team === "CT") ? [{ steamid, card: { analysis, map: str(f.map), round, t, ct, left, planted: !!f.planted, winner, side: r.team, pos, at } }] : [];
  });
}

/** Последние пять карт: спорят о том, что было недавно */
export function mergeForks(old: ForkCard[], fresh: ForkCard[], analysis: string): ForkCard[] {
  const all = [...fresh, ...old.filter((c) => c.analysis !== analysis)].sort((a, b) => b.at.localeCompare(a.at) || a.round - b.round);
  const keep = new Set([...new Set(all.map((c) => c.analysis))].slice(0, 5));
  return all.filter((c) => keep.has(c.analysis));
}

/** Новые моменты карты вместо прежних моментов той же карты; свежие сверху, не больше 200 */
export function mergeCards(old: MomentCard[], fresh: MomentCard[], analysis: string): MomentCard[] {
  return [...fresh, ...old.filter((c) => c.analysis !== analysis)].sort((a, b) => b.at.localeCompare(a.at) || a.round - b.round).slice(0, 200);
}

/** Точка карты на радаре, проценты; null — радара нет */
export function onRadar(map: string, [x, y]: [number, number]): { left: number; top: number } | null {
  const r = (RADARS as Record<string, { pos_x: number; pos_y: number; scale: number; size: number }>)[map];
  if (!r) return null;
  return { left: ((x - r.pos_x) / r.scale / r.size) * 100, top: ((r.pos_y - y) / r.scale / r.size) * 100 };
}

/** Насколько обидно: чем меньше не хватило, тем выше. Такие показываем первыми */
export function regret(c: MomentCard): number {
  return c.won ? -1 : c.kills / c.vs + (c.vs - c.kills === 1 ? 1 : 0) + Math.min(c.vs, 4) * 0.05;
}

/** Места карт так, как их зовут игроки. Чего нет в списке — не показываем: английское имя из файлов карты ни о чём не говорит */
const PLACES: Record<string, string> = {
  BombsiteA: "плент A", BombsiteB: "плент B", TSpawn: "спавн T", CTSpawn: "спавн CT", Middle: "мид", Mid: "мид", Catwalk: "шорт", Apartments: "апарты", PalaceInterior: "палас", PalaceAlley: "палас",
  TRamp: "рампа", Ramp: "рампа", Connector: "коннектор", Jungle: "джангл", Stairs: "лестница", SnipersNest: "окно", Shop: "маркет", BackAlley: "аллея B", SideAlley: "аллея", Underpass: "андер", Truck: "фургон",
  House: "дом", Ladder: "лестница", Scaffolding: "тетрис", LongA: "лонг", LongDoors: "двери лонга", OutsideLong: "выход на лонг", ShortStairs: "шорт", ExtendedA: "шорт", ARamp: "рампа A", UnderA: "под A",
  MidDoors: "двери мида", BDoors: "двери B", LowerTunnel: "нижний туннель", UpperTunnel: "верхний туннель", TunnelStairs: "туннель", OutsideTunnel: "выход из туннеля", Hole: "дыра", Pit: "яма", TopofMid: "верх мида",
  Banana: "банан", Arch: "арка", Library: "библиотека", Balcony: "балкон", Graveyard: "кладбище", Quad: "квад", SecondMid: "второй мид", Ruins: "руины", Kitchen: "кухня", Bridge: "мост",
};
export const placeLabel = (raw: string | null) => (raw ? (PLACES[raw] ?? null) : null);
