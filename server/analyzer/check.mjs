// Проверка игроков по демке: покадрово (все тики) — прицел, реакция, слежение за невидимым врагом, движение.
//   node check.mjs <файл.dem> [выход.json]
// Считает всех десятерых: цифры одного игрока имеют смысл только рядом с остальными.
// Результат — признаки, а не приговор: каждая цифра сопровождается числом эпизодов и списком моментов для просмотра.
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { loadGeometry } from "./geometry.mjs";

const require = createRequire(import.meta.url);
const P = require("@laihoe/demoparser2");

const TICK = 64;
const RAD = Math.PI / 180;
const FOV_HALF = 55; // градусов от прицела: дальше игрок врага на экране не видит
const INFO_SEEN = 4 * TICK; // команда видела врага за последние 4 с — его место известно
const INFO_HEARD = 2 * TICK; // слышал шаги или выстрелы за последние 2 с
const STEP_RANGE = 1150, SHOT_RANGE = 2200;
const ROUND_HEAD = 12 * TICK; // первые 12 с раунда все знают, откуда идёт соперник
const SMOKE_R = 150, SMOKE_LIFE = 22 * TICK;
const NOT_GUN = /knife|bayonet|grenade|flashbang|smoke|molotov|incendiary|decoy|c4|taser|inferno|world/i;
const FIELDS = ["X", "Y", "Z", "pitch", "yaw", "is_alive", "team_num", "ducking", "is_scoped", "flash_duration", "is_airborne", "LEFT", "RIGHT", "usercmd_mouse_dx", "usercmd_mouse_dy"];

const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const share = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);

