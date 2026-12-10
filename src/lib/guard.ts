import "server-only";
import { createHash, createPublicKey, randomBytes, randomInt, verify } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ANALYSIS_BUCKET } from "./analysis";
import { aimCheck, inLiveMatch } from "./guard-aim";
import { guardRules } from "./guard-rules";
import { notifyTelegram } from "./telegram";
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

export type GuardStatus = "ok" | "logged_out" | "no_steam" | "wrong_steam" | "banned" | "outdated" | "tampered" | "insecure";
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
  /** когда админам последний раз писали в Telegram — по игроку и виду */
  alerts: Map<string, number>;
  /** время прошлой подписанной отметки устройства — отрезок для сравнения мыши с прицелом */
  lastAt: Map<string, number>;
  /** проверка целостности: что Guard должен ответить, когда спросили, сколько раз не ответил */
  probes: Map<string, { expect: string; at: number; missed: number }>;
  /** Guard не прошёл проверку целостности — до этого времени статус tampered */
  tampered: Map<string, number>;
  /** находки, которые нашёл сам сайт (файлы игры, мышь), по устройству */
  siteFlags: Map<string, Set<string>>;
  /** снимок окна игры: одноразовый токен, кто попросил; и кто ждёт снимка по просьбе администратора */
  shots: Map<string, { token: string; at: number; by: string }>;
  shotWanted: Map<string, string>;
  /** какие суммы файлов игры устройство уже учло (build|name|sha) */
  filesSeen: Set<string>;
  /** у каких устройств уже просили суммы файлов игры; когда последний раз задавали вопрос целостности */
  filesAsked: Set<string>;
  probeAt: Map<string, number>;
};
const g = globalThis as { __f16Guard?: Hub };
const hub: Hub = (g.__f16Guard ??= { nonces: new Map(), live: new Map(), devices: new Map(), accounts: new Map(), seen: new Map(), last: new Map(), noted: new Map(), alerts: new Map(), lastAt: new Map(), probes: new Map(), tampered: new Map(), siteFlags: new Map(), shots: new Map(), shotWanted: new Map(), filesSeen: new Set(), filesAsked: new Set(), probeAt: new Map() });
hub.filesAsked ??= new Set();
hub.probeAt ??= new Map();
hub.alerts ??= new Map();
hub.lastAt ??= new Map();
hub.probes ??= new Map();
hub.tampered ??= new Map();
hub.siteFlags ??= new Map();
hub.shots ??= new Map();
hub.shotWanted ??= new Map();
hub.filesSeen ??= new Set();
// хаб мог остаться от прежней версии кода (горячая перезагрузка) — новые поля добавляем
hub.noted ??= new Map();
hub.last ??= new Map();

/** Запись в журнал античита (пульт → «Античит»). Ошибки записи не ломают отметку */
export async function guardEvent(e: { device: string | null; player: string | null; steam?: string | null; kind: string; detail?: Record<string, unknown>; ip?: string | null }) {
  try {
    await db().from("guard_events").insert({ device_id: e.device, player_id: e.player, steam_id: e.steam ?? null, kind: e.kind, detail: (e.detail ?? {}) as never, ip: e.ip ?? null });
  } catch {}
}

/** Настройки античита в app_settings (пульт → «Античит» → «Настройки») */
export const GUARD_SETTINGS = { tg: "GUARD_TG", shots: "GUARD_SHOTS", require: "GUARD_REQUIRE" } as const;
/** что можно требовать от ПК игрока для игры с античитом */
export const SECURITY_KEYS = ["sb", "tpm", "hvci"] as const;
export type SecurityKey = (typeof SECURITY_KEYS)[number];
let settingsCache: { at: number; v: { tg: boolean; shots: "off" | "request" | "random"; require: SecurityKey[] } } | null = null;
export async function guardSettings() {
  if (settingsCache && Date.now() - settingsCache.at < 30_000) return settingsCache.v;
  const { data } = await db().from("app_settings").select("key, value").in("key", Object.values(GUARD_SETTINGS));
  const m = new Map((data ?? []).map((r) => [r.key, String(r.value ?? "")]));
  const raw = m.get(GUARD_SETTINGS.shots);
  const shots: "off" | "request" | "random" = raw === "request" || raw === "random" ? raw : "off";
  const require = (m.get(GUARD_SETTINGS.require) ?? "").split(",").filter((k): k is SecurityKey => (SECURITY_KEYS as readonly string[]).includes(k));
  const v = { tg: m.get(GUARD_SETTINGS.tg) !== "off", shots, require };
  settingsCache = { at: Date.now(), v };
  return v;
}
export const forgetGuardSettings = () => (settingsCache = null);

