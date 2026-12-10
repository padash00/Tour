import "server-only";
import { createHash } from "node:crypto";
import { db } from "./supabase";

/**
 * Списки поиска F16 Guard: сайты продавцов читов и их загрузчиков (Guard сверяет с кэшем DNS на ПК — «заходил ли
 * компьютер недавно»), части имён файлов и папок, SHA-256 файлов (Загрузки, Рабочий стол, Документы, AppData).
 * Встроенный стартовый список ниже, пульт добавляет свои (guard_rules). Guard получает списки в ответе на отметку,
 * когда их версия у него устарела, — новая версия Guard для этого не нужна.
 */

export type RuleKind = "domain" | "file" | "hash";
export type GuardRules = { v: string; domains: string[]; files: string[]; hashes: string[] };

/** Платные читы для CS2 и места, где их берут. Совпадение — повод посмотреть, не приговор */
export const BUILTIN_DOMAINS = [
  "neverlose.cc",
  "gamesense.pub",
  "skeet.cc",
  "onetap.com",
  "fatality.win",
  "aimware.net",
  "nixware.cc",
  "interium.ooo",
  "memesense.gg",
  "ev0lve.xyz",
  "primordial.dev",
  "iniuria.us",
  "midnight.im",
  "yougame.biz",
  "unknowncheats.me",
  "mpgh.net",
  "cheatengine.org",
];

/** Части имён (без пробелов, в нижнем регистре): файл .exe .dll .sys .zip .rar .7z .lua или папка с таким именем */
export const BUILTIN_FILES = [
  "neverlose",
  "gamesense",
  "onetap",
  "aimware",
  "nixware",
  "memesense",
  "interium",
  "ev0lve",
  "iniuria",
  "extremeinjector",
  "xenos64",
  "cheatengine",
  "yougame",
  "unknowncheats",
];

/** Как правило хранится: домен без схемы и www, имя без пробелов, сумма — 64 hex */
export function normalizeRule(kind: RuleKind, raw: string): string | null {
  let v = raw.trim().toLowerCase();
  if (kind === "domain") {
    v = v.replace(/^[a-z]+:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "").replace(/\.$/, "");
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) && v.length <= 100 ? v : null;
  }
  if (kind === "file") {
    v = v.replace(/\s+/g, "");
    return v.length >= 4 && v.length <= 60 && !/[\\/:*?"<>|]/.test(v) ? v : null;
  }
  return /^[0-9a-f]{64}$/.test(v) ? v : null;
}

let cache: { at: number; rules: GuardRules } | null = null;

/** Встроенные + из пульта, с кэшем на минуту */
export async function guardRules(): Promise<GuardRules> {
  if (cache && Date.now() - cache.at < 60_000) return cache.rules;
  const extra: { kind: string; value: string }[] = [];
  try {
    const { data } = await db().from("guard_rules").select("kind, value").limit(5000);
    extra.push(...(data ?? []));
  } catch {}
  const pick = (k: RuleKind, base: string[]) => [...new Set([...base, ...extra.filter((r) => r.kind === k).map((r) => r.value)])].sort();
  const domains = pick("domain", BUILTIN_DOMAINS);
  const files = pick("file", BUILTIN_FILES);
  const hashes = pick("hash", []);
  const v = createHash("sha256").update(JSON.stringify([domains, files, hashes])).digest("hex").slice(0, 16);
  cache = { at: Date.now(), rules: { v, domains, files, hashes } };
  return cache.rules;
}

/** Пульт поменял списки — Guard получит их со следующей отметкой */
export function forgetRules() {
  cache = null;
}
