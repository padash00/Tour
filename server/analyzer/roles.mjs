// «Позиция»: кто какую зону карты играет в раунде и что он там делает — гранаты, сколько стоит, когда и куда уходит
// (перетяжка), где и когда умирает. Одинаково считается для про (библиотека: «как играют эту позицию топы»)
// и для нашего игрока (сравнение «ты на этой позиции — топы на ней»). Чистые функции — без файлов и сети.

const TR = 64;
const ZONE_FROM = 10, ZONE_TO = 30; // зона раунда — место, где игрок провёл больше всего времени с 0:10 по 0:30
const LEAVE_S = 3; // ушёл с позиции — провёл вне зоны 3 с подряд
const TRADE_S = 3;
const NADES = ["smoke", "flash", "molotov", "he"];

const placeOf = (a, p) => (p && p[9] != null && p[9] >= 0 ? a.places[p[9]] : null);
const sec = (r, tick) => Math.round(((tick - r.freezeEnd) / TR) * 10) / 10;
const median = (xs) => { const s = xs.filter((x) => x != null).sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : null; };
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/** Записи «игрок × раунд»: зона, гранаты, уход с позиции, смерть */
export function roleRounds(a) {
  const out = [];
  for (const r of a.rounds) {
    if (!r.frames.length) continue;
    const kills = [...r.kills].sort((x, y) => x.t - y.t);
    const ids = new Set(r.frames[0][1].map((p) => p[0]));
    for (const i of ids) {
      const death = kills.find((k) => k.v === i);
      const until = death ? death.t : r.end;
      // по кадрам: место игрока, пока жив
      const track = [];
      let side = null;
      for (const [t, l] of r.frames) {
        if (t < r.freezeEnd || t > until) continue;
        const q = l.find((x) => x[0] === i);
        if (!q || q[6] <= 0) continue;
        side ??= q[1] === 0 ? "T" : "CT";
        track.push([t, placeOf(a, q)]);
      }
      if (!side || !track.length) continue;
      // зона: самое частое место в окне 0:10–0:30 (умер раньше 0:10 — зоны нет)
      const win = track.filter(([t, p]) => p && t >= r.freezeEnd + ZONE_FROM * TR && t <= r.freezeEnd + ZONE_TO * TR);
      if (win.length < 8) continue; // меньше секунды в окне
      const cnt = new Map();
      for (const [, p] of win) cnt.set(p, (cnt.get(p) ?? 0) + 1);
      const zone = [...cnt.entries()].sort((x, y) => y[1] - x[1])[0][0];
      // уход: после 0:10 — первое место, где пробыл вне зоны LEAVE_S подряд
      let left = null, run = null;
      for (const [t, p] of track) {
        if (t < r.freezeEnd + ZONE_FROM * TR) continue;
        if (!p || p === zone) { run = null; continue; }
        if (!run) run = { from: t, place: p };
        if (t - run.from >= LEAVE_S * TR) { left = { at: sec(r, run.from), to: p, t: run.from }; break; }
      }
      const at = (s) => track.findLast(([t]) => t <= r.freezeEnd + s * TR)?.[1] ?? null;
      const alive = (s) => until >= r.freezeEnd + s * TR;
      // первое убийство раунда не в моей зоне и без моего участия — повод для перетяжки
      const elsewhere = kills.find((k) => k.a !== i && k.v !== i && k.t > r.freezeEnd + ZONE_FROM * TR && k.t < until && placeOf(a, r.frames.findLast((f) => f[0] <= k.t)?.[1].find((x) => x[0] === k.v)) !== zone);
      const react = elsewhere && left && left.t >= elsewhere.t ? r1((left.t - elsewhere.t) / TR) : null;
      const revenge = death && kills.find((x) => x.t > death.t && x.t - death.t <= TRADE_S * TR && x.v === death.a && x.a != null && x.a !== i);
      const diedPlace = death ? track[track.length - 1]?.[1] ?? null : null;
      out.push({
        round: r.n, player: i, side, zone, won: r.winner === side, t: r.freezeEnd + 20 * TR, endAt: sec(r, until), buy: r[`buy${side}`] ?? null,
        left, at40: alive(40) ? at(40) : null, at60: alive(60) ? at(60) : null, alive40: alive(40), alive60: alive(60),
        elsewhere: elsewhere ? sec(r, elsewhere.t) : null, react, stayedAfter: !!elsewhere && !left,
        died: death ? { at: sec(r, death.t), t: death.t, place: diedPlace, inZone: diedPlace === zone, traded: !!revenge } : null,
        kills: kills.filter((k) => k.a === i && k.v !== i).length,
        opening: kills[0]?.a === i,
        nades: r.nades.filter((n) => n.p === i && NADES.includes(n.type) && n.rt >= -2).map((n) => ({ type: n.type, to: n.to ?? null, from: n.from ?? null, rt: n.rt, t0: n.t0, t1: n.t1 })),
        plant: r.bomb?.planted ? sec(r, r.bomb.planted.t) : null,
      });
    }
  }
  return out;
}

