import { weaponName } from "@/components/stats-format";
import { formatDate } from "@/lib/format";
import { mapLabel } from "@/lib/maps";
import { onRadar, placeLabel, regret, type MomentCard } from "@/lib/moments-core";
import type { MomentView } from "./board";

/** Окно радара: чтобы игрок и все соперники поместились, с запасом по краям */
function radarOf(c: MomentCard): MomentView["radar"] {
  const me = onRadar(c.map, c.me);
  if (!me) return null;
  const foes = c.foes.map((f) => onRadar(c.map, f.at)!).map((p) => [p.left, p.top] as [number, number]);
  const all = [[me.left, me.top] as [number, number], ...foes];
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  // окно карточки вдвое шире, чем выше: разброс по высоте весит больше
  const span = Math.max(Math.max(...xs) - Math.min(...xs), (Math.max(...ys) - Math.min(...ys)) * 2.1, 20);
  return {
    src: `/analysis/radars/${c.map}.png`,
    x: (Math.max(...xs) + Math.min(...xs)) / 2,
    y: (Math.max(...ys) + Math.min(...ys)) / 2,
    zoom: Math.min(3.2, 74 / span),
    me: [me.left, me.top],
    foes,
  };
}

/** Карточки для страницы: самые обидные первыми */
export function momentViews(cards: MomentCard[], images: Record<string, string>): MomentView[] {
  // сначала самые обидные: не хватило одного убийства
  const sorted = [...cards].sort((a, b) => regret(b) - regret(a) || b.at.localeCompare(a.at));
  return sorted.map<MomentView>((c) => ({
    key: `${c.analysis}-${c.round}`, analysis: c.analysis, round: c.round, map: c.map, mapTitle: mapLabel(c.map), photo: images[c.map] ?? null,
    vs: c.vs, won: c.won, kills: c.kills, left: c.left, planted: c.planted, place: placeLabel(c.place), hp: c.hp, gun: weaponName(c.gun.replace(/^weapon_/, "")), side: c.side,
    when: formatDate(c.at), foes: c.foes.map((f) => f.name), radar: radarOf(c),
  }));
}
