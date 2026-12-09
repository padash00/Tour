// «Переиграй свой момент»: клатчи из записи карты — всё, что нужно серверу, чтобы поставить игрока обратно в этот момент.
//   node moments.mjs <файл.dem> [папка]   — по файлу JSON на момент
// Соперники повторяют запись тик в тик: в foes[].track — место и прицел каждого тика (64 в секунду), рядом — выстрелы,
// смена оружия, прицел снайперки и перезарядка. Сервер ведёт ботов по этому до конца записи, без своего ума.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyze } from "./analyze.mjs";
import { situations } from "./situations.mjs";

const P = createRequire(import.meta.url)("@laihoe/demoparser2");
const TR = 64;
const STEP = 1;
/** Начинаем чуть раньше, чем погиб последний напарник: иначе половина клатчей кончается, не начавшись */
const BACK_S = 4;
const ROUND_S = 115;
const BOMB_S = 40;

export const WEAPONS = {
  1: "weapon_deagle", 2: "weapon_elite", 3: "weapon_fiveseven", 4: "weapon_glock", 7: "weapon_ak47", 8: "weapon_aug", 9: "weapon_awp", 10: "weapon_famas",
  11: "weapon_g3sg1", 13: "weapon_galilar", 14: "weapon_m249", 16: "weapon_m4a1", 17: "weapon_mac10", 19: "weapon_p90", 23: "weapon_mp5sd", 24: "weapon_ump45",
  25: "weapon_xm1014", 26: "weapon_bizon", 27: "weapon_mag7", 28: "weapon_negev", 29: "weapon_sawedoff", 30: "weapon_tec9", 31: "weapon_taser", 32: "weapon_hkp2000",
  33: "weapon_mp7", 34: "weapon_mp9", 35: "weapon_nova", 36: "weapon_p250", 38: "weapon_scar20", 39: "weapon_sg556", 40: "weapon_ssg08", 43: "weapon_flashbang",
  44: "weapon_hegrenade", 45: "weapon_smokegrenade", 46: "weapon_molotov", 47: "weapon_decoy", 48: "weapon_incgrenade", 49: "weapon_c4", 60: "weapon_m4a1_silencer",
  61: "weapon_usp_silencer", 63: "weapon_cz75a", 64: "weapon_revolver",
};
const gunsOf = (ids) => (ids ?? []).map((d) => WEAPONS[d] ?? (d >= 500 || d === 42 || d === 59 ? "weapon_knife" : null)).filter(Boolean);
const r1 = (v) => Math.round((v ?? 0) * 10) / 10;
const FIELDS = ["X", "Y", "Z", "pitch", "yaw", "health", "armor_value", "has_helmet", "has_defuser", "is_alive", "team_num", "inventory_as_ids", "item_def_idx", "duck_amount", "is_scoped"];

/** Выстрелы и перезарядки всей карты по игрокам: steamid → отсортированные тики */
function actions(file) {
  const by = (list) => {
    const m = new Map();
    for (const e of list) if (e.user_steamid) (m.get(e.user_steamid) ?? m.set(e.user_steamid, []).get(e.user_steamid)).push(e.tick);
    for (const v of m.values()) v.sort((x, y) => x - y);
    return m;
  };
  return { fire: by(P.parseEvent(file, "weapon_fire", [], [])), reload: by(P.parseEvent(file, "weapon_reload", [], [])) };
}

/**
 * Ход игрока из записи с тика from до to (или до смерти), каждый тик подряд, 64 в секунду.
 * track — по шесть чисел на тик: x·10, y·10, z·10, pitch·100, yaw·100, присел (0|1); каждое — разница с прошлым тиком
 * (первый тик — от нуля): так карта сжимается втрое. shots и reloads — секунды выстрелов и перезарядок;
 * weapons — [секунда, оружие] при каждой смене; scoped — [секунда, 0|1].
 */