/** Цифры по набору записей одной зоны (для про — по всем демкам, для игрока — по его раундам) */
export function roleNumbers(recs) {
  const n = recs.length;
  const deaths = recs.filter((x) => x.died);
  const lefts = recs.filter((x) => x.left);
  const to = new Map();
  for (const x of lefts) to.set(x.left.to, (to.get(x.left.to) ?? 0) + 1);
  return {
    rounds: n,
    win: pct(recs.filter((x) => x.won).length, n),
    kpr: n ? Math.round((recs.reduce((s, x) => s + x.kills, 0) / n) * 100) / 100 : 0,
    death: pct(deaths.length, n),
    earlyDeath: pct(deaths.filter((x) => x.died.at < 30 && x.died.inZone).length, n), // умер на позиции в первые 30 с
    deathInZone: pct(deaths.filter((x) => x.died.inZone).length, n),
    traded: pct(deaths.filter((x) => x.died.traded).length, deaths.length),
    opening: pct(recs.filter((x) => x.opening).length, n),
    stay40: pct(recs.filter((x) => x.alive40 && x.at40 === x.zone).length, recs.filter((x) => x.alive40).length), // жив на 0:40 — всё ещё на позиции
    stay60: pct(recs.filter((x) => x.alive60 && x.at60 === x.zone).length, recs.filter((x) => x.alive60).length),
    leftAt: median(lefts.map((x) => x.left.at)),
    leftTo: [...to.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([place, k]) => ({ place, share: pct(k, lefts.length) })),
    react: median(recs.map((x) => x.react)), // с первого убийства в другом месте до ухода с позиции
    reactN: recs.filter((x) => x.react != null).length,
    stayedAfter: pct(recs.filter((x) => x.stayedAfter).length, recs.filter((x) => x.elsewhere != null).length), // остался на позиции, хотя стрельба в другом месте
    nadesPerRound: n ? Math.round((recs.reduce((s, x) => s + x.nades.length, 0) / n) * 100) / 100 : 0,
  };
}

/** Какие гранаты кидают с позиции: тип + куда легла → в скольких % раундов и на какой секунде */
export function roleNades(recs) {
  const m = new Map();
  for (const x of recs) {
    const seen = new Set();
    for (const nd of x.nades) {
      if (!nd.to) continue;
      const k = `${nd.type}|${nd.to}`;
      if (!m.has(k)) m.set(k, { type: nd.type, to: nd.to, rounds: 0, rts: [], ex: [] });
      const g = m.get(k);
      if (!seen.has(k)) { g.rounds++; seen.add(k); }
      g.rts.push(nd.rt);
      if (x.ref && g.ex.length < 3) g.ex.push({ ...x.ref, t: nd.t0, t1: nd.t1 });
    }
  }
  return [...m.values()].map((g) => ({ type: g.type, to: g.to, share: pct(g.rounds, recs.length), rounds: g.rounds, rt: median(g.rts), examples: g.ex })).sort((x, y) => y.share - x.share);
}

/**
 * Библиотека позиций карты из про-демок: list — [{ id, a }].
 * Позиция попадает в библиотеку, если её сыграли хотя бы MIN раундов.
 */
export function proRoles(list, MIN = 8) {
  const all = [];
  for (const { id, a } of list) {
    for (const x of roleRounds(a)) all.push({ ...x, who: a.players[x.player]?.name ?? null, team: a.teams[a.players[x.player]?.team] ?? null, ref: { analysis: id, round: x.round, t: x.t, who: a.players[x.player]?.name ?? null } });
  }
  const sideTotal = { T: all.filter((x) => x.side === "T").length, CT: all.filter((x) => x.side === "CT").length };
  const groups = new Map();
  for (const x of all) { const k = `${x.side}|${x.zone}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  const roles = [];
  for (const g of groups.values()) {
    if (g.length < MIN) continue;
    const who = new Map();
    for (const x of g) if (x.who) who.set(x.who, { n: (who.get(x.who)?.n ?? 0) + 1, team: x.team });
    // примеры «как играют эту позицию»: выигранные раунды, где игрок выжил или убил
    const good = g.filter((x) => x.won && (x.kills > 0 || !x.died)).sort((x, y) => y.kills - x.kills);
    const seen = new Set(), examples = [];
    for (const x of good) { if (examples.length >= 6) break; if (seen.has(x.who) && examples.length < 3) continue; seen.add(x.who); examples.push({ ...x.ref, kills: x.kills, left: x.left?.at ?? null }); }
    roles.push({
      side: g[0].side, zone: g[0].zone, share: pct(g.length, sideTotal[g[0].side]),
      ...roleNumbers(g),
      pros: [...who.entries()].sort((x, y) => y[1].n - x[1].n).slice(0, 6).map(([name, v]) => ({ name, team: v.team, n: v.n })),
      nades: roleNades(g).filter((nd) => nd.rounds >= 3 && nd.share >= 5).slice(0, 10),
      examples,
    });
  }
  return roles.sort((x, y) => y.rounds - x.rounds);
}
