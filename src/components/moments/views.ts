import { weaponName } from "@/components/stats-format";
import { formatDate } from "@/lib/format";
import { mapLabel } from "@/lib/maps";
import { onRadar, placeLabel, regret, type ForkCard, type MomentCard } from "@/lib/moments-core";
import type { ForkView, MomentView } from "./board";

/** Окно радара: все точки помещаются, с запасом по краям */
function frame(map: string, me: [number, number] | null, mates: [number, number][], foes: [number, number][]): MomentView["radar"] {
  const at = (p: [number, number]) => {
    const r = onRadar(map, p);
    return r && ([r.left, r.top] as [number, number]);
  };
  const all = [...(me ? [me] : []), ...mates, ...foes].map(at);
  if (!all.length || all.some((p) => !p)) return null;
  const xs = all.map((p) => p![0]), ys = all.map((p) => p![1]);
  // окно карточки вдвое шире, чем выше: разброс по высоте весит больше
  const span = Math.max(Math.max(...xs) - Math.min(...xs), (Math.max(...ys) - Math.min(...ys)) * 2.1, 20);
  return {
    src: `/analysis/radars/${map}.png`,
    x: (Math.max(...xs) + Math.min(...xs)) / 2,
    y: (Math.max(...ys) + Math.min(...ys)) / 2,
    zoom: Math.min(3.2, 74 / span),
    me: me && at(me),
    mates: mates.map((p) => at(p)!),
    foes: foes.map((p) => at(p)!),
  };
}

/** Карточки для страницы: самые обидные первыми */
export function momentViews(cards: MomentCard[], images: Record<string, string>): MomentView[] {
  // сначала самые обидные: не хватило одного убийства
  const sorted = [...cards].sort((a, b) => regret(b) - regret(a) || b.at.localeCompare(a.at));
  return sorted.map<MomentView>((c) => ({
    key: `${c.analysis}-${c.round}`, analysis: c.analysis, round: c.round, map: c.map, mapTitle: mapLabel(c.map), photo: images[c.map] ?? null,
    vs: c.vs, won: c.won, kills: c.kills, left: c.left, planted: c.planted, place: placeLabel(c.place), hp: c.hp, gun: weaponName(c.gun.replace(/^weapon_/, "")), side: c.side,
    when: formatDate(c.at), foes: c.foes.map((f) => f.name), radar: frame(c.map, c.me, [], c.foes.map((f) => f.at)),
  }));
}

/** Развилки: свежие карты первыми, внутри карты сначала отданные раунды */
export function forkViews(cards: ForkCard[], images: Record<string, string>): ForkView[] {
  return [...cards]
    .sort((a, b) => b.at.localeCompare(a.at) || Number(a.winner === a.side) - Number(b.winner === b.side) || a.round - b.round)
    .map((c) => ({ key: `${c.analysis}-${c.round}`, analysis: c.analysis, round: c.round, mapTitle: mapLabel(c.map), photo: images[c.map] ?? null, mine: c.side === "T" ? c.t : c.ct, theirs: c.side === "T" ? c.ct : c.t, left: c.left, planted: c.planted, won: c.winner === c.side, when: formatDate(c.at), radar: c.pos ? frame(c.map, null, c.pos[c.side], c.pos[c.side === "T" ? "CT" : "T"]) : null }));
}