export function check(file, opts = {}) {
  const map = P.parseHeader(file).map_name;
  const geo = opts.geometry ?? loadGeometry(map);

  // ── раунды: от конца фризтайма до конца раунда
  const evs = P.parseEvents(file, ["round_freeze_end", "round_end", "round_announce_match_start"], [], []);
  const of = (n) => evs.filter((e) => e.event_name === n).sort((a, b) => a.tick - b.tick);
  const matchStart = Math.max(0, ...of("round_announce_match_start").map((e) => e.tick));
  const ends = of("round_end").filter((e) => e.tick > matchStart);
  const rounds = [];
  for (const e of ends) {
    const prev = rounds.length ? rounds[rounds.length - 1].end : matchStart;
    const fr = of("round_freeze_end").filter((f) => f.tick > prev && f.tick < e.tick).pop();
    if (fr) rounds.push({ n: rounds.length + 1, start: fr.tick, end: e.tick });
  }

  // ── игроки
  const players = [];
  const idOf = new Map();
  const pid = (steamid, name) => {
    if (!steamid || steamid === "0") return -1;
    if (!idOf.has(steamid)) { idOf.set(steamid, players.length); players.push({ steamid: String(steamid), name: name ?? "?" }); }
    return idOf.get(steamid);
  };

  // ── события
  const ev = (n, extra = []) => { try { return P.parseEvent(file, n, extra, []); } catch { return []; } };
  const deaths = ev("player_death"), hurts = ev("player_hurt"), fires = ev("weapon_fire"), steps = ev("player_footstep");
  const smokes = ev("smokegrenade_detonate").map((s) => ({ x: s.x, y: s.y, z: s.z, t0: s.tick, t1: s.tick + SMOKE_LIFE }));

  const M = () => ({
    ticks: 0,
    // без информации о враге: тики, из них прицел ближе 5° и 10° к врагу за стеной
    blind: 0, blind5: 0, blind10: 0, tracks: 0, trackSec: 0,
    // выход врага в поле зрения
    sights: 0, sightAng: [], sightsCold: 0, sightColdAng: [], preaim: 0,
    ttd: [], ttdCold: [], fast: 0,
    // попадания
    hits: 0, turnBefore: [], snaps: 0, snapsNoMouse: 0, bigTurns: 0, bigTurnsNoMouse: 0,
    // убийства
    kills: 0, hs: 0, kSmoke: 0, kWall: 0, kBlind: 0, kNoscope: 0, kAir: 0, kWallCold: 0, kSmokeCold: 0, killDist: [],
    // движение
    shots: 0, shotsStill: 0, shotSpeed: [], adSwitch: 0, adPerfect: 0, adOverlap: 0, jumps: 0, bhops: 0, bhopBest: 0,
  });
  const stats = [];
  const st = (p) => (stats[p] ??= M());
  const moments = [];
  const moment = (p, r, t, k, v, d) => moments.push({ p, r: r.n, t, s: Math.round((t - r.start) / TICK), k, v: v ?? null, d: d ?? null });

  for (const r of rounds) {
    const ticks = [];
    for (let t = r.start; t <= r.end; t++) ticks.push(t);
    const rows = P.parseTicks(file, FIELDS, ticks);
    // S[i][p] — строка игрока p на тике r.start + i
    const S = Array.from({ length: ticks.length }, () => []);
    for (const row of rows) {
      if (row.team_num !== 2 && row.team_num !== 3) continue;
      const p = pid(row.steamid, row.name);
      if (p < 0) continue;
      players[p].team ??= row.team_num; // сторона в первом раунде, где встретился
      S[row.tick - r.start][p] = row;
    }
    const n = players.length;
    const eyeZ = (q) => q.Z + (q.ducking ? 46 : 64);
    const chestZ = (q) => q.Z + (q.ducking ? 28 : 40);
    const smoked = (ax, ay, az, bx, by, bz, t) => {
      for (const s of smokes) {
        if (t < s.t0 || t > s.t1) continue;
        const dx = bx - ax, dy = by - ay, dz = bz - az;
        const len2 = dx * dx + dy * dy + dz * dz || 1;
        let u = ((s.x - ax) * dx + (s.y - ay) * dy + (s.z + 50 - az) * dz) / len2;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const cx = ax + u * dx - s.x, cy = ay + u * dy - s.y, cz = az + u * dz - s.z - 50;
        if (cx * cx + cy * cy + cz * cz < SMOKE_R * SMOKE_R) return true;
      }
      return false;
    };
    /** 0 — глухая преграда, 1 — прямая видимость, 2 — только сквозь дым */
    const los = (a, e, t) => {
      if (!geo) return 1;
      const ax = a.X, ay = a.Y, az = eyeZ(a);
      const dx = e.X - ax, dy = e.Y - ay, len = Math.hypot(dx, dy) || 1;
      const sx = (-dy / len) * 13, sy = (dx / len) * 13;
      const head = e.Z + (e.ducking ? 44 : 62), chest = chestZ(e);
      const pts = [[e.X, e.Y, head], [e.X, e.Y, chest], [e.X, e.Y, e.Z + 14], [e.X + sx, e.Y + sy, chest], [e.X - sx, e.Y - sy, chest], [e.X + sx, e.Y + sy, head], [e.X - sx, e.Y - sy, head]];
      for (const q of pts) if (!geo.blocked(ax, ay, az, q[0], q[1], q[2])) return smoked(ax, ay, az, e.X, e.Y, chest, t) ? 2 : 1;
      return 0;
    };
    /** угол между прицелом a и направлением на грудь e, градусы */
    const aimAngle = (a, e) => {
      const dx = e.X - a.X, dy = e.Y - a.Y, dz = chestZ(e) - eyeZ(a);
      const len = Math.hypot(dx, dy, dz) || 1;
      const cp = Math.cos(a.pitch * RAD);
      const dot = (cp * Math.cos(a.yaw * RAD) * dx + cp * Math.sin(a.yaw * RAD) * dy - Math.sin(a.pitch * RAD) * dz) / len;
      return Math.acos(Math.max(-1, Math.min(1, dot))) / RAD;
    };

    // состояние пар (a смотрит на e)
    const key = (a, e) => a * 32 + e;
    const vis = new Map(); // key → 0/1/2 на текущем тике
    const lastSeenBy = new Map(); // key → тик, когда a сам видел e
    const lastTeamSeen = new Map(); // `${team}:${e}` → тик
    const lastHeard = new Map(); // key → тик
    const track = new Map(); // key → { from, bearing0, ex, ey }
    const pendingSight = []; // { a, e, t, cold }
    const sound = new Map(); // тик → [{ e, range }]
    for (const s of steps) if (s.tick >= r.start && s.tick <= r.end) (sound.get(s.tick) ?? sound.set(s.tick, []).get(s.tick)).push({ e: pid(s.user_steamid, s.user_name), range: STEP_RANGE });
    for (const f of fires) if (f.tick >= r.start && f.tick <= r.end && !/knife|bayonet/i.test(String(f.weapon))) (sound.get(f.tick) ?? sound.set(f.tick, []).get(f.tick)).push({ e: pid(f.user_steamid, f.user_name), range: SHOT_RANGE });

    const noInfo = (a, e, A, t) => vis.get(key(a, e)) !== 1 && t - (lastTeamSeen.get(`${A.team_num}:${e}`) ?? -1e9) > INFO_SEEN && t - (lastHeard.get(key(a, e)) ?? -1e9) > INFO_HEARD;
    const closeTrack = (a, e, t, E) => {
      const k = key(a, e), tr = track.get(k);
      if (!tr) return;
      track.delete(k);
      const dur = t - tr.from;
      if (dur < 40 || !E) return;
      const moved = Math.hypot(tr.lx - tr.ex, tr.ly - tr.ey);
      if (tr.sweep >= 10 && moved >= 150) {
        const m = st(a);
        m.tracks++; m.trackSec += dur / TICK;
        moment(a, r, tr.from, "track", e, { sec: r1(dur / TICK), sweep: Math.round(tr.sweep), dist: Math.round(tr.dist) });
      }
    };

    for (let i = 0; i < ticks.length; i++) {
      const t = ticks[i], now = S[i];
      // звук: шаги и выстрелы слышны врагам рядом
      for (const s of sound.get(t) ?? []) {
        const E = now[s.e];
        if (!E?.is_alive) continue;
        for (let a = 0; a < n; a++) {
          const A = now[a];
          if (A?.is_alive && A.team_num !== E.team_num && Math.hypot(A.X - E.X, A.Y - E.Y, A.Z - E.Z) < s.range) lastHeard.set(key(a, s.e), t);
        }
      }
      // видимость — каждый второй тик
      if (i % 2 === 0) {
        for (let a = 0; a < n; a++) {
          const A = now[a];
          for (let e = 0; e < n; e++) {
            const E = now[e];
            if (a === e || !A?.is_alive || !E?.is_alive || A.team_num === E.team_num) { vis.delete(key(a, e)); continue; }
            const l = los(A, E, t);
            const seen = l === 1 && aimAngle(A, E) < FOV_HALF && (A.flash_duration ?? 0) < 2.5 ? 1 : l === 0 ? 0 : 2;
            vis.set(key(a, e), seen);
          }
        }
      }
      for (let a = 0; a < n; a++) {
        const A = now[a];
        if (!A?.is_alive) continue;
        const m = st(a);
        m.ticks++;
        const prev = i > 0 ? S[i - 1][a] : null;
        // мышь и поворот
        if (prev?.is_alive) {
          const turn = angDiff(A.yaw, prev.yaw) + Math.abs(A.pitch - prev.pitch);
          if (turn >= 2) { m.bigTurns++; if (!(A.usercmd_mouse_dx || A.usercmd_mouse_dy)) m.bigTurnsNoMouse++; }
          // A/D
          if (A.LEFT && A.RIGHT) m.adOverlap++;
          const was = prev.LEFT && !prev.RIGHT ? 1 : prev.RIGHT && !prev.LEFT ? 2 : 0;
          const is = A.LEFT && !A.RIGHT ? 1 : A.RIGHT && !A.LEFT ? 2 : 0;
          if (was && is && was !== is) { m.adSwitch++; m.adPerfect++; }
          else if (is && !was) {
            // смена направления с паузой или перекрытием: ищем противоположную клавишу в последних 8 тиках
            for (let b = 2; b <= 8 && i - b >= 0; b++) {
              const q = S[i - b][a];
              if (!q) break;
              const w = q.LEFT && !q.RIGHT ? 1 : q.RIGHT && !q.LEFT ? 2 : 0;
              if (w) { if (w !== is) m.adSwitch++; break; }
            }
          }
          // прыжки: приземлился и снова в воздухе не позже чем через 2 тика
          if (prev.is_airborne && !A.is_airborne) A._land = t;
          else if (!prev.is_airborne) A._land = prev._land;
          if (!prev.is_airborne && A.is_airborne) {
            m.jumps++;
            if (A._land != null && t - A._land <= 2) { A._chain = (prev._chain ?? 0) + 1; if (A._chain === 3) moment(a, r, t, "bhop", null, null); }
            else A._chain = 0;
            if (A._chain > 0) { m.bhops++; if (A._chain > m.bhopBest) m.bhopBest = A._chain; }
          } else A._chain = prev._chain ?? 0;
        }
        for (let e = 0; e < n; e++) {
          const E = now[e];
          const k = key(a, e);
          if (a === e || !E?.is_alive || E.team_num === A.team_num) { if (track.has(k)) closeTrack(a, e, t, null); continue; }
          const v = vis.get(k);
          if (v === 1) {
            const before = lastSeenBy.get(k) ?? -1e9;
            if (t - before > 2 * TICK) {
              // враг вышел в поле зрения
              const cold = t - r.start > ROUND_HEAD && t - (lastTeamSeen.get(`${A.team_num}:${e}`) ?? -1e9) > INFO_SEEN && t - (lastHeard.get(k) ?? -1e9) > INFO_HEARD;
              const ang = aimAngle(A, E);
              m.sights++; m.sightAng.push(ang);
              if (cold) {
                m.sightsCold++; m.sightColdAng.push(ang);
                if (ang < 2.5) { m.preaim++; moment(a, r, t, "preaim", e, { ang: r1(ang), dist: Math.round(Math.hypot(E.X - A.X, E.Y - A.Y)) }); }
              }
              pendingSight.push({ a, e, t, cold });
            }
            lastSeenBy.set(k, t);
            lastTeamSeen.set(`${A.team_num}:${e}`, t);
            if (track.has(k)) closeTrack(a, e, t, E);
            continue;
          }
          // врага не видно: есть ли о нём информация
          const dist = Math.hypot(E.X - A.X, E.Y - A.Y, E.Z - A.Z);
          if (v !== 0 || dist > 3000 || t - r.start < ROUND_HEAD || !noInfo(a, e, A, t)) { if (track.has(k)) closeTrack(a, e, t, E); continue; }
          const ang = aimAngle(A, E);
          m.blind++;
          if (ang < 10) m.blind10++;
          if (ang < 5) m.blind5++;
          if (ang < 6) {
            const bearing = Math.atan2(E.Y - A.Y, E.X - A.X) / RAD;
            const tr = track.get(k);
            if (!tr) track.set(k, { from: t, b: bearing, sweep: 0, ex: E.X, ey: E.Y, lx: E.X, ly: E.Y, dist });
            else { tr.sweep += angDiff(bearing, tr.b); tr.b = bearing; tr.lx = E.X; tr.ly = E.Y; }
          } else if (track.has(k)) closeTrack(a, e, t, E);
        }
      }
    }
    for (const k of [...track.keys()]) closeTrack(k >> 5, k & 31, r.end, { ok: 1 });

    const rowAt = (t, p) => (t >= r.start && t <= r.end ? S[t - r.start][p] : null);
    const inRound = (x) => x.tick >= r.start && x.tick <= r.end;

    // ── попадания: первое попадание a→v в дуэли (новая дуэль — пауза больше 3 с)
    const lastHit = new Map();
    for (const h of hurts.filter(inRound).sort((x, y) => x.tick - y.tick)) {
      if (!h.attacker_steamid || h.attacker_steamid === h.user_steamid || NOT_GUN.test(String(h.weapon ?? ""))) continue;
      const a = pid(h.attacker_steamid, h.attacker_name), v = pid(h.user_steamid, h.user_name);
      if (a < 0 || v < 0) continue;
      const k = key(a, v), first = h.tick - (lastHit.get(k) ?? -1e9) > 3 * TICK;
      lastHit.set(k, h.tick);
      if (!first) continue;
      const m = st(a);
      m.hits++;
      // время от выхода врага до первого урона
      const sg = [...pendingSight].reverse().find((s) => s.a === a && s.e === v && s.t <= h.tick && h.tick - s.t <= 2 * TICK);
      if (sg) {
        const ms = Math.round(((h.tick - sg.t) * 1000) / TICK);
        m.ttd.push(ms);
        if (sg.cold) {
          m.ttdCold.push(ms);
          if (ms < 160) { m.fast++; moment(a, r, sg.t, "fast", v, { ms }); }
        }
      }
      // поворот прицела перед попаданием
      let travel = 0, mouse = 0, peak = 0;
      const A0 = rowAt(h.tick - 4, a), A1 = rowAt(h.tick, a);
      for (let b = 0; b < 8; b++) {
        const q = rowAt(h.tick - b, a), w = rowAt(h.tick - b - 1, a);
        if (!q || !w) break;
        const d = Math.hypot(angDiff(q.yaw, w.yaw), q.pitch - w.pitch);
        travel += d;
        if (b < 4) { mouse += Math.abs(q.usercmd_mouse_dx ?? 0) + Math.abs(q.usercmd_mouse_dy ?? 0); if (d > peak) peak = d; }
      }
      m.turnBefore.push(travel);
      if (A0 && A1) {
        const net = Math.hypot(angDiff(A1.yaw, A0.yaw), A1.pitch - A0.pitch);
        let after = 0;
        for (let b = 1; b <= 3; b++) { const q = rowAt(h.tick + b, a), w = rowAt(h.tick + b - 1, a); if (q && w) after += Math.hypot(angDiff(q.yaw, w.yaw), q.pitch - w.pitch); }
        // рывок: за 4 тика (60 мс) прицел перенесён на 12°+ и сразу попал
        if (net >= 12) {
          m.snaps++;
          const noMouse = mouse === 0;
          if (noMouse) m.snapsNoMouse++;
          moment(a, r, h.tick, noMouse ? "snap0" : "snap", v, { deg: r1(net), peak: r1(peak), after: r1(after), mouse, hs: h.hitgroup === "head" || h.hitgroup === 1 ? 1 : 0 });
        }
      }
    }

    // ── убийства
    for (const d of deaths.filter(inRound)) {
      if (!d.attacker_steamid || d.attacker_steamid === d.user_steamid || NOT_GUN.test(String(d.weapon ?? ""))) continue;
      const a = pid(d.attacker_steamid, d.attacker_name), v = pid(d.user_steamid, d.user_name);
      if (a < 0 || v < 0) continue;
      const m = st(a);
      m.kills++;
      if (d.headshot) m.hs++;
      if (d.attackerblind) m.kBlind++;
      if (d.noscope) m.kNoscope++;
      if (d.attackerinair) m.kAir++;
      if (d.distance != null) m.killDist.push(d.distance);
      const A = rowAt(d.tick - 1, a);
      // знала ли команда, где жертва, за 4 с до убийства (не считая самого момента)
      let known = false;
      for (let b = 8; b <= INFO_SEEN && !known; b += 8) {
        const q = rowAt(d.tick - b, a), w = rowAt(d.tick - b, v);
        if (!q || !w) break;
        for (let mate = 0; mate < n && !known; mate++) {
          const Mt = rowAt(d.tick - b, mate);
          if (Mt?.is_alive && Mt.team_num === q.team_num && los(Mt, w, d.tick - b) === 1 && aimAngle(Mt, w) < FOV_HALF) known = true;
        }
      }
      if (d.thrusmoke) { m.kSmoke++; if (!known && A) { m.kSmokeCold++; moment(a, r, d.tick, "smokekill", v, { hs: d.headshot ? 1 : 0, w: d.weapon }); } }
      if ((d.penetrated ?? 0) > 0) { m.kWall++; if (!known && A) { m.kWallCold++; moment(a, r, d.tick, "wallkill", v, { hs: d.headshot ? 1 : 0, w: d.weapon }); } }
    }

    // ── выстрелы: скорость в момент выстрела
    for (const f of fires.filter(inRound)) {
      if (NOT_GUN.test(String(f.weapon ?? ""))) continue;
      const a = pid(f.user_steamid, f.user_name);
      const q = rowAt(f.tick, a), w = rowAt(f.tick - 1, a);
      if (a < 0 || !q || !w) continue;
      const speed = Math.hypot(q.X - w.X, q.Y - w.Y) * TICK;
      const m = st(a);
      m.shots++; m.shotSpeed.push(speed);
      if (speed < 40) m.shotsStill++;
    }
  }

  // ── итог по игрокам
  const out = players.map((p, i) => {
    const m = stats[i] ?? M();
    return {
      steamid: p.steamid, name: p.name, side: p.team === 2 ? "T" : "CT",
      sec: Math.round(m.ticks / TICK),
      wall: {
        blindSec: Math.round(m.blind / TICK), aim5: share(m.blind5, m.blind), aim10: share(m.blind10, m.blind),
        tracks: m.tracks, trackSec: r1(m.trackSec),
        sights: m.sights, sightsCold: m.sightsCold, sightAng: r1(med(m.sightAng)), sightColdAng: r1(med(m.sightColdAng)), preaim: m.preaim,
        killsWall: m.kWall, killsWallCold: m.kWallCold, killsSmoke: m.kSmoke, killsSmokeCold: m.kSmokeCold,
      },
      aim: {
        hits: m.hits, ttd: med(m.ttd), ttdN: m.ttd.length, ttdCold: med(m.ttdCold), ttdColdN: m.ttdCold.length, fast: m.fast,
        turnBefore: r1(med(m.turnBefore)), snaps: m.snaps, snapsNoMouse: m.snapsNoMouse,
        bigTurns: m.bigTurns, bigTurnsNoMouse: share(m.bigTurnsNoMouse, m.bigTurns),
        kills: m.kills, hs: share(m.hs, m.kills), killsBlind: m.kBlind, killsNoscope: m.kNoscope, killsAir: m.kAir, killDist: r1(med(m.killDist)),
      },
      move: {
        shots: m.shots, still: share(m.shotsStill, m.shots), shotSpeed: Math.round(med(m.shotSpeed) ?? 0),
        adSwitch: m.adSwitch, adPerfect: share(m.adPerfect, m.adSwitch), adOverlap: share(m.adOverlap, m.ticks),
        jumps: m.jumps, bhops: m.bhops, bhopBest: m.bhopBest,
      },
    };
  });
  return { v: 1, map, rounds: rounds.length, geometry: !!geo, players: out, moments };
}

