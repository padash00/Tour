import "server-only";
import { createPublicKey, randomBytes, verify } from "node:crypto";
import { db } from "./supabase";

/**
 * F16 Guard — античит на ПК игрока (клиент: server/guard). Устройство — установка Guard со своим ключом ECDSA P-256
 * (закрытая часть остаётся на ПК под DPAPI). Каждые BEAT_SECONDS Guard присылает подписанную отметку «работаю,
 * Steam такой-то, проверки чистые» на одноразовый вызов сайта — повторить старую отметку нельзя.
 *
 * Привязки к аккаунту нет: Steam Guard берёт из запущенного на ПК клиента Steam, а сервер матча сверяет адрес игрока
 * в игре с адресами, откуда работает его Guard (внешний IP и адреса в локальной сети). Guard, запущенный на чистом
 * соседнем ПК за другого игрока, не совпадёт по адресу. Сервер с включённым Guard (MatchZy через агента) пускает
 * только тех, у кого свежая чистая отметка с того же адреса.
 */

export const BEAT_SECONDS = 10;
/** отметка считается живой столько секунд: пара пропущенных из-за сети отметок не выкидывает игрока */
export const ALIVE_SECONDS = 35;
/** Минимальная версия клиента: версии со старым протоколом не пускаем */
export const MIN_VERSION = "1.0.0";

export type GuardStatus = "ok" | "no_steam" | "banned" | "outdated";
type Device = { id: string; public_key: string; banned: boolean; ban_reason: string | null };
type Live = { deviceId: string; at: number; status: GuardStatus; cs2: boolean; flags: string[]; ips: string[]; version: string };

type Hub = {
  nonces: Map<string, { nonce: string; exp: number }>;
  live: Map<string, Live>;
  devices: Map<string, { d: Device; at: number }>;
  seen: Map<string, number>;
};
const g = globalThis as { __f16Guard?: Hub };
const hub: Hub = (g.__f16Guard ??= { nonces: new Map(), live: new Map(), devices: new Map(), seen: new Map() });

const newer = (a: string, b: string) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return true;
};
const newNonce = (deviceId: string) => {
  const nonce = randomBytes(18).toString("base64url");
  hub.nonces.set(deviceId, { nonce, exp: Date.now() + (BEAT_SECONDS * 3 + 10) * 1000 });
  return nonce;
};
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

async function device(id: string): Promise<Device | null> {
  const c = hub.devices.get(id);
  if (c && Date.now() - c.at < 60_000) return c.d;
  const { data } = await db().from("guard_devices").select("id, public_key, banned, ban_reason").eq("id", id).maybeSingle();
  if (!data) return null;
  hub.devices.set(id, { d: data, at: Date.now() });
  return data;
}

/** Первый запуск Guard: устройство с ключом. Известный ключ — то же устройство (обновление Guard с сохранённым ключом) */
export async function registerDevice(publicKey: string, fingerprint: string, version: string) {
  try {
    createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
  } catch {
    return { error: "key" as const };
  }
  const fp = fingerprint.slice(0, 128);
  // железо уже в бане на другом устройстве — новое устройство тоже в бане (переустановка Guard бан не снимает)
  const { data: bannedHw } = fp ? await db().from("guard_devices").select("id").eq("fingerprint", fp).eq("banned", true).limit(1) : { data: [] };
  const ban = bannedHw?.length ? { banned: true, ban_reason: "бан по железу" } : {};
  const { data: had } = await db().from("guard_devices").select("id").eq("public_key", publicKey).maybeSingle();
  if (had) {
    await db().from("guard_devices").update({ fingerprint: fp, version: version.slice(0, 20), ...ban }).eq("id", had.id);
    hub.devices.delete(had.id);
    return { deviceId: had.id };
  }
  const { data, error } = await db().from("guard_devices").insert({ public_key: publicKey, fingerprint: fp, version: version.slice(0, 20), ...ban }).select("id").single();
  if (error || !data) return { error: "db" as const };
  return { deviceId: data.id };
}

type BeatIn = { deviceId?: unknown; nonce?: unknown; payload?: unknown; sig?: unknown };
type Payload = { steam?: string; cs2?: boolean; v?: string; flags?: string[]; lan?: string[] };

/**
 * Отметка Guard. Без nonce — только выдать вызов (первая отметка после запуска).
 * Подпись: ECDSA P-256 SHA-256 в формате IEEE P1363 (r||s) над строкой `${nonce}.${payload}`.
 * ip — внешний адрес, с которого пришла отметка (из прокси).
 */
export async function beat(input: BeatIn, ip: string | null) {
  const id = String(input.deviceId ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "device" as const };
  const d = await device(id);
  if (!d) return { error: "device" as const };
  if (!input.nonce) return { nonce: newNonce(id), every: BEAT_SECONDS };
  const want = hub.nonces.get(id);
  hub.nonces.delete(id);
  if (!want || want.nonce !== input.nonce || want.exp < Date.now()) return { nonce: newNonce(id), every: BEAT_SECONDS, error: "nonce" as const };
  const payload = String(input.payload ?? "");
  let good = false;
  try {
    const key = createPublicKey({ key: Buffer.from(d.public_key, "base64"), format: "der", type: "spki" });
    good = verify("sha256", Buffer.from(`${input.nonce}.${payload}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(String(input.sig ?? ""), "base64"));
  } catch {
    good = false;
  }
  if (!good) return { nonce: newNonce(id), every: BEAT_SECONDS, error: "sig" as const };
  let p: Payload = {};
  try {
    p = JSON.parse(payload) as Payload;
  } catch {}
  const steam = typeof p.steam === "string" && /^7656\d{13}$/.test(p.steam) ? p.steam : null;
  const version = String(p.v ?? "0").slice(0, 20);
  const status: GuardStatus = d.banned ? "banned" : !newer(version, MIN_VERSION) ? "outdated" : !steam ? "no_steam" : "ok";
  const flags = Array.isArray(p.flags) ? p.flags.map(String).slice(0, 20) : [];
  const lan = Array.isArray(p.lan) ? p.lan.map(String).filter((x) => IPV4.test(x)).slice(0, 8) : [];
  const ips = [...new Set([...(ip && IPV4.test(ip) ? [ip] : []), ...lan])];
  if (steam) hub.live.set(steam, { deviceId: id, at: Date.now(), status, cs2: !!p.cs2, flags, ips, version });
  // в базу — не чаще раза в минуту на устройство
  if (Date.now() - (hub.seen.get(id) ?? 0) > 60_000) {
    hub.seen.set(id, Date.now());
    await db().from("guard_devices").update({ last_seen_at: new Date().toISOString(), last_steam_id: steam, version }).eq("id", id);
  }
  return { nonce: newNonce(id), every: BEAT_SECONDS, status, ban: d.banned ? d.ban_reason : null };
}

export type GuardCheck = { ok: boolean; reason: GuardStatus | "offline"; ips: string[] };

/** Для сервера матча: у этих Steam сейчас живой чистый Guard и с каких адресов. Адрес сверяет сам сервер */
export function guardState(steamIds: string[]): Record<string, GuardCheck> {
  const out: Record<string, GuardCheck> = {};
  for (const s of steamIds) {
    const l = hub.live.get(s);
    if (!l || Date.now() - l.at > ALIVE_SECONDS * 1000) out[s] = { ok: false, reason: "offline", ips: [] };
    else out[s] = { ok: l.status === "ok", reason: l.status, ips: l.ips };
  }
  return out;
}
