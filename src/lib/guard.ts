import "server-only";
import { createHash, createHmac, createPublicKey, randomBytes, randomInt, verify } from "node:crypto";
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
/**
 * Минимальная версия Guard. Равна выпущенной: старые версии и те, что выдают себя за старые (чтобы обойти вопрос
 * целостности и требования защиты), — «устарел»; настоящий Guard обновляется сам за секунды.
 */
export const MIN_VERSION = "1.3.1";
const LOGIN_MINUTES = 10;

/**
 * Свежая версия Guard для автообновления: public/guard/F16Guard.exe и рядом version.txt (пишет scripts/guard-release).
 * Guard старше — в ответе на отметку адрес и SHA-256 файла: скачивает, сверяет сумму и ставит поверх сам.
 */
let latestCache: { at: number; mtime: number; v: { version: string; sha256: string; url: string; sig: string | null } | null } | null = null;
export function latestClient() {
  try {
    const dir = path.join(process.cwd(), "public", "guard");
    const exe = path.join(dir, "F16Guard.exe");
    const mtime = statSync(exe).mtimeMs;
    if (latestCache && latestCache.mtime === mtime && Date.now() - latestCache.at < 600_000) return latestCache.v;
    const version = readFileSync(path.join(dir, "version.txt"), "utf8").trim();
    let sig: string | null = null;
    try {
      sig = readFileSync(path.join(dir, "version.sig"), "utf8").trim() || null;
    } catch {}
    // sig — подпись выпуска (scripts/guard-sign.mjs): Guard без неё обновление не ставит
    const v = /^\d+\.\d+\.\d+$/.test(version) ? { version, sha256: createHash("sha256").update(readFileSync(exe)).digest("hex"), url: "/guard/F16Guard.exe", sig } : null;
    latestCache = { at: Date.now(), mtime, v };
    return v;
  } catch {
    return null;
  }
}

