import "server-only";
import { createHash, createPublicKey, randomBytes, randomInt, verify } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { guardRules } from "./guard-rules";
import { db } from "./supabase";

/**
 * F16 Guard — античит на ПК игрока (клиент: server/guard). Устройство — установка Guard со своим ключом ECDSA P-256
 * (закрытая часть остаётся на ПК под DPAPI). Каждые BEAT_SECONDS Guard присылает подписанную отметку на одноразовый
 * вызов сайта — повторить или подделать отметку нельзя.
 *
 * Вход как в клиент FACEIT: Guard просит код входа (подписанной отметкой), открывает сайт /guard/login?code=…, игрок
 * подтверждает «Продолжить как …» — устройство привязано к его аккаунту. «Выйти из аккаунта» в Guard отвязывает.
 * Сервер матча пускает игрока, если его аккаунт вошёл в живой Guard, в Steam на том ПК тот же аккаунт, и адрес игрока
 * в игре — один из адресов Guard (внешний IP или адрес в локальной сети).
 */

export const BEAT_SECONDS = 10;
/** отметка считается живой столько секунд: пара пропущенных из-за сети отметок не выкидывает игрока */
export const ALIVE_SECONDS = 35;
/** Минимальная версия клиента: версии со старым протоколом не пускаем */
export const MIN_VERSION = "1.0.0";
const LOGIN_MINUTES = 10;

/**
 * Свежая версия Guard для автообновления: public/guard/F16Guard.exe и рядом version.txt (пишет scripts/guard-release).
 * Guard старше — в ответе на отметку адрес и SHA-256 файла: скачивает, сверяет сумму и ставит поверх сам.
 */
let latestCache: { at: number; mtime: number; v: { version: string; sha256: string; url: string } | null } | null = null;
export function latestClient() {
  try {
    const dir = path.join(process.cwd(), "public", "guard");
    const exe = path.join(dir, "F16Guard.exe");
    const mtime = statSync(exe).mtimeMs;
    if (latestCache && latestCache.mtime === mtime && Date.now() - latestCache.at < 600_000) return latestCache.v;
    const version = readFileSync(path.join(dir, "version.txt"), "utf8").trim();
    const v = /^\d+\.\d+\.\d+$/.test(version) ? { version, sha256: createHash("sha256").update(readFileSync(exe)).digest("hex"), url: "/guard/F16Guard.exe" } : null;
    latestCache = { at: Date.now(), mtime, v };
    return v;
  } catch {
    return null;
  }
}

export type GuardStatus = "ok" | "logged_out" | "no_steam" | "wrong_steam" | "banned" | "outdated";
type Device = { id: string; public_key: string; player_id: string | null; banned: boolean; ban_reason: string | null };
type Account = { id: string; steam_id: string; nickname: string; avatar_url: string | null; created_at: string };
type Live = { deviceId: string; at: number; status: GuardStatus; cs2: boolean; flags: string[]; ips: string[]; version: string };

type Hub = {
  nonces: Map<string, { nonce: string; exp: number }>;
  /** по Steam аккаунта, вошедшего в Guard */
  live: Map<string, Live>;
  devices: Map<string, { d: Device; at: number }>;
  accounts: Map<string, { a: Account | null; at: number }>;
  seen: Map<string, number>;
  /** последнее записанное в журнал по устройству: статус, Steam, адрес, находки — пишем только изменения */
  last: Map<string, { status: string; steam: string | null; ip: string | null; flags: string }>;
  /** находки, уже записанные в журнал, по устройству */
  noted: Map<string, Set<string>>;
};
const g = globalThis as { __f16Guard?: Hub };
const hub: Hub = (g.__f16Guard ??= { nonces: new Map(), live: new Map(), devices: new Map(), accounts: new Map(), seen: new Map(), last: new Map(), noted: new Map() });
// хаб мог остаться от прежней версии кода (горячая перезагрузка) — новые поля добавляем
hub.noted ??= new Map();
hub.last ??= new Map();

/** Запись в журнал античита (пульт → «Античит»). Ошибки записи не ломают отметку */
export async function guardEvent(e: { device: string | null; player: string | null; steam?: string | null; kind: string; detail?: Record<string, unknown>; ip?: string | null }) {
  try {
    await db().from("guard_events").insert({ device_id: e.device, player_id: e.player, steam_id: e.steam ?? null, kind: e.kind, detail: (e.detail ?? {}) as never, ip: e.ip ?? null });
  } catch {}
}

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
const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const forget = (id: string) => hub.devices.delete(id);
/** Бан или снятие бана из пульта — устройство перечитывается на следующей же отметке, а не через минуту */
export const forgetDevice = forget;

