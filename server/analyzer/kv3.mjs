// Чтение двоичного KeyValues3 версии 5 (Source 2) — в таком виде в файлах игры лежит физика карты.
// Формат — по описанию из открытого проекта ValveResourceFormat (MIT). Только чтение файлов игры.
import zlib from "node:zlib";

const T = { NULL: 1, BOOLEAN: 2, INT64: 3, UINT64: 4, DOUBLE: 5, STRING: 6, BLOB: 7, ARRAY: 8, OBJECT: 9, ARRAY_TYPED: 10, INT32: 11, UINT32: 12, TRUE: 13, FALSE: 14, INT64_ZERO: 15, INT64_ONE: 16, DOUBLE_ZERO: 17, DOUBLE_ONE: 18, FLOAT: 19, INT16: 20, UINT16: 21, INT8: 22, UINT8: 23, ARRAY_BYTE_LEN: 24, ARRAY_AUX: 25, UINT32_ZERO: 26, UINT32_ONE: 27 };

/** Блоки ресурса Source 2 (*.vmdl_c и т. п.): имя → срез файла */
export function resourceBlocks(buf) {
  const start = 8 + buf.readUInt32LE(8), n = buf.readUInt32LE(12);
  const out = {};
  for (let i = 0; i < n; i++) {
    const p = start + i * 12;
    const off = p + 4 + buf.readUInt32LE(p + 4);
    out[buf.toString("latin1", p, p + 4)] = buf.subarray(off, off + buf.readUInt32LE(p + 8));
  }
  return out;
}

function lanes(buf, start, n1, n2, n4, n8) {
  let off = start;
  const L = { b: buf, p1: off };
  off += n1;
  if (n2) off = (off + 1) & ~1;
  L.p2 = off; off += n2 * 2;
  if (n4) off = (off + 3) & ~3;
  L.p4 = off; off += n4 * 4;
  if (n8) off = (off + 7) & ~7;
  L.p8 = off; off += n8 * 8;
  L.end = off;
  return L;
}