function trackOf(id, from, to, row, act) {
  const track = [], weapons = [], scoped = [];
  let gun = null, zoom = 0, last = from, prev = [0, 0, 0, 0, 0, 0];
  const sec = (t) => Math.round(((t - from) / TR) * 1000) / 1000;
  for (let t = from; t <= to; t += STEP) {
    const p = row(t, id);
    if (!p?.is_alive) break;
    last = t;
    const q = [Math.round(p.X * 10), Math.round(p.Y * 10), Math.round(p.Z * 10), Math.round(p.pitch * 100), Math.round(p.yaw * 100), p.duck_amount > 0.5 ? 1 : 0];
    for (let i = 0; i < 6; i++) track.push(q[i] - prev[i]);
    prev = q;
    const w = WEAPONS[p.item_def_idx] ?? (p.item_def_idx >= 500 || p.item_def_idx === 42 || p.item_def_idx === 59 ? "weapon_knife" : null);
    if (w && w !== gun) { if (gun !== null) weapons.push([sec(t), w]); gun = w; }
    const z = p.is_scoped ? 1 : 0;
    if (z !== zoom) { scoped.push([sec(t), z]); zoom = z; }
  }
  const within = (list) => (list.get(id) ?? []).filter((t) => t >= from && t <= last).map(sec);
  return { track, shots: within(act.fire), reloads: within(act.reload), weapons, scoped };
}

/** Все клатчи карты; проигранные и выигранные */
export function moments(file, a = analyze(file)) {
  const list = situations(a).clutches.map((c) => {
    const r = a.rounds.find((x) => x.n === c.round);
    // раньше начала раунда и раньше первой секунды после закупки не уходим
    const from = Math.max(r.freezeEnd + TR, c.t - BACK_S * TR);
    return { c, r, from, to: Math.min(r.end, c.end + 25 * TR) };
  });
  if (!list.length) return [];
  const ticks = new Set();
  for (const m of list) for (let t = m.from; t <= m.to; t += STEP) ticks.add(t);
  const rows = P.parseTicks(file, FIELDS, [...ticks].sort((x, y) => x - y));
  const byTick = new Map();
  for (const row of rows) (byTick.get(row.tick) ?? byTick.set(row.tick, []).get(row.tick)).push(row);
  const act = actions(file);
  const rowOf = (t, id) => (byTick.get(t) ?? []).find((x) => x.steamid === id);
  const plants = P.parseEvent(file, "bomb_planted", ["X", "Y", "Z"], []);
  // бомба на земле: последнее событие до момента — «выронил», место того, кто выронил
  const bombMoves = P.parseEvents(file, ["bomb_dropped", "bomb_pickup"], ["X", "Y", "Z"], []);
  const smokes = P.parseEvent(file, "smokegrenade_detonate", [], []);

  const out = [];
  for (const { c, r, from, to } of list) {
    const now = (byTick.get(from) ?? []).filter((x) => x.is_alive);
    const heroId = a.players[c.hero].steamid;
    const me = now.find((x) => x.steamid === heroId);
    if (!me) continue;
    // соперники — кто был жив, когда остался один; погибшие за эти секунды «до» не участвуют
    const deadBy = new Set(r.kills.filter((k) => k.t <= c.t).map((k) => a.players[k.v].steamid));
    const foesNow = now.filter((x) => x.team_num !== me.team_num && !deadBy.has(x.steamid));
    if (!foesNow.length) continue;
    const look = (x) => ({ x: r1(x.X), y: r1(x.Y), z: r1(x.Z), pitch: r1(x.pitch), yaw: r1(x.yaw), hp: x.health, armor: x.armor_value, helmet: !!x.has_helmet, kit: !!x.has_defuser, guns: gunsOf(x.inventory_as_ids), active: WEAPONS[x.item_def_idx] ?? "weapon_knife" });
    const foes = foesNow.map((f) => ({ name: f.name, steamid: f.steamid, ...look(f), ...trackOf(f.steamid, from, to, rowOf, act) }));
    const plant = plants.find((p) => p.tick >= r.freezeEnd && p.tick <= r.end);
    const planted = plant && plant.tick <= from ? { x: r1(plant.user_X), y: r1(plant.user_Y), z: r1(plant.user_Z), left: r1(BOMB_S - (from - plant.tick) / TR) } : null;
    // бомба: у игрока или соперника — она в его оружии; у напарника, который вот-вот погибнет, — там, где он её выронит
    const holder = now.find((x) => x.inventory_as_ids?.includes(49));
    const inPlay = holder && (holder === me || foesNow.includes(holder));
    const order = bombMoves.filter((e) => e.tick >= r.start && e.tick <= r.end).sort((x, y) => x.tick - y.tick);
    const before = order.filter((e) => e.tick <= from).pop();
    const drop = holder ? order.find((e) => e.tick > from && e.event_name === "bomb_dropped") : before?.event_name === "bomb_dropped" ? before : null;
    const dropped = !planted && !inPlay && drop ? { x: r1(drop.user_X), y: r1(drop.user_Y), z: r1(drop.user_Z) } : null;
    const spent = (from - r.freezeEnd) / TR;
    out.push({
      v: 2, map: a.map, round: r.n, tick: from, side: c.side, vs: foes.length, won: c.won, kills: c.kills, place: c.startPlace,
      hero: { name: me.name, steamid: heroId }, left: planted ? planted.left : r1(ROUND_S - spent), end: r1((c.end - from) / TR), planted, dropped, me: { ...look(me), track: trackOf(heroId, from, to, rowOf, act).track }, foes,
      smokes: smokes.filter((s) => s.tick <= from && from - s.tick < 17 * TR).map((s) => ({ x: r1(s.x), y: r1(s.y), z: r1(s.z), left: r1(18 - (from - s.tick) / TR) })),
    });
  }
  return out;
}