if (process.argv[1]?.endsWith("check.mjs")) {
  const [file, outFile] = process.argv.slice(2);
  if (!file) { console.error("node check.mjs <файл.dem> [выход.json]"); process.exit(1); }
  const t0 = Date.now();
  const res = check(file);
  if (outFile) writeFileSync(outFile, JSON.stringify(res));
  console.log(`${res.map}, раундов ${res.rounds}, геометрия ${res.geometry ? "есть" : "НЕТ"}, ${((Date.now() - t0) / 1000).toFixed(0)} с`);
  const row = (p) => {
    const o = {};
    o.name = p.name;
    o.wall5 = p.wall.aim5; o.wall10 = p.wall.aim10; o.blindSec = p.wall.blindSec; o.tracks = p.wall.tracks;
    o.preaim = p.wall.preaim + "/" + p.wall.sightsCold; o.exitAng = p.wall.sightColdAng;
    o.ttdCold = p.aim.ttdCold; o.n = p.aim.ttdColdN; o.fast = p.aim.fast;
    o.snaps = p.aim.snaps + "(" + p.aim.snapsNoMouse + ")"; o.noMouse = p.aim.bigTurnsNoMouse;
    o.hs = p.aim.hs; o.K = p.aim.kills; o.wallK = p.wall.killsWallCold + "/" + p.wall.killsWall; o.smokeK = p.wall.killsSmokeCold + "/" + p.wall.killsSmoke;
    o.still = p.move.still; o.ad = p.move.adPerfect; o.adOver = p.move.adOverlap; o.bhop = p.move.bhopBest;
    return o;
  };
  console.table(res.players.map(row));
  const kinds = {};
  for (const m of res.moments) kinds[m.k] = (kinds[m.k] ?? 0) + 1;
  console.log("моменты:", kinds);
}