/** Двоичный KV3 v5 → обычный объект JS. Большие числовые массивы — типизированными массивами, блобы — Buffer. */
export function parseKV3(src) {
  const magic = src.readUInt32LE(0);
  if (magic !== 0x4b563305) throw new Error(`KV3: неизвестная версия 0x${magic.toString(16)}`);
  let o = 20;
  const u32 = () => { const v = src.readUInt32LE(o); o += 4; return v; };
  const method = u32();
  o += 4; // словарь и размер кадра
  const n1 = u32(), n4 = u32(), n8 = u32(), nTypes = u32();
  o += 4; // объекты и массивы (u16 + u16)
  u32(); const cTotal = u32();
  const nBlobs = u32(), blobBytes = u32();
  const n2 = u32(); u32();
  const U1 = u32(), C1 = u32(), U2 = u32(), C2 = u32();
  const m1 = u32(), m2 = u32(), m4 = u32(), m8 = u32();
  u32(); const nObjects = u32(); u32(); u32();
  const unpack = (len, size) => {
    const part = src.subarray(o, o + (method === 0 ? size : len));
    o += part.length;
    if (method === 0) return part;
    if (method === 2) return zlib.zstdDecompressSync(part);
    throw new Error(`KV3: сжатие ${method} не поддерживается`);
  };
  const b1 = unpack(C1, U1), b2 = unpack(C2, U2);

  // буфер 1: строки и значения «вынесенных» массивов
  const A = lanes(b1, 0, n1, n2, n4, n8);
  const nStrings = b1.readInt32LE(A.p4);
  A.p4 += 4;
  const strings = [];
  for (let i = 0, p = A.p1; i < nStrings; i++) {
    const e = b1.indexOf(0, p);
    strings.push(b1.toString("utf8", p, e));
    p = e + 1;
  }
  // буфер 2: длины объектов, значения, типы, длины блобов
  let objAt = 0;
  const M = lanes(b2, nObjects * 4, m1, m2, m4, m8);
  let tp = M.end;
  let bl = tp + nTypes;
  const blobLens = [];
  for (let i = 0; i < nBlobs; i++) blobLens.push(b2.readInt32LE(bl + i * 4));
  let blobs = null, blobAt = 0, blobOff = 0;
  if (nBlobs) {
    const rest = src.subarray(o, o + (method === 0 ? blobBytes : cTotal - C1 - C2));
    blobs = method === 0 ? rest : zlib.zstdDecompressSync(rest, { maxOutputLength: blobBytes + 1024 });
    if (blobs.length !== blobBytes) throw new Error(`KV3: блобы ${blobs.length} вместо ${blobBytes}`);
  }

  const readType = () => {
    const b = b2[tp++];
    if (b & 0x80) tp++;
    if (b & 0x40) tp++;
    return b & 0x3f;
  };
  const i32main = () => { const v = b2.readInt32LE(M.p4); M.p4 += 4; return v; };
  const packed = (t, n, L) => {
    const take = (size, key, make) => { const at = L[key]; L[key] += n * size; return make(L.b.buffer.slice(L.b.byteOffset + at, L.b.byteOffset + at + n * size)); };
    switch (t) {
      case T.BOOLEAN: case T.UINT8: return take(1, "p1", (b) => new Uint8Array(b));
      case T.INT8: return take(1, "p1", (b) => new Int8Array(b));
      case T.INT16: return take(2, "p2", (b) => new Int16Array(b));
      case T.UINT16: return take(2, "p2", (b) => new Uint16Array(b));
      case T.INT32: return take(4, "p4", (b) => new Int32Array(b));
      case T.UINT32: return take(4, "p4", (b) => new Uint32Array(b));
      case T.FLOAT: return take(4, "p4", (b) => new Float32Array(b));
      case T.INT64: return take(8, "p8", (b) => new BigInt64Array(b));
      case T.UINT64: return take(8, "p8", (b) => new BigUint64Array(b));
      case T.DOUBLE: return take(8, "p8", (b) => new Float64Array(b));
      default: return null;
    }
  };
  const value = (t, L) => {
    switch (t) {
      case T.NULL: return null;
      case T.TRUE: return true;
      case T.FALSE: return false;
      case T.INT64_ZERO: case T.DOUBLE_ZERO: case T.UINT32_ZERO: return 0;
      case T.INT64_ONE: case T.DOUBLE_ONE: case T.UINT32_ONE: return 1;
      case T.BOOLEAN: return L.b[L.p1++] !== 0;
      case T.INT8: return L.b.readInt8(L.p1++);
      case T.UINT8: return L.b[L.p1++];
      case T.INT16: { const v = L.b.readInt16LE(L.p2); L.p2 += 2; return v; }
      case T.UINT16: { const v = L.b.readUInt16LE(L.p2); L.p2 += 2; return v; }
      case T.INT32: { const v = L.b.readInt32LE(L.p4); L.p4 += 4; return v; }
      case T.UINT32: { const v = L.b.readUInt32LE(L.p4); L.p4 += 4; return v; }
      case T.FLOAT: { const v = L.b.readFloatLE(L.p4); L.p4 += 4; return v; }
      case T.INT64: { const v = Number(L.b.readBigInt64LE(L.p8)); L.p8 += 8; return v; }
      case T.UINT64: { const v = Number(L.b.readBigUInt64LE(L.p8)); L.p8 += 8; return v; }
      case T.DOUBLE: { const v = L.b.readDoubleLE(L.p8); L.p8 += 8; return v; }
      case T.STRING: { const id = i32main(); return id >= 0 && id < strings.length ? strings[id] : ""; }
      case T.BLOB: { const len = blobLens[blobAt++]; const v = blobs.subarray(blobOff, blobOff + len); blobOff += len; return v; }
      case T.ARRAY: { const n = i32main(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = value(readType(), M); return a; }
      case T.OBJECT: {
        const n = b2.readInt32LE(objAt); objAt += 4;
        const obj = {};
        for (let i = 0; i < n; i++) { const t2 = readType(); const key = strings[i32main()]; obj[key] = value(t2, M); }
        return obj;
      }
      case T.ARRAY_TYPED: case T.ARRAY_BYTE_LEN: case T.ARRAY_AUX: {
        const n = t === T.ARRAY_TYPED ? i32main() : b2[M.p1++];
        const sub = readType();
        const from = t === T.ARRAY_AUX ? A : M;
        const fast = packed(sub, n, from);
        if (fast) return fast;
        const a = new Array(n);
        for (let i = 0; i < n; i++) a[i] = value(sub, from);
        return a;
      }
      default: throw new Error(`KV3: неизвестный тип узла ${t}`);
    }
  };
  return value(readType(), M);
}