async function device(id: string): Promise<Device | null> {
  const c = hub.devices.get(id);
  if (c && Date.now() - c.at < 60_000) return c.d;
  const { data } = await db().from("guard_devices").select("id, public_key, player_id, banned, ban_reason").eq("id", id).maybeSingle();
  if (!data) return null;
  hub.devices.set(id, { d: data, at: Date.now() });
  return data;
}

async function account(playerId: string | null): Promise<Account | null> {
  if (!playerId) return null;
  const c = hub.accounts.get(playerId);
  if (c && Date.now() - c.at < 120_000) return c.a;
  const { data } = await db().from("players").select("id, steam_id, nickname, avatar_url, created_at").eq("id", playerId).maybeSingle();
  hub.accounts.set(playerId, { a: data ?? null, at: Date.now() });
  return data ?? null;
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
    forget(had.id);
    return { deviceId: had.id };
  }
  const { data, error } = await db().from("guard_devices").insert({ public_key: publicKey, fingerprint: fp, version: version.slice(0, 20), ...ban }).select("id").single();
  if (error || !data) return { error: "db" as const };
  await guardEvent({ device: data.id, player: null, kind: "register", detail: { version, hwBanned: !!bannedHw?.length } });
  return { deviceId: data.id };
}

/** Код входа для Guard: живёт LOGIN_MINUTES, одноразовый */
async function loginCode(id: string) {
  const code = Array.from({ length: 8 }, () => CODE_ABC[randomInt(CODE_ABC.length)]).join("");
  await db().from("guard_devices").update({ login_code: code, login_expires: new Date(Date.now() + LOGIN_MINUTES * 60_000).toISOString() }).eq("id", id);
  return code;
}

/** Страница входа: что за запрос (жив ли код) */
export async function loginRequest(code: string) {
  const c = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(c)) return null;
  const { data } = await db().from("guard_devices").select("id, login_expires, banned").eq("login_code", c).maybeSingle();
  if (!data || !data.login_expires || Date.parse(data.login_expires) < Date.now()) return null;
  return { deviceId: data.id, banned: data.banned };
}

/** Игрок на сайте подтвердил «Продолжить как …» — Guard на этом ПК входит в его аккаунт */
export async function confirmLogin(code: string, playerId: string): Promise<string | null> {
  const req = await loginRequest(code);
  if (!req) return "Ссылка устарела — нажмите «Войти» в F16 Guard ещё раз";
  await db().from("guard_devices").update({ player_id: playerId, login_code: null, login_expires: null, linked_at: new Date().toISOString() }).eq("id", req.deviceId);
  forget(req.deviceId);
  await guardEvent({ device: req.deviceId, player: playerId, kind: "login" });
  return null;
}

type BeatIn = { deviceId?: unknown; nonce?: unknown; payload?: unknown; sig?: unknown };
type Payload = { steam?: string; cs2?: boolean; v?: string; flags?: string[]; lan?: string[]; act?: "login" | "logout"; rv?: string };

/**
 * Отметка Guard. Без nonce — только выдать вызов (первая отметка после запуска).
 * Подпись: ECDSA P-256 SHA-256 в формате IEEE P1363 (r||s) над строкой `${nonce}.${payload}`.
 * act в отметке: login — выдать код входа, logout — выйти из аккаунта. ip — внешний адрес отметки (из прокси).
 */