/** Админам в Telegram: находка Guard или кик. Не чаще раза в 30 минут на игрока и вид; выключается в настройках */
export async function guardAlert(player: string | null, steam: string | null, kind: string, text: string) {
  try {
    if (!(await guardSettings()).tg) return;
    const key = `${player ?? steam}:${kind}`;
    if (Date.now() - (hub.alerts.get(key) ?? 0) < 30 * 60_000) return;
    hub.alerts.set(key, Date.now());
    const [{ data: admins }, { data: p }] = await Promise.all([
      db().from("players").select("id").eq("is_admin", true),
      player ? db().from("players").select("nickname").eq("id", player).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const who = p?.nickname ?? steam ?? "игрок";
    await notifyTelegram((admins ?? []).map((a) => a.id), `F16 Guard: ${who}`, text, player ? `/admin/guard/${player}` : "/admin/guard");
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
type Payload = {
  steam?: string; cs2?: boolean; v?: string; flags?: string[]; lan?: string[]; act?: "login" | "logout"; rv?: string;
  /** мышь от устройств и вставленная программами с прошлой отметки (Raw Input, пока запущена CS2) */
  mc?: number; mi?: number;
  /** ответ на проверку целостности Guard */
  pr?: string | null;
  /** суммы файлов игры: сборка Steam и файл → SHA-256 */
  gf?: { b?: string; f?: Record<string, string> };
  /** защита Windows: Secure Boot, TPM 2.0, «Целостность памяти», тестовая подпись и отладка ядра */
  sec?: { sb?: boolean; tpm?: boolean; hvci?: boolean; ts?: boolean; dbg?: boolean };
};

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
  if (!input.nonce) {
    // Guard запустился заново (перезапуск, автообновление): вопрос целостности прошлому процессу больше не действует
    hub.probes.delete(id);
    hub.tampered.delete(id);
    return { nonce: newNonce(id), every: BEAT_SECONDS };
  }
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
  // ── проверка целостности Guard: ответ на прошлый вопрос
  const now0 = Date.now();
  const probe = hub.probes.get(id);
  if (probe) {
    if (typeof p.pr === "string") {
      hub.probes.delete(id);
      if (p.pr !== probe.expect) {
        hub.tampered.set(id, now0 + TAMPER_MS);
        siteFlag(id, "tamper:Guard на ПК изменён");
      }
    } else if (++probe.missed >= 6) {
      // ответа нет минуту, хотя отметки идут — переделанный Guard молчит
      hub.probes.delete(id);
      hub.tampered.set(id, now0 + TAMPER_MS);
      siteFlag(id, "tamper:Guard не отвечает на проверку");
    }
  }
  const tampered = (hub.tampered.get(id) ?? 0) > now0;
  // защита Windows: чего не хватает из того, что требует пульт; тестовая подпись и отладка ядра — находка всегда
  const required = (await guardSettings()).require;
  const sec = p.sec ?? null;
  const missing = sec ? required.filter((k) => !sec[k]) : [];
  if (sec?.ts) siteFlag(id, "kernel:включена тестовая подпись драйверов — Windows грузит неподписанные драйверы");
  if (sec?.dbg) siteFlag(id, "kernel:включена отладка ядра");
  // ── мышь против прицела (только пока идёт игра и есть 2D-поток матча)
  const from = hub.lastAt.get(id) ?? now0 - BEAT_SECONDS * 1000;
  hub.lastAt.set(id, now0);
  const accSteam = (await account(d.player_id))?.steam_id;
  if (accSteam && typeof p.mc === "number" && typeof p.mi === "number") for (const f of aimCheck(accSteam, p.mc, p.mi, from, now0)) siteFlag(id, f);
  // ── файлы игры
  if (p.gf?.f && typeof p.gf.b === "string") for (const f of await gameFiles(id, p.gf.b.slice(0, 20), p.gf.f)) siteFlag(id, f);

  const status: GuardStatus = d.banned
    ? "banned"
    : tampered
      ? "tampered"
      : !newer(version, MIN_VERSION)
      ? "outdated"
      : missing.length && newer(version, "1.3.0")
        ? "insecure"
      : !acc
        ? "logged_out"
        : !steam
          ? "no_steam"
          : steam !== acc.steam_id
            ? "wrong_steam"
            : "ok";
  const flags = [...new Set([...(hub.siteFlags.get(id) ?? []), ...(Array.isArray(p.flags) ? p.flags.map(String).slice(0, 20) : [])])].slice(0, 30);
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
  // после перезапуска сайта память пуста — берём уже записанные находки устройства из журнала, чтобы не повторять
  if (!hub.noted.has(id)) {
    const { data: old } = await db().from("guard_events").select("detail").eq("device_id", id).eq("kind", "flag").gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString()).limit(200);
    hub.noted.set(id, new Set((old ?? []).flatMap((e) => ((e.detail as { flags?: string[] }).flags ?? []).map(String))));
  }
  const noted = hub.noted.get(id) ?? new Set<string>();
  const fresh = flags.filter((f) => !noted.has(f));
  for (const f of fresh) noted.add(f);
  hub.noted.set(id, noted);
  if (fresh.length) {
    await guardEvent({ device: id, player: d.player_id, steam, kind: "flag", detail: { flags: fresh }, ip: now.ip });
    // удалённый доступ (в клубах на всех ПК) — без сообщения админам
    // в Telegram — только сильные находки (подмена Guard, память игры, мышь программой, прицел без мыши, файлы игры, устройства)
    const loud = fresh.filter((f) => ["tamper", "mem", "inject", "aim", "gamefile", "hw"].includes(f.split(":")[0]));
    if (loud.length) void guardAlert(d.player_id, steam, "flag", `Находка проверки: ${loud.join("; ")}`);
  }
  hub.last.set(id, now);
  // в базу — не чаще раза в минуту на устройство
  if (Date.now() - (hub.seen.get(id) ?? 0) > 60_000) {
    hub.seen.set(id, Date.now());
    await db().from("guard_devices").update({ last_seen_at: new Date().toISOString(), last_steam_id: steam, version }).eq("id", id);
  }
  // списки поиска — только когда у Guard устаревшие (rv — их версия у него)
  const rules = await guardRules();
  // новый вопрос целостности — раз в минуту, если это свежая версия (её файл есть у сайта)
  const latest = latestClient();
  let probeOut: { o: number; l: number; s: string } | null = null;
  if (latest && latest.version === version && newer(version, "1.2.0") && !hub.probes.has(id) && now0 - (hub.probeAt.get(id) ?? 0) > 60_000) {
    const q = makeProbe();
    if (q) {
      hub.probes.set(id, { expect: q.expect, at: now0, missed: 0 });
      hub.probeAt.set(id, now0);
      probeOut = q.ask;
    }
  }
  // снимок окна игры: по просьбе администратора или случайно во время игры (если включено)
  const shot = await shotFor(id, !!p.cs2, accSteam ?? null);
  // суммы файлов игры: устройство их ещё не присылало
  const gfAsk = !!p.cs2 && newer(version, "1.2.0") && !hub.filesAsked.has(id) && !p.gf;
  if (gfAsk) hub.filesAsked.add(id);
  return {
    nonce: newNonce(id),
    every: BEAT_SECONDS,
    rules: p.rv === rules.v ? null : rules,
    probe: probeOut,
    // что пульт требует включить: Guard покажет «нужно включить» и ссылку на инструкцию
    req: required,
    shot,
    gf: gfAsk || null,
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
  void refreshAllow();
  for (const s of steamIds) {
    const l = hub.live.get(s);
    const allowed = (allow.map.get(s) ?? 0) > Date.now();
    if (!l || Date.now() - l.at > ALIVE_SECONDS * 1000) out[s] = allowed ? { ok: true, reason: "ok", ips: [] } : { ok: false, reason: "offline", ips: [] };
    // отметка из пульта: Guard работает, но в клубе не видит Steam (оболочка клуба) — пускаем; чужой Steam, бан, подмена — нет
    // админ отметил вручную: пускаем и без Steam, и с другим аккаунтом Steam (клубы); бан ПК и подменённый Guard — нет
    else if (allowed && (l.status === "no_steam" || l.status === "wrong_steam")) out[s] = { ok: true, reason: "ok", ips: l.ips };
    else out[s] = { ok: l.status === "ok", reason: l.status, ips: l.ips };
  }
  return out;
}

/**
 * «Пускать как с Guard» — отметка администратора на игрока до времени (app_settings GUARD_ALLOW: { steam: до когда }).
 * Для клубов, где Guard не видит Steam. Чужой аккаунт Steam, бан ПК и подменённый Guard отметка не перекрывает.
 */
const allow: { map: Map<string, number>; at: number; loading: boolean } = ((globalThis as { __f16GuardAllow?: { map: Map<string, number>; at: number; loading: boolean } }).__f16GuardAllow ??= { map: new Map(), at: 0, loading: false });
export async function refreshAllow(force = false) {
  if (allow.loading || (!force && Date.now() - allow.at < 15_000)) return;
  allow.loading = true;
  try {
    const { data } = await db().from("app_settings").select("value").eq("key", "GUARD_ALLOW").maybeSingle();
    const parsed = data?.value ? (JSON.parse(String(data.value)) as Record<string, string>) : {};
    allow.map = new Map(Object.entries(parsed).map(([s, until]) => [s, Date.parse(until)]));
    allow.at = Date.now();
  } catch {
  } finally {
    allow.loading = false;
  }
}
export async function setAllow(steam: string, until: Date | null) {
  await refreshAllow(true);
  const next = Object.fromEntries([...allow.map].filter(([s, u]) => s !== steam && u > Date.now()).map(([s, u]) => [s, new Date(u).toISOString()]));
  if (until) next[steam] = until.toISOString();
  await db().from("app_settings").upsert({ key: "GUARD_ALLOW", value: JSON.stringify(next), updated_at: new Date().toISOString() });
  await refreshAllow(true);
}
export function allowedUntil(steam: string): number | null {
  const u = allow.map.get(steam) ?? 0;
  return u > Date.now() ? u : null;
}

/** Сколько Guard сейчас на связи (для страницы античита) */
export function guardOnline(): number {
  let n = 0;
  for (const l of hub.live.values()) if (Date.now() - l.at <= ALIVE_SECONDS * 1000) n++;
  return n;
}

// ───────────────────────── проверки, которые делает сайт

/** Guard не прошёл проверку целостности — столько не пускаем (статус tampered) */
const TAMPER_MS = 10 * 60_000;

/** Находка, которую нашёл сам сайт (держится до перезапуска сайта; в журнал — один раз, как и находки Guard) */
function siteFlag(device: string, flag: string) {
  const set = hub.siteFlags.get(device) ?? new Set<string>();
  set.add(flag);
  hub.siteFlags.set(device, set);
}

let exeCache: { mtime: number; bytes: Buffer } | null = null;
/** Вопрос целостности: случайный кусок файла свежей версии Guard и соль; ответ — SHA-256(соль + кусок) */
function makeProbe(): { ask: { o: number; l: number; s: string }; expect: string } | null {
  try {
    const file = path.join(process.cwd(), "public", "guard", "F16Guard.exe");
    const mtime = statSync(file).mtimeMs;
    if (!exeCache || exeCache.mtime !== mtime) exeCache = { mtime, bytes: readFileSync(file) };
    const l = 4096;
    if (exeCache.bytes.length <= l) return null;
    const o = randomInt(0, exeCache.bytes.length - l);
    const s = randomBytes(12).toString("base64url");
    const expect = createHash("sha256").update(s, "utf8").update(exeCache.bytes.subarray(o, o + l)).digest("hex");
    return { ask: { o, l, s }, expect };
  } catch {
    return null;
  }
}

/**
 * Суммы файлов игры с ПК: учитываем у себя (сколько устройств с такой суммой в этой сборке игры) и сравниваем —
 * сумма, которой нет больше ни у кого, когда у других (от 3 устройств) одна и та же, — подменённый файл игры.
 */
async function gameFiles(device: string, build: string, files: Record<string, string>): Promise<string[]> {
  const out: string[] = [];
  if (!/^\d{1,12}$/.test(build)) return out;
  const list = Object.entries(files).filter(([n, s]) => /^[a-z0-9_.]{1,40}$/.test(n) && /^[0-9a-f]{64}$/.test(s)).slice(0, 16);
  for (const [name, sha] of list) {
    const key = `${device}|${build}|${name}|${sha}`;
    if (!hub.filesSeen.has(key)) {
      hub.filesSeen.add(key);
      try {
        const { data: row } = await db().from("guard_game_files").select("devices").eq("build", build).eq("name", name).eq("sha256", sha).maybeSingle();
        if (row) await db().from("guard_game_files").update({ devices: row.devices + 1 }).eq("build", build).eq("name", name).eq("sha256", sha);
        else await db().from("guard_game_files").insert({ build, name, sha256: sha, devices: 1 });
      } catch {}
    }
  }
  try {
    const { data } = await db().from("guard_game_files").select("name, sha256, devices").eq("build", build).in("name", list.map(([n]) => n));
    for (const [name, sha] of list) {
      const rows = (data ?? []).filter((r) => r.name === name);
      const top = rows.reduce<(typeof rows)[number] | null>((a, r) => (!a || r.devices > a.devices ? r : a), null);
      const mine = rows.find((r) => r.sha256 === sha);
      if (top && top.sha256 !== sha && top.devices >= 3 && (mine?.devices ?? 1) <= 1) out.push(`gamefile:${name}`);
    }
  } catch {}
  return out;
}

/**
 * Снимок окна игры: токен для Guard, если администратор попросил или выпала случайная проверка.
 * Случайная — только во время живого матча на нашем сервере (игрок есть в 2D-потоке): в среднем раз в 10 минут игры,
 * 3–4 снимка за карту.
 */
async function shotFor(device: string, cs2: boolean, steam: string | null): Promise<string | null> {
  const mode = (await guardSettings()).shots;
  if (mode === "off" || !cs2) return null;
  const live = !!steam && inLiveMatch(steam);
  const by = hub.shotWanted.get(device) ?? (mode === "random" && live && Math.random() < 1 / 60 ? "случайная проверка в матче" : null);
  if (!by) return null;
  hub.shotWanted.delete(device);
  const token = randomBytes(18).toString("base64url");
  hub.shots.set(device, { token, at: Date.now(), by });
  return token;
}

/** Пульт: попросить снимок окна игры с этого устройства (Guard пришлёт со следующей отметкой, если игра на переднем плане) */
export function requestShot(device: string, by: string) {
  hub.shotWanted.set(device, by);
}

/** Снимок от Guard: токен одноразовый и свежий, подпись ключом устройства над `${token}.${sha256}` (или `${token}.none`) */
export async function acceptShot(input: { device: string; token: string; sig: string; none: boolean; png: Uint8Array }): Promise<string | null> {
  const want = hub.shots.get(input.device);
  if (!want || want.token !== input.token || Date.now() - want.at > 120_000) return "token";
  hub.shots.delete(input.device);
  const d = await device(input.device);
  if (!d) return "device";
  const sum = input.none ? "none" : createHash("sha256").update(input.png).digest("hex");
  let good = false;
  try {
    const key = createPublicKey({ key: Buffer.from(d.public_key, "base64"), format: "der", type: "spki" });
    good = verify("sha256", Buffer.from(`${input.token}.${sum}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(input.sig, "base64"));
  } catch {}
  if (!good) return "sig";
  if (input.none) {
    await guardEvent({ device: input.device, player: d.player_id, kind: "shot", detail: { none: true, by: want.by } });
    return null;
  }
  if (input.png.length < 100 || input.png.length > 8_000_000 || input.png[0] !== 0x89 || input.png[1] !== 0x50) return "png";
  const file = `guard-shots/${input.device}/${Date.now()}.png`;
  const { error } = await db().storage.from(ANALYSIS_BUCKET).upload(file, input.png, { contentType: "image/png", upsert: false });
  if (error) return "store";
  await guardEvent({ device: input.device, player: d.player_id, kind: "shot", detail: { path: file, by: want.by, size: input.png.length } });
  return null;
}

/** Кто сейчас с Guard на связи: Steam, состояние, версия, находки, запущена ли CS2 (для пульта) */
export function guardLive(): { steam: string; status: GuardStatus; version: string; flags: string[]; cs2: boolean; at: number }[] {
  const out: { steam: string; status: GuardStatus; version: string; flags: string[]; cs2: boolean; at: number }[] = [];
  for (const [steam, l] of hub.live) if (Date.now() - l.at <= ALIVE_SECONDS * 1000) out.push({ steam, status: l.status, version: l.version, flags: l.flags, cs2: l.cs2, at: l.at });
  return out;
}