export type GuardStatus = "ok" | "logged_out" | "no_steam" | "wrong_steam" | "banned" | "outdated" | "tampered" | "insecure";
type Device = { id: string; public_key: string; player_id: string | null; banned: boolean; ban_reason: string | null };
type Account = { id: string; steam_id: string; nickname: string; avatar_url: string | null; created_at: string; is_banned?: boolean | null };
type Live = { deviceId: string; at: number; status: GuardStatus; cs2: boolean; flags: string[]; ips: string[]; version: string; blind?: boolean; missing?: string[]; ports?: number[] };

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
  probes: Map<string, { expect: string; at: number; missed: number; ask: { o: number; l: number; s: string } }>;
  /** Guard не прошёл проверку целостности — до этого времени статус tampered */
  tampered: Map<string, number>;
  /** один неверный ответ на проверку целостности уже был — ждём повторного */
  strikes: Map<string, number>;
  /** находки, которые нашёл сам сайт (файлы игры, мышь), по устройству */
  siteFlags: Map<string, Set<string>>;
  /** снимок окна игры: одноразовый токен, кто попросил; и кто ждёт снимка по просьбе администратора */
  shots: Map<string, { token: string; at: number; by: string }>;
  shotWanted: Map<string, string>;
  /** какие суммы файлов игры устройство уже учло (build|name|sha) */
  filesSeen: Set<string>;
  /** id, которых нет в базе (мусорные отметки) — помним минуту */
  missing: Map<string, number>;
  /** сколько записей о находках устройство сделало сегодня */
  flagCount: Map<string, { day: number; n: number }>;
  /** использованные вызовы (повтор отметки) */
  usedNonces: Map<string, number>;
  /** Guard работает, но не вошёл в аккаунт: по Steam на его ПК — только подсказка «войдите в Guard», чужую запись не трогает */
  unlinked: Map<string, Live>;
  /** адреса аккаунта за последние 10 минут (смена адреса у провайдера, два канала в клубе) */
  ipHist: Map<string, Map<string, number>>;
  /** когда запущен этот процесс сайта: первые секунды после выкладки Guard ещё не успели отметиться */
  startedAt: number;
  /** у каких устройств уже просили суммы файлов игры; когда последний раз задавали вопрос целостности */
  filesAsked: Set<string>;
  probeAt: Map<string, number>;
};
const g = globalThis as { __f16Guard?: Hub };
const hub: Hub = (g.__f16Guard ??= { nonces: new Map(), live: new Map(), devices: new Map(), accounts: new Map(), seen: new Map(), last: new Map(), noted: new Map(), alerts: new Map(), lastAt: new Map(), probes: new Map(), tampered: new Map(), siteFlags: new Map(), shots: new Map(), shotWanted: new Map(), filesSeen: new Set(), filesAsked: new Set(), probeAt: new Map(), strikes: new Map(), usedNonces: new Map(), flagCount: new Map(), missing: new Map(), unlinked: new Map(), ipHist: new Map(), startedAt: Date.now() });
hub.filesAsked ??= new Set();
hub.usedNonces ??= new Map();
hub.flagCount ??= new Map();
hub.missing ??= new Map();
hub.unlinked ??= new Map();
hub.ipHist ??= new Map();
hub.startedAt ??= Date.now();
hub.probeAt ??= new Map();
hub.alerts ??= new Map();
hub.lastAt ??= new Map();
hub.probes ??= new Map();
hub.tampered ??= new Map();
hub.strikes ??= new Map();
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
export const GUARD_SETTINGS = { tg: "GUARD_TG", shots: "GUARD_SHOTS", require: "GUARD_REQUIRE", lobby: "GUARD_LOBBY", lobbyStrict: "GUARD_LOBBY_STRICT" } as const;
/** что можно требовать от ПК игрока для игры с античитом */
export const SECURITY_KEYS = ["sb", "tpm", "hvci", "dma"] as const;
export type SecurityKey = (typeof SECURITY_KEYS)[number];
let settingsCache: { at: number; v: { tg: boolean; shots: "off" | "request" | "random"; require: SecurityKey[]; lobby: boolean; lobbyStrict: boolean } } | null = null;
export async function guardSettings() {
  if (settingsCache && Date.now() - settingsCache.at < 30_000) return settingsCache.v;
  const { data } = await db().from("app_settings").select("key, value").in("key", Object.values(GUARD_SETTINGS));
  const m = new Map((data ?? []).map((r) => [r.key, String(r.value ?? "")]));
  const raw = m.get(GUARD_SETTINGS.shots);
  const shots: "off" | "request" | "random" = raw === "request" || raw === "random" ? raw : "off";
  const require = (m.get(GUARD_SETTINGS.require) ?? "").split(",").filter((k): k is SecurityKey => (SECURITY_KEYS as readonly string[]).includes(k));
  // античит во всех лобби — только из пульта (по умолчанию включён), хост лобби его не меняет
  const lobby = m.get(GUARD_SETTINGS.lobby) !== "off";
  const v = { tg: m.get(GUARD_SETTINGS.tg) !== "off", shots, require, lobby, lobbyStrict: lobby && m.get(GUARD_SETTINGS.lobbyStrict) === "on" };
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
/**
 * Вызов без состояния: HMAC(устройство.время) секретом сайта. Переживает перезапуск и смену контейнера при выкладке —
 * иначе после выкладки первая отметка каждого Guard отклонялась бы как «старый вызов». Повтор той же отметки
 * отсекается памятью использованных вызовов (пока живёт процесс), подделать вызов без секрета нельзя.
 */
const NONCE_TTL = (BEAT_SECONDS * 3 + 10) * 1000;
const nonceKey = () => process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "f16-guard";
const newNonce = (deviceId: string) => {
  const at = Date.now().toString(36);
  const salt = randomBytes(6).toString("base64url");
  return `${at}.${salt}.${createHmac("sha256", nonceKey()).update(`${deviceId}.${at}.${salt}`).digest("base64url").slice(0, 24)}`;
};
function nonceValid(deviceId: string, nonce: string): boolean {
  const [at, salt, mac] = nonce.split(".");
  if (!at || !salt || !mac) return false;
  const t = parseInt(at, 36);
  if (!Number.isFinite(t) || Date.now() - t > NONCE_TTL || t - Date.now() > 5000) return false;
  const want = createHmac("sha256", nonceKey()).update(`${deviceId}.${at}.${salt}`).digest("base64url").slice(0, 24);
  if (want !== mac || hub.usedNonces.has(nonce)) return false;
  hub.usedNonces.set(nonce, t);
  if (hub.usedNonces.size > 20000) for (const [k, v] of hub.usedNonces) if (Date.now() - v > NONCE_TTL) hub.usedNonces.delete(k);
  return true;
}
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const forget = (id: string) => hub.devices.delete(id);
/** Бан или снятие бана из пульта — устройство перечитывается на следующей же отметке, а не через минуту */
export const forgetDevice = forget;

async function device(id: string): Promise<Device | null> {
  const c = hub.devices.get(id);
  if (c && Date.now() - c.at < 60_000) return c.d;
  // неизвестный id не дёргает базу на каждую отметку
  const miss = hub.missing.get(id);
  if (miss && Date.now() - miss < 60_000) return null;
  const { data } = await db().from("guard_devices").select("id, public_key, player_id, banned, ban_reason").eq("id", id).maybeSingle();
  if (!data) {
    hub.missing.set(id, Date.now());
    if (hub.missing.size > 5000) hub.missing.clear();
    return null;
  }
  hub.devices.set(id, { d: data, at: Date.now() });
  return data;
}

async function account(playerId: string | null): Promise<Account | null> {
  if (!playerId) return null;
  const c = hub.accounts.get(playerId);
  if (c && Date.now() - c.at < 120_000) return c.a;
  const { data } = await db().from("players").select("id, steam_id, nickname, avatar_url, created_at, is_banned").eq("id", playerId).maybeSingle();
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
  gf?: { b?: string; f?: Record<string, string>; u?: string[] };
  /** защита Windows: Secure Boot, TPM 2.0, «Целостность памяти», тестовая подпись и отладка ядра */
  sec?: { sb?: boolean; tpm?: boolean; hvci?: boolean; ts?: boolean; dbg?: boolean; dma?: boolean };
  /** игра запущена от администратора: Guard не видит её изнутри */
  bl?: boolean;
  /** как Guard определил Steam на ПК или почему не смог (1.3.2+) */
  sh?: string;
  /** описания подозрительных файлов для ИИ-разбора (1.3.6+) */
  art?: { sha: string; kind: string; meta: unknown }[];
  /** ключ устройства: tpm — в TPM, soft — под DPAPI (со слов Guard, не аттестация) */
  kt?: string;
  /** замена ключа на ключ из TPM: новый открытый ключ и подпись им строки `rekey.${nonce}` */
  nk?: string;
  nks?: string;
  /** UDP-порты CS2 на ПК с этим Guard (1.3.7+): сверка с адресом игрока в журнале сервера (зал, локальная сеть) */
  cp?: number[];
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
    hub.strikes.delete(id);
    hub.tampered.delete(id);
    return { nonce: newNonce(id), every: BEAT_SECONDS };
  }
  if (!nonceValid(id, String(input.nonce))) return { nonce: newNonce(id), every: BEAT_SECONDS, error: "nonce" as const };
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

  // замена ключа устройства на ключ из TPM: отметка подписана старым ключом (проверено выше), новым — подписан вызов.
  // Устройство то же — вход в аккаунт не теряется
  let rekeyed = false;
  if (typeof p.nk === "string" && typeof p.nks === "string" && p.nk.length < 400 && p.nks.length < 200) {
    try {
      const nk = createPublicKey({ key: Buffer.from(p.nk, "base64"), format: "der", type: "spki" });
      const okCurve = nk.asymmetricKeyType === "ec" && nk.asymmetricKeyDetails?.namedCurve === "prime256v1";
      if (okCurve && verify("sha256", Buffer.from(`rekey.${input.nonce}`), { key: nk, dsaEncoding: "ieee-p1363" }, Buffer.from(p.nks, "base64"))) {
        const { error } = await db().from("guard_devices").update({ public_key: p.nk }).eq("id", id);
        if (!error) {
          rekeyed = true;
          forget(id);
          await guardEvent({ device: id, player: d.player_id, kind: "rekey", detail: { to: "tpm" }, ip });
        }
      }
    } catch {}
  }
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
  // ── проверка целостности Guard: ответ на прошлый вопрос. Вопрос повторяется в каждом ответе, пока Guard не ответит
  // (ответ мог потеряться в сети). Неверный ответ — Guard изменён: не пускаем 10 минут. Долгое молчание — только находка
  const now0 = Date.now();
  const probe = hub.probes.get(id);
  if (probe) {
    if (typeof p.pr === "string") {
      hub.probes.delete(id);
      // при выкладке секунд двадцать отвечают сразу две копии сайта: ответ может прийти на вопрос соседней — это не подмена
      if (p.pr === probe.expect || answersRecentProbe(id, p.pr, now0)) hub.strikes.delete(id);
      else if (!hub.strikes.has(id)) {
        // первый неверный ответ — переспрашиваем; изменённый Guard ошибётся и второй раз
        hub.strikes.set(id, now0);
        hub.probeAt.delete(id);
      } else {
        hub.strikes.delete(id);
        hub.tampered.set(id, now0 + TAMPER_MS);
        siteFlag(id, "tamper:Guard на ПК изменён");
      }
    } else if (++probe.missed >= 12) {
      // две минуты отметки идут, а ответа нет — переделанный Guard молчит
      hub.probes.delete(id);
      siteFlag(id, "tamper:Guard не отвечает на проверку");
    }
  }
  const tampered = (hub.tampered.get(id) ?? 0) > now0;
  // версия новее выпущенной бывает только у переделанного Guard (уходит от вопроса целостности) — как «устарел»
  const latestNow = latestClient();
  const fakeVersion = !!latestNow && latestNow.version !== version && newer(version, latestNow.version);
  // защита Windows: чего не хватает для строгого античита (что входит — пульт; по умолчанию «Целостность памяти»).
  // Обычные лобби это не проверяют — только строгие (guardState(..., { strict })). Тестовая подпись и отладка ядра — находка всегда
  const set = (await guardSettings()).require;
  const required: SecurityKey[] = set.length ? set : ["hvci"];
  const sec = p.sec ?? null;
  // не прислал состояние защиты (старый или переделанный Guard) — значит, ничего из требуемого не подтверждено
  const missing = required.filter((k) => !sec?.[k]);
  if (sec?.ts) siteFlag(id, "kernel:включена тестовая подпись драйверов — Windows грузит неподписанные драйверы");
  if (sec?.dbg) siteFlag(id, "kernel:включена отладка ядра");
  // ── мышь против прицела (только пока идёт игра и есть 2D-поток матча)
  // отрезок для сравнения — не длиннее 15 с: Guard считает мышь только с прошлой отметки, а после пропущенных отметок
  // окно на сайте длиннее — повороты за минуту против мыши за 10 секунд дали бы ложное «без мыши»
  const from = Math.max(hub.lastAt.get(id) ?? 0, now0 - 15_000);
  hub.lastAt.set(id, now0);
  const accSteam = (await account(d.player_id))?.steam_id;
  if (accSteam && typeof p.mc === "number" && typeof p.mi === "number") for (const f of aimCheck(accSteam, p.mc, p.mi, from, now0)) siteFlag(id, f);
  // ── описания подозрительных файлов: в журнал, разбор ИИ — после ответа Guard (after), отметку не задерживает
  if (Array.isArray(p.art) && p.art.length) {
    const { storeArtifact, aiQueue } = await import("./guard-ai");
    let fresh = false;
    for (const a of p.art.slice(0, 3)) if (a && typeof a === "object" && (await storeArtifact({ sha: String(a.sha ?? ""), kind: String(a.kind ?? ""), meta: a.meta }, id, d.player_id).catch(() => false))) fresh = true;
    if (fresh) {
      try {
        const { after } = await import("next/server");
        after(() => aiQueue());
      } catch {
        void aiQueue();
      }
    }
  }
  // ── файлы игры
  // суммы файлов игры — только от устройств, вошедших в аккаунт (иначе пустые устройства «накрутили» бы большинство)
  if (d.player_id && p.gf?.f && typeof p.gf.b === "string") for (const f of await gameFiles(id, p.gf.b.slice(0, 20), p.gf.f, Array.isArray(p.gf.u) ? p.gf.u.map(String) : [])) siteFlag(id, f);

  // аккаунт заблокирован (вердикт «Бан» в разборе): новый Guard с другим отпечатком железа бан не обходит
  const accBan = acc?.is_banned ? "аккаунт заблокирован" : null;
  const status: GuardStatus = d.banned || accBan
    ? "banned"
    : tampered
      ? "tampered"
      : !newer(version, MIN_VERSION) || fakeVersion
      ? "outdated"
      : !acc
        ? "logged_out"
        : !steam
          ? "no_steam"
          : steam !== acc.steam_id
            ? "wrong_steam"
            : "ok";
  // находки от Guard — только известных видов и короткие: переделанный клиент не зальёт журнал мусором
  const clientFlags = (Array.isArray(p.flags) ? p.flags : [])
    .map(String)
    .filter((f) => CLIENT_FLAGS.includes(f.split(":")[0]))
    .map((f) => f.slice(0, 160))
    .slice(0, 20);
  const flags = [...new Set([...(hub.siteFlags.get(id) ?? []), ...clientFlags])].slice(0, 30);
  const lan = Array.isArray(p.lan) ? p.lan.map(String).filter((x) => IPV4.test(x)).slice(0, 8) : [];
  const ips = [...new Set([...(ip && IPV4.test(ip) ? [ip] : []), ...lan])];
  if (acc) {
    // адреса аккаунта за 10 минут: у провайдера или в клубе с двумя каналами внешний адрес меняется
    const hist = hub.ipHist.get(acc.steam_id) ?? new Map<string, number>();
    for (const x of ips) hist.set(x, Date.now());
    for (const [x, t] of hist) if (Date.now() - t > 10 * 60_000) hist.delete(x);
    hub.ipHist.set(acc.steam_id, hist);
    const allIps = [...hist.keys()].slice(0, 12);
    // Guard на втором ПК того же аккаунта не перебивает свежую исправную запись первого
    const cur = hub.live.get(acc.steam_id);
    if (!(cur && cur.deviceId !== id && cur.status === "ok" && status !== "ok" && Date.now() - cur.at < ALIVE_SECONDS * 1000))
    {
      const ports = Array.isArray(p.cp) ? p.cp.map(Number).filter((x) => Number.isInteger(x) && x > 0 && x < 65536).slice(0, 8) : undefined;
      const rec = { deviceId: id, at: Date.now(), status, cs2: !!p.cs2, flags, ips: allIps, version, blind: !!p.bl, missing, ports };
      hub.live.set(acc.steam_id, rec);
      await persistLive(acc.steam_id, rec);
    }
  }
  // Guard работает, но не вошёл: только подсказка «войдите в Guard» по Steam на ПК — запись аккаунта (hub.live) не трогаем,
  // иначе любой мог бы прислать чужой Steam и выбить игрока из матча
  else if (steam) {
    hub.unlinked.set(steam, { deviceId: id, at: Date.now(), status: status === "ok" ? "logged_out" : status, cs2: !!p.cs2, flags, ips, version });
    if (hub.unlinked.size > 5000) for (const [k, v] of hub.unlinked) if (Date.now() - v.at > ALIVE_SECONDS * 1000) hub.unlinked.delete(k);
  }
  // журнал: смена состояния, Steam на ПК, внешнего адреса, новые находки проверок
  const was = hub.last.get(id);
  const now = { status, steam, ip: ip && IPV4.test(ip) ? ip : null, flags: [...flags].sort().join(",") };
  if (!was || was.status !== now.status || was.steam !== now.steam) await guardEvent({ device: id, player: d.player_id, steam, kind: "status", detail: { status, version, lan, ...(p.kt === "tpm" || p.kt === "soft" ? { key: p.kt } : {}), ...(typeof p.sh === "string" ? { steamHow: p.sh.slice(0, 200) } : {}) }, ip: now.ip });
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
  // не больше 30 записей о находках на устройство в сутки
  const day = Math.floor(Date.now() / 86_400_000);
  const cnt = hub.flagCount.get(id);
  const used = cnt?.day === day ? cnt.n : 0;
  if (fresh.length && used < 30) {
    hub.flagCount.set(id, { day, n: used + 1 });
    await guardEvent({ device: id, player: d.player_id, steam, kind: "flag", detail: { flags: fresh }, ip: now.ip });
    // удалённый доступ (в клубах на всех ПК) — без сообщения админам
    // в Telegram — только сильные находки (подмена Guard, память игры, мышь программой, прицел без мыши, файлы игры, устройства)
    const loud = fresh.filter((f) => ["tamper", "mem", "aim", "gamefile", "hw", "kernel", "driver", "vm"].includes(f.split(":")[0]));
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
  const pending = hub.probes.get(id);
  if (pending) probeOut = pending.ask;
  else if (latest && latest.version === version && newer(version, "1.2.0") && now0 - (hub.probeAt.get(id) ?? 0) > 60_000) {
    const q = makeProbe(id, now0);
    if (q) {
      hub.probes.set(id, { expect: q.expect, at: now0, missed: 0, ask: q.ask });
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
    rekeyed: rekeyed || undefined,
    rules: p.rv === rules.v ? null : rules,
    probe: probeOut,
    // что пульт требует включить: Guard покажет «нужно включить» и ссылку на инструкцию
    req: required,
    shot,
    gf: gfAsk || null,
    status,
    ban: d.banned ? d.ban_reason : accBan,
    login,
    account: acc ? { nickname: acc.nickname, avatar: acc.avatar_url, since: acc.created_at, steam: acc.steam_id } : null,
    update: (() => {
      const l = latestClient();
      return l && l.version !== version && newer(l.version, version) ? l : null;
    })(),
  };
}

export type GuardCheck = { ok: boolean; reason: GuardStatus | "offline" | "no_game"; ips: string[] };

/** Для сервера матча: у этих Steam (аккаунтов сайта) сейчас живой чистый Guard и с каких адресов. Адрес сверяет сам сервер */
/** Сайт только что запущен (выкладка): Guard игроков ещё не успели отметиться — не судим, пока не пройдёт минута */
/**
 * Сайт только что запущен (выкладка): Guard игроков ещё не отметились в этой копии. Пока состояние не поднято из базы
 * (guard_live) — «не знаю» (не больше минуты); поднято — сразу работаем по нему
 */
export function guardWarming(): boolean {
  if (live.restored) return false;
  void restoreLive();
  return Date.now() - hub.startedAt < 60_000;
}

const live: { restored: boolean; restoring: boolean; saved: Map<string, { key: string; at: number }> } = ((globalThis as { __f16GuardLive?: { restored: boolean; restoring: boolean; saved: Map<string, { key: string; at: number }> } }).__f16GuardLive ??= { restored: false, restoring: false, saved: new Map() });

/** Состояние Guard аккаунта — в базу: при смене и не чаще раза в 20 секунд (после перезапуска сайт поднимет его отсюда) */
async function persistLive(steam: string, l: Live) {
  const key = [l.status, l.cs2, [...l.ips].sort().join(","), (l.missing ?? []).join(","), l.blind ? 1 : 0, l.deviceId].join("|");
  const was = live.saved.get(steam);
  if (was && was.key === key && Date.now() - was.at < 20_000) return;
  live.saved.set(steam, { key, at: Date.now() });
  if (live.saved.size > 20_000) live.saved.clear();
  try {
    await db().from("guard_live").upsert({ steam_id: steam, device_id: l.deviceId, status: l.status, cs2: l.cs2, ips: l.ips, missing: l.missing ?? [], blind: !!l.blind, version: l.version, at: new Date(l.at).toISOString() });
  } catch {}
}

/** Поднять состояние из базы: только свежие записи (моложе ALIVE_SECONDS) и только если в памяти ещё нет своей */
export async function restoreLive() {
  if (live.restored || live.restoring) return;
  live.restoring = true;
  try {
    const since = new Date(Date.now() - ALIVE_SECONDS * 1000).toISOString();
    const { data, error } = await db().from("guard_live").select("steam_id, device_id, status, cs2, ips, missing, blind, version, at").gte("at", since).limit(5000);
    if (error) return; // таблицы нет (миграция не применена) — работаем как раньше: минута «не знаю»
    for (const r of data ?? []) {
      if (hub.live.has(r.steam_id) || !r.device_id) continue;
      hub.live.set(r.steam_id, { deviceId: r.device_id, at: Date.parse(r.at), status: r.status as GuardStatus, cs2: r.cs2, flags: [], ips: r.ips ?? [], version: r.version ?? "", blind: r.blind, missing: r.missing ?? [] });
    }
    live.restored = true;
  } catch {
  } finally {
    live.restoring = false;
  }
}

/** game — проверка сервера матча: игрок уже в игре, значит на ПК с этим Guard должна быть запущена CS2 (иначе чистый Guard
 * на соседнем ПК клуба с тем же внешним адресом прикрывал бы игру с читом на другом) */
export function guardState(steamIds: string[], opts: { strict?: boolean; game?: boolean } = {}): Record<string, GuardCheck> {
  const out: Record<string, GuardCheck> = {};
  void refreshAllow();
  for (const s of steamIds) {
    const fresh = (x: Live | undefined) => (x && Date.now() - x.at <= ALIVE_SECONDS * 1000 ? x : undefined);
    const l = fresh(hub.live.get(s)) ?? fresh(hub.unlinked.get(s));
    const allowed = (allow.map.get(s) ?? 0) > Date.now();
    if (!l) out[s] = allowed ? { ok: true, reason: "ok", ips: [] } : { ok: false, reason: "offline", ips: [] };
    // отметка из пульта: Guard работает, но в клубе не видит Steam (оболочка клуба) — пускаем; чужой Steam, бан, подмена — нет
    // админ отметил вручную: пускаем и без Steam, и с другим аккаунтом Steam (клубы); бан ПК и подменённый Guard — нет
    else if (allowed && (l.status === "no_steam" || l.status === "wrong_steam")) out[s] = { ok: true, reason: "ok", ips: l.ips };
    // строгий античит (лобби или турнир): ещё и защита Windows
    else if (opts.strict && l.status === "ok" && (l.missing?.length ?? 0) > 0) out[s] = { ok: false, reason: "insecure", ips: l.ips };
    else if (opts.game && l.status === "ok" && !l.cs2) out[s] = { ok: false, reason: "no_game", ips: l.ips };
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

/** виды находок, которые присылает сам Guard */
const CLIENT_FLAGS = ["dll", "overlay", "hidden", "tool", "title", "mem", "site", "file", "hash", "hw", "remote", "driver", "admin", "exec", "vm"];

/** Guard не прошёл проверку целостности — столько не пускаем (статус tampered) */
const TAMPER_MS = 10 * 60_000;

/** Находка, которую нашёл сам сайт (держится до перезапуска сайта; в журнал — один раз, как и находки Guard) */
/**
 * Привязка Guard к игре: строки журнала сервера «… connected, address "ip:port"». Адрес в локальной сети (зал) —
 * сервер видит настоящий порт CS2 игрока; если у живого Guard этого аккаунта CS2 работает на других портах или ПК
 * с другим адресом — игра идёт не с того ПК, где запущен Guard. Только находка на разбор, кика нет
 */
export function guardBindCheck(logText: string) {
  const re = /"[^"\n]*<\d+><\[U:1:(\d+)\]><[^>]*>" connected, address "(\d+\.\d+\.\d+\.\d+):(\d+)"/g;
  const out: { steam: string; ip: string; port: number; ok: boolean | null }[] = [];
  for (const m of logText.matchAll(re)) {
    const steam = (BigInt("76561197960265728") + BigInt(m[1])).toString();
    const ip = m[2], port = Number(m[3]);
    if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) continue; // из интернета порт меняет роутер — только IP (сверяет сервер)
    const l = hub.live.get(steam);
    if (!l || Date.now() - l.at > ALIVE_SECONDS * 1000 || l.status !== "ok" || !l.ports?.length) {
      out.push({ steam, ip, port, ok: null });
      continue;
    }
    const ok = l.ports.includes(port) && l.ips.includes(ip);
    out.push({ steam, ip, port, ok });
    if (!ok) siteFlag(l.deviceId, `bind:игра идёт с ${ip}:${port}, а Guard — на ПК ${l.ips.filter((x) => /^(10\.|192\.168\.|172\.)/.test(x)).join(", ") || "?"} (CS2 на портах ${l.ports.join(", ")})`);
  }
  return out;
}

function siteFlag(device: string, flag: string) {
  const set = hub.siteFlags.get(device) ?? new Set<string>();
  set.add(flag);
  hub.siteFlags.set(device, set);
}

let exeCache: { mtime: number; bytes: Buffer } | null = null;
function guardExe(): Buffer | null {
  try {
    const file = path.join(process.cwd(), "public", "guard", "F16Guard.exe");
    const mtime = statSync(file).mtimeMs;
    if (!exeCache || exeCache.mtime !== mtime) exeCache = { mtime, bytes: readFileSync(file) };
    return exeCache.bytes;
  } catch {
    return null;
  }
}
const PROBE_WINDOW_MS = 2 * 60_000;
/**
 * Вопрос целостности: кусок файла свежей версии Guard и соль; ответ — SHA-256(соль + кусок).
 * Кусок и соль выводятся из секрета сайта, устройства и времени: заранее их не узнать, а обе копии сайта во время выкладки
 * спрашивают одно и то же.
 */
export function makeProbe(device: string, now: number, bytes: Buffer | null = guardExe()): { ask: { o: number; l: number; s: string }; expect: string } | null {
  const l = 4096;
  if (!bytes || bytes.length <= l) return null;
  const seed = createHmac("sha256", nonceKey()).update(`probe.${device}.${Math.floor(now / PROBE_WINDOW_MS)}`).digest();
  const o = seed.readUInt32BE(0) % (bytes.length - l);
  const s = seed.subarray(4, 16).toString("base64url");
  const expect = createHash("sha256").update(s, "utf8").update(bytes.subarray(o, o + l)).digest("hex");
  return { ask: { o, l, s }, expect };
}
/** Верный ли это ответ на один из вопросов последних минут — его мог задать соседний экземпляр сайта */
export function answersRecentProbe(device: string, answer: string, now: number, bytes: Buffer | null = guardExe()): boolean {
  for (const k of [0, -1, -2, 1]) if (makeProbe(device, now + k * PROBE_WINDOW_MS, bytes)?.expect === answer) return true;
  return false;
}

/**
 * Суммы файлов игры с ПК: учитываем у себя (сколько устройств с такой суммой в этой сборке игры) и сравниваем —
 * сумма, которой нет больше ни у кого, когда у других (от 3 устройств) одна и та же, — подменённый файл игры.
 */
async function gameFiles(device: string, build: string, files: Record<string, string>, unsigned: string[] = []): Promise<string[]> {
  const out: string[] = [];
  // файл игры без подписи Valve (Guard 1.3.7+): все эти файлы Valve подписывает — изменённый файл подпись теряет
  for (const n of unsigned) if (GAME_FILES.includes(n)) out.push(`gamefile:${n} — без действительной подписи Valve`);
  if (!/^\d{1,12}$/.test(build)) return out;
  // только известные файлы игры (как в GameFiles.cs) — иначе таблицу можно засыпать произвольными именами
  const list = Object.entries(files).filter(([n, s]) => GAME_FILES.includes(n) && /^[0-9a-f]{64}$/.test(s));
  if (!list.length) return out;
  try {
    await db().from("guard_game_file_devices").upsert(list.map(([name, sha256]) => ({ build, name, sha256, device_id: device, seen_at: new Date().toISOString() })), { onConflict: "build,name,sha256,device_id" });
    // эталон этой сборки из нашей клиентской CS2 (агент, подпись Valve сверена): есть — сравниваем только с ним
    const ref = (await cs2References())[build];
    if (ref) {
      for (const [name, sha] of list) if (ref[name] && ref[name] !== sha) out.push(`gamefile:${name} — не как в эталоне сборки ${build}`);
      return out;
    }
    for (const [name, sha] of list) {
      const { data } = await db().from("guard_game_file_devices").select("sha256").eq("build", build).eq("name", name).limit(1000);
      const by = new Map<string, number>();
      for (const r of data ?? []) by.set(r.sha256, (by.get(r.sha256) ?? 0) + 1);
      const top = [...by].sort((x, y) => y[1] - x[1])[0];
      // у остальных (от 3 устройств) одна сумма, а у этого ПК — своя, которой больше ни у кого нет
      if (top && top[0] !== sha && top[1] >= 3 && (by.get(sha) ?? 0) <= 1) out.push(`gamefile:${name}`);
    }
  } catch {}
  return out;
}

/** Эталоны файлов CS2 по сборкам (app_settings GUARD_CS2_REF: { build: { file: sha } }), последние 8 сборок */
const refCache: { at: number; v: Record<string, Record<string, string>> } = ((globalThis as { __f16Cs2Ref?: { at: number; v: Record<string, Record<string, string>> } }).__f16Cs2Ref ??= { at: 0, v: {} });
export async function cs2References(force = false) {
  if (!force && Date.now() - refCache.at < 60_000) return refCache.v;
  try {
    const { data } = await db().from("app_settings").select("value").eq("key", "GUARD_CS2_REF").maybeSingle();
    refCache.v = data?.value ? (JSON.parse(String(data.value)) as Record<string, Record<string, string>>) : {};
    refCache.at = Date.now();
  } catch {}
  return refCache.v;
}
export async function saveCs2Reference(build: string, files: unknown): Promise<boolean> {
  if (!/^\d{1,12}$/.test(build) || !files || typeof files !== "object") return false;
  const f = Object.fromEntries(Object.entries(files as Record<string, unknown>).filter(([n, s]) => GAME_FILES.includes(n) && typeof s === "string" && /^[0-9a-f]{64}$/.test(s))) as Record<string, string>;
  if (Object.keys(f).length !== GAME_FILES.length) return false;
  const cur = await cs2References(true);
  const next = { ...cur, [build]: f };
  const keep = Object.keys(next).sort((a, b) => Number(b) - Number(a)).slice(0, 8);
  const value = JSON.stringify(Object.fromEntries(keep.map((k) => [k, next[k]])));
  const { error } = await db().from("app_settings").upsert({ key: "GUARD_CS2_REF", value, updated_at: new Date().toISOString() });
  if (error) return false;
  refCache.v = JSON.parse(value);
  refCache.at = Date.now();
  return true;
}

/** файлы игры, которые сверяем (имена — как в server/guard/GameFiles.cs) */
const GAME_FILES = ["cs2.exe", "engine2.dll", "tier0.dll", "inputsystem.dll", "rendersystemdx11.dll", "materialsystem2.dll", "scenesystem.dll", "schemasystem.dll", "client.dll"];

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

/**
 * Снимок в подозрительный момент матча (убийство сквозь стену или дым, рывок прицела в голову) — если снимки включены
 * «случайно в матче». Guard снимет со следующей отметкой (до 10 с). Не чаще раза в 2 минуты на игрока.
 */
export async function momentShot(steam: string, why: string) {
  try {
    if ((await guardSettings()).shots !== "random") return;
    const l = hub.live.get(steam);
    if (!l || Date.now() - l.at > ALIVE_SECONDS * 1000 || l.status !== "ok") return;
    const key = `moment:${steam}`;
    if (Date.now() - (hub.alerts.get(key) ?? 0) < 120_000) return;
    hub.alerts.set(key, Date.now());
    if (!hub.shotWanted.has(l.deviceId)) hub.shotWanted.set(l.deviceId, `подозрительный момент: ${why}`);
  } catch {}
}

/** Пульт: попросить снимок окна игры с этого устройства (Guard пришлёт со следующей отметкой, если игра на переднем плане) */
export function requestShot(device: string, by: string) {
  hub.shotWanted.set(device, by);
}

/** Снимок от Guard: токен одноразовый и свежий, подпись ключом устройства над `${token}.${sha256}` (или `${token}.none`) */
export async function acceptShot(input: { device: string; token: string; sig: string; none: boolean; png: Uint8Array }): Promise<string | null> {
  const want = hub.shots.get(input.device);
  if (!want || want.token !== input.token || Date.now() - want.at > 120_000) return "token";
  const d = await device(input.device);
  if (!d) return "device";
  const sum = input.none ? "none" : createHash("sha256").update(input.png).digest("hex");
  let good = false;
  try {
    const key = createPublicKey({ key: Buffer.from(d.public_key, "base64"), format: "der", type: "spki" });
    good = verify("sha256", Buffer.from(`${input.token}.${sum}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(input.sig, "base64"));
  } catch {}
  if (!good) return "sig";
  // токен тратится только на подписанный ответ — чужой мусор его не сжигает
  hub.shots.delete(input.device);
  if (input.none) {
    await guardEvent({ device: input.device, player: d.player_id, kind: "shot", detail: { none: true, by: want.by } });
    return null;
  }
  // JPEG (Guard 1.3.1+) или PNG (старые)
  const jpeg = input.png[0] === 0xff && input.png[1] === 0xd8;
  const png = input.png[0] === 0x89 && input.png[1] === 0x50;
  if (input.png.length < 100 || input.png.length > 8_000_000 || (!jpeg && !png)) return "png";
  const file = `guard-shots/${input.device}/${Date.now()}.${jpeg ? "jpg" : "png"}`;
  const { error } = await db().storage.from(ANALYSIS_BUCKET).upload(file, input.png, { contentType: jpeg ? "image/jpeg" : "image/png", upsert: false });
  if (error) return "store";
  await guardEvent({ device: input.device, player: d.player_id, kind: "shot", detail: { path: file, by: want.by, size: input.png.length } });
  return null;
}

/** Кто сейчас с Guard на связи: Steam, состояние, версия, находки, запущена ли CS2 (для пульта) */
export function guardLive(): { steam: string; status: GuardStatus; version: string; flags: string[]; cs2: boolean; at: number; blind: boolean }[] {
  const out: { steam: string; status: GuardStatus; version: string; flags: string[]; cs2: boolean; at: number; blind: boolean }[] = [];
  for (const [steam, l] of hub.live) if (Date.now() - l.at <= ALIVE_SECONDS * 1000) out.push({ steam, status: l.status, version: l.version, flags: l.flags, cs2: l.cs2, at: l.at, blind: !!l.blind });
  return out;
}
