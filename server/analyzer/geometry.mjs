// Геометрия карты из файлов игры (maps/<карта>.vpk → world_physics) и проверка прямой видимости между двумя точками.
// В расчёт идут только сплошные стены и объекты («Default»): сетки, стёкла, клипы игроков и небо обзор не закрывают.
// Двери и разрушаемые предметы — отдельные сущности, в физике карты их нет: считаем, что через них видно.
// Так ошибка возможна только в сторону «видел» — «не видел» означает глухую преграду.
import { existsSync } from "node:fs";
import path from "node:path";
import { parseKV3, resourceBlocks } from "./kv3.mjs";
import { openVpk } from "./vpk.mjs";

const GAME = process.env.F16_GAME_DIR ?? "D:/cs2server/game/csgo";
const LEAF = 8;

export function loadGeometry(map, gameDir = GAME) {
  const file = path.join(gameDir, "maps", `${map}.vpk`);
  if (!existsSync(file)) return null;
  const raw = openVpk(file).read(`maps/${map}/world_physics.vmdl_c`);
  if (!raw) return null;
  const phys = parseKV3(resourceBlocks(raw).PHYS);
  const solid = new Set();
  phys.m_collisionAttributes.forEach((a, i) => {
    if (String(a.m_CollisionGroupString).toLowerCase() === "default" && !a.m_InteractAsStrings.length && !a.m_InteractExcludeStrings.length) solid.add(i);
  });

  // примитивы: треугольник (9 чисел) или выпуклое тело (плоскости); у каждого — коробка
  const tris = [];
  const hulls = [];
  for (const part of phys.m_parts) {
    for (const m of part.m_rnShape.m_meshes) {
      if (!solid.has(m.m_nCollisionAttributeIndex)) continue;
      const v = m.m_Mesh.m_Vertices, t = m.m_Mesh.m_Triangles;
      for (let i = 0; i + 12 <= t.length; i += 12) {
        for (let k = 0; k < 3; k++) {
          const at = t.readInt32LE(i + k * 4) * 12;
          tris.push(v.readFloatLE(at), v.readFloatLE(at + 4), v.readFloatLE(at + 8));
        }
      }
    }
    for (const h of part.m_rnShape.m_hulls) {
      if (!solid.has(h.m_nCollisionAttributeIndex)) continue;
      const p = h.m_Hull.m_Planes, b = h.m_Hull.m_Bounds;
      const planes = new Float32Array(p.length / 4);
      for (let i = 0; i < planes.length; i++) planes[i] = p.readFloatLE(i * 4);
      hulls.push({ planes, min: b.m_vMinBounds, max: b.m_vMaxBounds });
    }
  }
  const T = new Float32Array(tris);
  const nT = T.length / 9, n = nT + hulls.length;
  const bmin = new Float32Array(n * 3), bmax = new Float32Array(n * 3), cen = new Float32Array(n * 3);
  for (let i = 0; i < nT; i++) {
    for (let a = 0; a < 3; a++) {
      const x = T[i * 9 + a], y = T[i * 9 + 3 + a], z = T[i * 9 + 6 + a];
      bmin[i * 3 + a] = Math.min(x, y, z);
      bmax[i * 3 + a] = Math.max(x, y, z);
    }
  }
  hulls.forEach((h, k) => { for (let a = 0; a < 3; a++) { bmin[(nT + k) * 3 + a] = h.min[a]; bmax[(nT + k) * 3 + a] = h.max[a]; } });
  for (let i = 0; i < n * 3; i++) cen[i] = (bmin[i] + bmax[i]) / 2;

  // дерево коробок: узел = [min3, max3], left/right или диапазон примитивов
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  const nodes = []; // {min,max,l,r,from,to}
  const build = (from, to) => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) {
      const p = order[i] * 3;
      for (let a = 0; a < 3; a++) { if (bmin[p + a] < mn[a]) mn[a] = bmin[p + a]; if (bmax[p + a] > mx[a]) mx[a] = bmax[p + a]; }
    }
    const id = nodes.length;
    const node = { mn, mx, l: -1, r: -1, from, to };
    nodes.push(node);
    if (to - from <= LEAF) return id;
    const ax = mx[0] - mn[0] > mx[1] - mn[1] ? (mx[0] - mn[0] > mx[2] - mn[2] ? 0 : 2) : mx[1] - mn[1] > mx[2] - mn[2] ? 1 : 2;
    const sub = order.subarray(from, to);
    sub.sort((a, b) => cen[a * 3 + ax] - cen[b * 3 + ax]);
    const mid = (from + to) >> 1;
    node.l = build(from, mid);
    node.r = build(mid, to);
    return id;
  };
  build(0, n);

  const EPS = 1e-6;
  /** Отрезок a→b упирается в сплошную преграду? */
  function blocked(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12);
    const stack = [0];
    while (stack.length) {
      const nd = nodes[stack.pop()];
      // отрезок против коробки
      let t0 = 0, t1 = 1, a, b;
      a = (nd.mn[0] - ax) * ix; b = (nd.mx[0] - ax) * ix; if (a > b) { const s = a; a = b; b = s; } if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 > t1) continue;
      a = (nd.mn[1] - ay) * iy; b = (nd.mx[1] - ay) * iy; if (a > b) { const s = a; a = b; b = s; } if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 > t1) continue;
      a = (nd.mn[2] - az) * iz; b = (nd.mx[2] - az) * iz; if (a > b) { const s = a; a = b; b = s; } if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 > t1) continue;
      if (nd.l >= 0) { stack.push(nd.l, nd.r); continue; }
      for (let i = nd.from; i < nd.to; i++) {
        const p = order[i];
        if (p < nT) {
          // Мёллер — Трумбор
          const o = p * 9;
          const e1x = T[o + 3] - T[o], e1y = T[o + 4] - T[o + 1], e1z = T[o + 5] - T[o + 2];
          const e2x = T[o + 6] - T[o], e2y = T[o + 7] - T[o + 1], e2z = T[o + 8] - T[o + 2];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (det > -EPS && det < EPS) continue;
          const inv = 1 / det;
          const tx = ax - T[o], ty = ay - T[o + 1], tz = az - T[o + 2];
          const u = (tx * px + ty * py + tz * pz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (t > 0.001 && t < 0.999) return true;
        } else {
          // выпуклое тело: отрезок обрезаем по плоскостям (внутри — n·x ≤ d)
          const pl = hulls[p - nT].planes;
          let lo = 0, hi = 1, hit = true;
          for (let k = 0; k < pl.length; k += 4) {
            const dist = pl[k] * ax + pl[k + 1] * ay + pl[k + 2] * az - pl[k + 3];
            const den = pl[k] * dx + pl[k + 1] * dy + pl[k + 2] * dz;
            if (den > -EPS && den < EPS) { if (dist > 0) { hit = false; break; } continue; }
            const t = -dist / den;
            if (den < 0) { if (t > lo) lo = t; } else if (t < hi) hi = t;
            if (lo > hi) { hit = false; break; }
          }
          if (hit && hi > 0.001 && lo < 0.999) return true;
        }
      }
    }
    return false;
  }

  return { map, triangles: nT, hulls: hulls.length, blocked };
}