/** За столько секунд до смерти возвращаем игрока и столько даём на дуэль */
const DUEL_BACK_S = 2.5;
const DUEL_S = 10;

/**
 * Разминка «на твоих смертях»: каждая дуэль, в которой игрока убили из огнестрела. Один соперник — тот, кто убил, и идёт он так же.
 * Формат как у момента, kind: "duel".
 */
export function duels(file, a = analyze(file)) {
  const NOT_GUN = /knife|bayonet|grenade|flashbang|smoke|molotov|incendiary|inferno|decoy|c4|taser|world/;
  const list = [];
  for (const r of a.rounds) {
    for (const k of r.kills) {
      if (k.a == null || k.a === k.v || NOT_GUN.test(String(k.w)) || k.blind) continue;
      const from = k.t - Math.round(DUEL_BACK_S * TR);
      const hero = a.players[k.v], foe = a.players[k.a];
      if (from <= r.freezeEnd || !hero.steamid || !foe.steamid) continue;
      list.push({ r, k, from, to: Math.min(r.end, k.t + 6 * TR), hero, foe });
    }
  }
  if (!list.length) return [];
  const ticks = new Set();
  for (const m of list) for (let t = m.from; t <= m.to; t += STEP) ticks.add(t);
  const byTick = new Map();
  for (const row of P.parseTicks(file, FIELDS, [...ticks].sort((x, y) => x - y))) {
    if (!byTick.has(row.tick)) byTick.set(row.tick, new Map());
    byTick.get(row.tick).set(row.steamid, row);
  }
  const act = actions(file);
  const rowOf = (t, id) => byTick.get(t)?.get(id);
  const out = [];
  for (const { r, k, from, to, hero, foe } of list) {
    const me = byTick.get(from)?.get(hero.steamid), him = byTick.get(from)?.get(foe.steamid);
    if (!me?.is_alive || !him?.is_alive || me.team_num === him.team_num) continue;
    // без оружия дуэли нет: в руках должен быть хотя бы пистолет
    const look = (x) => ({ x: r1(x.X), y: r1(x.Y), z: r1(x.Z), pitch: r1(x.pitch), yaw: r1(x.yaw), hp: 100, armor: Math.max(x.armor_value, 1), helmet: !!x.has_helmet, kit: false, guns: gunsOf(x.inventory_as_ids).filter((g) => g !== "weapon_c4"), active: WEAPONS[x.item_def_idx] ?? "weapon_knife" });
    if (!look(me).guns.some((g) => !/knife|grenade|flashbang|molotov|decoy|taser/.test(g))) continue;
    out.push({ v: 2, kind: "duel", map: a.map, round: r.n, tick: from, side: me.team_num === 2 ? "T" : "CT", vs: 1, won: false, kills: 0, hero: { name: hero.name, steamid: hero.steamid }, left: DUEL_S, end: r1(DUEL_BACK_S + 0.3), planted: null, dropped: null, me: look(me), foes: [{ name: foe.name, steamid: foe.steamid, ...look(him), ...trackOf(foe.steamid, from, to, rowOf, act) }], smokes: [] });
  }
  return out;
}


/**
 * «Развилка»: по одной на раунд — миг, когда стало горячо: пали первые, но у обеих команд ещё есть хотя бы двое.
 * kind: "fork"; все живые с местом, оружием, здоровьем и ходом из записи тик в тик.
 */
