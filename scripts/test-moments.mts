// «Переиграй свой момент»: карточки, разминка, радар. Чистая логика, без сети и базы.
import assert from "node:assert/strict";
const M = await import("../src/lib/moments-core");
let checks = 0;
const ok = (name: string) => (checks++, console.log(`✓ ${name}`));
const raw = { map: "de_mirage", round: 5, side: "T", won: false, kills: 2, left: 17.7, planted: null, place: "Apartments", hero: { name: "a", steamid: "76561198000000001" }, me: { x: -1489, y: 718, hp: 66, guns: ["weapon_knife", "weapon_glock", "weapon_ak47", "weapon_molotov"] }, foes: [{ name: "b", x: 0, y: 0, guns: ["weapon_knife", "weapon_usp_silencer"] }, { name: "c", x: 1, y: 1, guns: [] }, { name: "d", x: 1, y: 1, guns: ["weapon_awp"] }] };

const r = M.cardOf(raw, "A", "2026-12-08T10:00:00Z")!;
assert.equal(r.steamid, "76561198000000001");
assert.equal(r.card.vs, 3);
assert.equal(r.card.gun, "weapon_ak47");
assert.deepEqual(r.card.foes.map((f) => f.gun), ["weapon_usp_silencer", "weapon_knife", "weapon_awp"]);
for (const bad of [null, {}, { ...raw, hero: { steamid: "1" } }, { ...raw, foes: [] }, { ...raw, side: "X" }, { ...raw, map: "../x" }]) assert.equal(M.cardOf(bad, "A", "x"), null);
ok("Card: main gun instead of what is in hand, broken data is refused");

const c = r.card;
assert.ok(M.regret(c) > M.regret({ ...c, kills: 0 }) && M.regret({ ...c, kills: 0 }) > M.regret({ ...c, won: true }));
const merged = M.mergeCards([{ ...c, analysis: "A", round: 1 }, { ...c, analysis: "B", at: "2026-12-07T10:00:00Z" }], [c], "A");
assert.deepEqual(merged.map((x) => [x.analysis, x.round]), [["A", 5], ["B", 5]]);
ok("List: one kill short comes first, a map sent again replaces its own moments only");

const p = M.onRadar("de_mirage", c.me)!;
assert.ok(p.left > 0 && p.left < 100 && p.top > 0 && p.top < 100);
assert.equal(M.onRadar("de_unknown", c.me), null);
assert.equal(M.placeLabel("Apartments"), "апарты");
assert.equal(M.placeLabel("Whatever"), null);
let d = M.mergeDuels([], { analysis: "A", map: "de_mirage", n: 4, at: "1" });
d = M.mergeDuels(d, { analysis: "B", map: "de_mirage", n: 3, at: "2" });
d = M.mergeDuels(d, { analysis: "A", map: "de_mirage", n: 5, at: "1" });
d = M.mergeDuels(d, { analysis: "C", map: "de_nuke", n: 2, at: "3" });
assert.deepEqual(M.warmupMaps(d), [{ map: "de_mirage", n: 8 }]);
ok("Radar point, place names; warmup only on maps with at least five duels");
const fork = { kind: "fork", map: "de_mirage", round: 5, left: 90, planted: null, winner: "CT", players: [{ team: "T" }, { team: "T" }, { team: "CT" }], roster: [{ steamid: "76561198000000001", team: "T" }, { steamid: "76561198000000002", team: "CT" }, { steamid: "bad", team: "CT" }] };
const fc = M.forkCards(fork, "A", "2");
assert.deepEqual(fc.map((x) => [x.steamid, x.card.side, x.card.t, x.card.ct]), [["76561198000000001", "T", 2, 1], ["76561198000000002", "CT", 2, 1]]);
assert.deepEqual(M.forkCards(raw, "A", "2"), []);
let fl = M.mergeForks([], [fc[0].card], "A");
for (const [i, id] of ["B", "C", "D", "E", "F"].entries()) fl = M.mergeForks(fl, [{ ...fc[0].card, analysis: id, at: String(3 + i) }], id);
assert.deepEqual(fl.map((x) => x.analysis), ["F", "E", "D", "C", "B"]);
ok("Fork: a card for each of the ten with their own side, only the last five maps are kept");
console.log(`\n${checks} moment checks passed`);