export async function beat(input: BeatIn, rawIp: string | null) {
  // адрес из прокси бывает в виде IPv6 для IPv4 (::ffff:1.2.3.4) — приводим к обычному
  const ip = rawIp ? rawIp.replace(/^::ffff:/i, "") : null;
  const id = String(input.deviceId ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "device" as const };
  let d = await device(id);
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

  let login: string | null = null;
  if (p.act === "logout" && d.player_id) {
    await db().from("guard_devices").update({ player_id: null, linked_at: null }).eq("id", id);
    for (const [s, l] of hub.live) if (l.deviceId === id) hub.live.delete(s);
    await guardEvent({ device: id, player: d.player_id, steam: typeof p.steam === "string" ? p.steam : null, kind: "logout", ip });
    forget(id);
    d = { ...d, player_id: null };
  }
  if (p.act === "login") login = await loginCode(id);
  // пока не вошёл — перечитываем: игрок мог только что подтвердить вход на сайте
  if (!d.player_id) {
    forget(id);
    d = (await device(id)) ?? d;
  }

  const acc = await account(d.player_id);
  const steam = typeof p.steam === "string" && /^7656\d{13}$/.test(p.steam) ? p.steam : null;
  const version = String(p.v ?? "0").slice(0, 20);
  const status: GuardStatus = d.banned
    ? "banned"
    : !newer(version, MIN_VERSION)
      ? "outdated"
      : !acc
        ? "logged_out"
        : !steam
          ? "no_steam"
          : steam !== acc.steam_id
            ? "wrong_steam"
            : "ok";
  const flags = Array.isArray(p.flags) ? p.flags.map(String).slice(0, 20) : [];
  const lan = Array.isArray(p.lan) ? p.lan.map(String).filter((x) => IPV4.test(x)).slice(0, 8) : [];
  const ips = [...new Set([...(ip && IPV4.test(ip) ? [ip] : []), ...lan])];
  if (acc) hub.live.set(acc.steam_id, { deviceId: id, at: Date.now(), status, cs2: !!p.cs2, flags, ips, version });
  // Guard работает, но не вошёл: по Steam на этом ПК сайт подскажет «войдите в Guard», а не «запустите» (пускать — нет)
  else if (steam) hub.live.set(steam, { deviceId: id, at: Date.now(), status: status === "ok" ? "logged_out" : status, cs2: !!p.cs2, flags, ips, version });
  // журнал: смена состояния, Steam на ПК, внешнего адреса, новые находки проверок
  const was = hub.last.get(id);
  const now = { status, steam, ip: ip && IPV4.test(ip) ? ip : null, flags: [...flags].sort().join(",") };
  if (!was || was.status !== now.status || was.steam !== now.steam) await guardEvent({ device: id, player: d.player_id, steam, kind: "status", detail: { status, version, lan }, ip: now.ip });
  else if (was.ip !== now.ip && now.ip) await guardEvent({ device: id, player: d.player_id, steam, kind: "ip", ip: now.ip });
  // находка пишется один раз на устройство: после перезапуска Guard (пока он заново ищет) та же находка — не новая
  const noted = hub.noted.get(id) ?? new Set<string>();
  const fresh = flags.filter((f) => !noted.has(f));
  for (const f of fresh) noted.add(f);
  hub.noted.set(id, noted);
  if (fresh.length) await guardEvent({ device: id, player: d.player_id, steam, kind: "flag", detail: { flags: fresh }, ip: now.ip });
  hub.last.set(id, now);
  // в базу — не чаще раза в минуту на устройство
  if (Date.now() - (hub.seen.get(id) ?? 0) > 60_000) {
    hub.seen.set(id, Date.now());
    await db().from("guard_devices").update({ last_seen_at: new Date().toISOString(), last_steam_id: steam, version }).eq("id", id);
  }
  // списки поиска — только когда у Guard устаревшие (rv — их версия у него)
  const rules = await guardRules();
  return {
    nonce: newNonce(id),
    every: BEAT_SECONDS,
    rules: p.rv === rules.v ? null : rules,
    status,
    ban: d.banned ? d.ban_reason : null,
    login,
    account: acc ? { nickname: acc.nickname, avatar: acc.avatar_url, since: acc.created_at, steam: acc.steam_id } : null,
    update: (() => {
      const l = latestClient();
      return l && l.version !== version && newer(l.version, version) ? l : null;
    })(),
  };
}

export type GuardCheck = { ok: boolean; reason: GuardStatus | "offline"; ips: string[] };

/** Для сервера матча: у этих Steam (аккаунтов сайта) сейчас живой чистый Guard и с каких адресов. Адрес сверяет сам сервер */
export function guardState(steamIds: string[]): Record<string, GuardCheck> {
  const out: Record<string, GuardCheck> = {};
  for (const s of steamIds) {
    const l = hub.live.get(s);
    if (!l || Date.now() - l.at > ALIVE_SECONDS * 1000) out[s] = { ok: false, reason: "offline", ips: [] };
    else out[s] = { ok: l.status === "ok", reason: l.status, ips: l.ips };
  }
  return out;
}

/** Сколько Guard сейчас на связи (для страницы античита) */
export function guardOnline(): number {
  let n = 0;
  for (const l of hub.live.values()) if (Date.now() - l.at <= ALIVE_SECONDS * 1000) n++;
  return n;
}