export function forks(file, a = analyze(file)) {
  const picks = [];
  for (const r of a.rounds) {
    const side = new Map((r.frames.find(([t]) => t >= r.freezeEnd) ?? r.frames[0])?.[1].map((p) => [p[0], p[1] === 0 ? "T" : "CT"]) ?? []);
    const teams = new Map(side);
    const kills = [...r.kills].sort((x, y) => x.t - y.t);
    for (const k of kills) {
      side.delete(k.v);
      const t = [...side.values()].filter((x) => x === "T").length, ct = side.size - t;
      if (t < 2 || ct < 2) break;
      const tick = k.t + TR;
      // размен сразу следом — ждём, чем он кончится
      if (side.size <= 8 && k.t - r.freezeEnd > 12 * TR && !kills.some((x) => x.t > k.t && x.t <= tick + TR) && tick < r.end - 4 * TR) {
        picks.push({ r, tick, teams });
        break;
      }
    }
  }
  if (!picks.length) return [];
  const ticks = new Set();
  // ход каждого — до конца раунда: за тех, кто не зашёл, боты доигрывают как было
  for (const p of picks) for (let t = p.tick; t <= p.r.end; t += STEP) ticks.add(t);
  const byTick = new Map();
  for (const row of P.parseTicks(file, FIELDS, [...ticks].sort((x, y) => x - y))) {
    if (!byTick.has(row.tick)) byTick.set(row.tick, new Map());
    byTick.get(row.tick).set(row.steamid, row);
  }
  const act = actions(file);
  const rowOf = (t, id) => byTick.get(t)?.get(id);
  const plants = P.parseEvent(file, "bomb_planted", ["X", "Y", "Z"], []);
  const moves = P.parseEvents(file, ["bomb_dropped", "bomb_pickup"], ["X", "Y", "Z"], []).sort((x, y) => x.tick - y.tick);
  const out = [];
  for (const { r, tick, teams } of picks) {
    const now = [...(byTick.get(tick)?.values() ?? [])].filter((x) => x.is_alive && (x.team_num === 2 || x.team_num === 3));
    const players = now.map((x) => {
      const track = trackOf(x.steamid, tick, r.end, rowOf, act);
      return { name: x.name, steamid: x.steamid, team: x.team_num === 2 ? "T" : "CT", x: r1(x.X), y: r1(x.Y), z: r1(x.Z), pitch: r1(x.pitch), yaw: r1(x.yaw), hp: x.health, armor: x.armor_value, helmet: !!x.has_helmet, kit: !!x.has_defuser, guns: gunsOf(x.inventory_as_ids), active: WEAPONS[x.item_def_idx] ?? "weapon_knife", ...track };
    });
    const t = players.filter((p) => p.team === "T").length;
    if (t < 2 || players.length - t < 2 || players.length > 10) continue;
    const plant = plants.find((p) => p.tick >= r.freezeEnd && p.tick <= tick);
    const planted = plant ? { x: r1(plant.user_X), y: r1(plant.user_Y), z: r1(plant.user_Z), left: r1(BOMB_S - (tick - plant.tick) / TR) } : null;
    const last = moves.filter((e) => e.tick >= r.start && e.tick <= tick).pop();
    const held = now.some((x) => x.inventory_as_ids?.includes(49));
    out.push({
      v: 2, kind: "fork", map: a.map, round: r.n, tick, winner: r.winner, left: planted ? planted.left : r1(ROUND_S - (tick - r.freezeEnd) / TR), planted,
      dropped: !planted && !held && last?.event_name === "bomb_dropped" ? { x: r1(last.user_X), y: r1(last.user_Y), z: r1(last.user_Z) } : null, players,
      // вся десятка карты: кнопку видят и те, кто к этому мигу уже погиб
      roster: [...teams].map(([i, team]) => ({ steamid: a.players[i].steamid, team })).filter((x) => x.steamid),
    });
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , file, dir = "."] = process.argv;
  if (!file) { console.error("node moments.mjs <файл.dem> [папка]"); process.exit(1); }
  mkdirSync(dir, { recursive: true });
  for (const m of moments(file)) {
    const name = `${path.basename(file).split("_").slice(2, 4).join("_")}_r${m.round}_${m.hero.steamid}.json`;
    writeFileSync(path.join(dir, name), JSON.stringify(m));
    console.log(name, m.map, m.hero.name, `${m.side} 1v${m.vs}`, m.won ? "выигран" : "проигран", `${m.left} с`, m.planted ? "бомба стоит" : "", `${(JSON.stringify(m).length / 1024).toFixed(0)} КБ`);
  }
}
