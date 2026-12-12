import "server-only";
import { db } from "./supabase";

/**
 * F16 Guard AI Engine — разбор подозрительных файлов через OpenAI Responses API (решение владельца 12.12.2026).
 *
 * Правила (из ТЗ владельца):
 * - ключ OPENAI_API_KEY только в переменных окружения сайта;
 * - в OpenAI уходит только техническое описание файла (заголовок PE, секции, импорт, подпись, версия) — без игрока,
 *   Steam, адресов, снимков и содержимого файлов; путь обезличен ещё в Guard и проверяется здесь снова;
 * - результат кэшируется по SHA-256 + версии разборщика: один и тот же файл повторно не отправляется;
 * - разбор идёт отдельно от отметок Guard (after() / кнопка в пульте); OpenAI недоступен — античит работает как прежде;
 * - жёсткие лимиты: $20 в месяц и $30 всего (владелец поднял с $5 12.12.2026) (меняются только правкой кода), сверх — запрос не отправляется;
 * - заключение ИИ — подсказка админу, автоматических банов по нему нет.
 *
 * Хранение — в журнале античита guard_events: kind "artifact" (описание файла, с устройством и игроком — только для
 * пульта) и kind "ai" (заключение, токены, цена; без игрока).
 */

export const AI_VERSION = "1";
export const AI_MODEL = process.env.GUARD_AI_MODEL || "gpt-5.4-mini";
/** цены gpt-5.4-mini за 1 млн токенов, $ (developers.openai.com, 12.12.2026) */
const PRICE = { input: 0.75, cached: 0.075, output: 4.5 };
export const AI_LIMIT_MONTH = 20;
export const AI_LIMIT_TOTAL = 30;
/** наибольшая цена одного запроса — с ней сверяемся до отправки, чтобы не перейти лимит */
const MAX_OUTPUT = 2500;
const WORST_CALL = (12_000 * PRICE.input + MAX_OUTPUT * PRICE.output) / 1e6;
export const AI_SETTING = "GUARD_AI_AUTO";

export type AiAnomaly = { title: string; detail: string; severity: "low" | "medium" | "high" };
export type AiResult = {
  verdict: "likely_cheat" | "suspicious" | "likely_benign" | "unknown";
  confidence: number;
  category: string;
  summary: string;
  anomalies: AiAnomaly[];
  recommendations: string[];
};
export type AiRecord = {
  sha: string;
  v: string;
  model: string;
  status: "ok" | "error" | "limit";
  result?: AiResult;
  error?: string;
  usage?: { input: number; cached: number; output: number; reasoning: number };
  cost_usd: number;
  by: string;
};

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "confidence", "category", "summary", "anomalies", "recommendations"],
  properties: {
    verdict: { type: "string", enum: ["likely_cheat", "suspicious", "likely_benign", "unknown"] },
    confidence: { type: "number", description: "0..1" },
    category: {
      type: "string",
      enum: ["external_memory_reader", "internal_dll", "injector_loader", "vulnerable_driver", "input_automation", "overlay", "dma_tool", "packer_protector", "legit_software", "unknown"],
    },
    summary: { type: "string", description: "Техническое заключение по-русски, 2–4 предложения" },
    anomalies: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "detail", "severity"],
        properties: { title: { type: "string" }, detail: { type: "string" }, severity: { type: "string", enum: ["low", "medium", "high"] } },
      },
    },
    recommendations: { type: "array", items: { type: "string" }, description: "Что проверить админу, по-русски" },
  },
} as const;

const INSTRUCTIONS = `Ты — аналитик античита F16 Guard для Counter-Strike 2 (Windows). Тебе дают только техническое описание исполняемого файла, найденного проверкой на ПК игрока: где он лежит (обезличенно), подпись, сведения о версии, заголовок PE, секции с энтропией, импортируемые и экспортируемые функции, и почему Guard его отметил (kind: dll — неподписанная DLL в процессе игры; mem — программа открыла память игры; admin — неподписанная программа от администратора с доступом к памяти программ; driver — подозрительный драйвер; hash — сумма из списка известных читов; lab — лабораторный образец).
Оцени, похоже ли это на чит (чтение/запись памяти игры, внедрение кода, загрузчик, уязвимый драйвер, автоматизация ввода, оверлей поверх игры, DMA) или на обычную программу. Учитывай: упаковка и высокая энтропия (>7.2) у .text, импорт OpenProcess/ReadProcessMemory/WriteProcessMemory/VirtualAllocEx/CreateRemoteThread/NtMapViewOfSection, SetWindowDisplayAffinity, SendInput/mouse_event, GetAsyncKeyState, DeviceIoControl, отсутствие подписи, место в Temp/Загрузках, маскировочные имена. Но многие честные программы (оверлеи, запись экрана, RGB, мониторинг) импортируют похожее — не делай выводов по одному признаку.
Это подсказка для человека, который решает сам; не утверждай вину. Если данных мало — verdict "unknown". Пиши по-русски, кратко и по делу. Не выдумывай того, чего нет в описании.`;

/** Только разрешённые поля описания; путь ещё раз проверяется на имя пользователя */
export function sanitizeMeta(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const str = (v: unknown, n = 120) => (typeof v === "string" ? v.slice(0, n) : null);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
  let where = str(m.where, 200) ?? "";
  // «C:\Users\имя\…» — имя пользователя не отправляем
  where = where.replace(/([a-z]:\\users\\)[^\\]+/gi, "$1<user>");
  const sections = Array.isArray(m.sections)
    ? m.sections.slice(0, 24).map((s) => {
        const x = s as Record<string, unknown>;
        return { name: str(x.name, 16), vsize: num(x.vsize), rsize: num(x.rsize), entropy: num(x.entropy), flags: str(x.flags, 4) };
      })
    : null;
  const imports = Array.isArray(m.imports)
    ? m.imports.slice(0, 48).map((i) => {
        const x = i as Record<string, unknown>;
        return { dll: str(x.dll, 64), funcs: Array.isArray(x.funcs) ? x.funcs.slice(0, 120).map((f) => str(f, 80)) : [] };
      })
    : null;
  return {
    name: str(m.name, 120),
    where,
    size: num(m.size),
    signed: bool(m.signed),
    company: str(m.company),
    product: str(m.product),
    description: str(m.description),
    original: str(m.original),
    fileVersion: str(m.fileVersion, 40),
    machine: str(m.machine, 12),
    dll: bool(m.dll),
    subsystem: str(m.subsystem, 24),
    built: str(m.built, 12),
    entrySection: str(m.entrySection, 16),
    dotnet: bool(m.dotnet),
    tls: bool(m.tls),
    overlay: num(m.overlay),
    sections,
    imports,
    exportCount: num(m.exportCount),
    exports: Array.isArray(m.exports) ? m.exports.slice(0, 30).map((e) => str(e, 80)) : null,
  };
}

export const SHA_RE = /^[0-9a-f]{64}$/;
export const ARTIFACT_KINDS = ["dll", "mem", "admin", "driver", "hash", "lab"] as const;

// ── хранение ──

const seenArtifacts: Set<string> = ((globalThis as { __f16Art?: Set<string> }).__f16Art ??= new Set());

/** Описание файла от Guard — в журнал один раз на SHA-256 (повтор с другого ПК — только отметка в журнале игрока) */
export async function storeArtifact(a: { sha: string; kind: string; meta: unknown }, device: string | null, player: string | null): Promise<boolean> {
  if (!SHA_RE.test(a.sha) || !(ARTIFACT_KINDS as readonly string[]).includes(a.kind)) return false;
  const meta = sanitizeMeta(a.meta);
  if (!meta) return false;
  const key = `${a.sha}:${device}`;
  if (seenArtifacts.has(key)) return false;
  seenArtifacts.add(key);
  if (seenArtifacts.size > 20_000) seenArtifacts.clear();
  if (device) {
    const { data: had } = await db().from("guard_events").select("id").eq("kind", "artifact").eq("detail->>sha", a.sha).eq("device_id", device).limit(1);
    if (had?.length) return false;
  }
  await db().from("guard_events").insert({ device_id: device, player_id: player, kind: "artifact", detail: { sha: a.sha, kind: a.kind, meta } as never });
  return true;
}

export async function aiResultFor(sha: string): Promise<(AiRecord & { at: string }) | null> {
  const { data } = await db().from("guard_events").select("detail, created_at").eq("kind", "ai").eq("detail->>sha", sha).order("created_at", { ascending: false }).limit(5);
  const rows = (data ?? []).map((r) => ({ ...(r.detail as AiRecord), at: r.created_at }));
  return rows.find((r) => r.status === "ok" && r.v === AI_VERSION) ?? rows[0] ?? null;
}

export async function aiSpend() {
  const { data } = await db().from("guard_events").select("detail, created_at").eq("kind", "ai").order("created_at", { ascending: false }).limit(10_000);
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  let month = 0, total = 0, calls = 0, monthCalls = 0, tokensIn = 0, tokensOut = 0;
  for (const r of data ?? []) {
    const d = r.detail as AiRecord;
    const c = Number(d.cost_usd) || 0;
    total += c;
    if (d.usage) { calls++; tokensIn += d.usage.input; tokensOut += d.usage.output; }
    if (new Date(r.created_at) >= monthStart) { month += c; if (d.usage) monthCalls++; }
  }
  return { month, total, calls, monthCalls, tokensIn, tokensOut, limitMonth: AI_LIMIT_MONTH, limitTotal: AI_LIMIT_TOTAL };
}

export async function aiAuto(): Promise<boolean> {
  const { data } = await db().from("app_settings").select("value").eq("key", AI_SETTING).maybeSingle();
  return String(data?.value ?? "off") === "on";
}

export const aiConfigured = () => !!process.env.OPENAI_API_KEY;

// ── разбор ──

const running: Set<string> = ((globalThis as { __f16AiRun?: Set<string> }).__f16AiRun ??= new Set());

/**
 * Разобрать файл: из кэша, если уже разобран этой версией; иначе — запрос в OpenAI, если позволяют лимиты.
 * Ошибки не бросает: возвращает запись со status error/limit (античит от этого не зависит)
 */
export async function analyzeArtifact(sha: string, by: string, opts: { force?: boolean } = {}): Promise<AiRecord | null> {
  if (!SHA_RE.test(sha)) return null;
  const cached = await aiResultFor(sha);
  if (cached && cached.status === "ok" && cached.v === AI_VERSION && !opts.force) return cached;
  const { data: art } = await db().from("guard_events").select("detail").eq("kind", "artifact").eq("detail->>sha", sha).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const d = art?.detail as { kind?: string; meta?: unknown } | undefined;
  const meta = sanitizeMeta(d?.meta);
  if (!meta) return null;
  return runAnalysis(sha, String(d?.kind ?? "unknown"), meta, by);
}

/** Сам запрос (и для проверки на стенде — без записи артефакта в журнал) */
export async function runAnalysis(sha: string, kind: string, meta: Record<string, unknown>, by: string): Promise<AiRecord> {
  const base = { sha, v: AI_VERSION, model: AI_MODEL, by, cost_usd: 0 };
  const save = async (rec: AiRecord) => {
    await db().from("guard_events").insert({ device_id: null, player_id: null, kind: "ai", detail: rec as never });
    return rec;
  };
  if (!aiConfigured()) return { ...base, status: "error", error: "нет OPENAI_API_KEY на сервере" };
  if (running.has(sha)) return { ...base, status: "error", error: "уже разбирается" };
  const spend = await aiSpend();
  if (spend.month + WORST_CALL > AI_LIMIT_MONTH || spend.total + WORST_CALL > AI_LIMIT_TOTAL)
    return { ...base, status: "limit", error: `лимит: за месяц $${spend.month.toFixed(2)} из $${AI_LIMIT_MONTH}, всего $${spend.total.toFixed(2)} из $${AI_LIMIT_TOTAL}` };
  running.add(sha);
  try {
    const res = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({
        model: AI_MODEL,
        instructions: INSTRUCTIONS,
        input: JSON.stringify({ kind, sha256: sha, file: meta }),
        reasoning: { effort: "low" },
        max_output_tokens: MAX_OUTPUT,
        store: false,
        text: { format: { type: "json_schema", name: "guard_artifact_verdict", strict: true, schema: SCHEMA } },
      }),
    });
    const j = (await res.json().catch(() => null)) as {
      output?: { type: string; content?: { type: string; text?: string }[] }[];
      usage?: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } };
      error?: { message?: string };
      status?: string;
    } | null;
    const u = j?.usage;
    const usage = u ? { input: u.input_tokens, cached: u.input_tokens_details?.cached_tokens ?? 0, output: u.output_tokens, reasoning: u.output_tokens_details?.reasoning_tokens ?? 0 } : undefined;
    const cost = usage ? ((usage.input - usage.cached) * PRICE.input + usage.cached * PRICE.cached + usage.output * PRICE.output) / 1e6 : 0;
    if (!res.ok || !j) return save({ ...base, status: "error", error: `OpenAI ${res.status}: ${j?.error?.message ?? "нет ответа"}`.slice(0, 300), usage, cost_usd: cost });
    const text = (j.output ?? []).flatMap((o) => o.content ?? []).find((c) => c.type === "output_text")?.text;
    let result: AiResult | null = null;
    try {
      result = text ? (JSON.parse(text) as AiResult) : null;
    } catch {}
    if (!result) return save({ ...base, status: "error", error: `ответ без JSON (${j.status ?? "?"})`, usage, cost_usd: cost });
    result.confidence = Math.max(0, Math.min(1, Number(result.confidence) || 0));
    return save({ ...base, status: "ok", result, usage, cost_usd: cost });
  } catch (e) {
    // нет связи с OpenAI — запись без цены, античит продолжает работать
    return { ...base, status: "error", error: `нет связи с OpenAI: ${(e as Error).name}` };
  } finally {
    running.delete(sha);
  }
}

let queueBusy = false;
/** Автоматический разбор новых файлов (если включён в пульте): по одному, не больше 5 за раз */
export async function aiQueue() {
  if (queueBusy || !aiConfigured()) return;
  queueBusy = true;
  try {
    if (!(await aiAuto())) return;
    const { data } = await db().from("guard_events").select("detail").eq("kind", "artifact").neq("detail->>kind", "lab").order("created_at", { ascending: false }).limit(50);
    const shas = [...new Set((data ?? []).map((r) => String((r.detail as { sha?: string }).sha ?? "")).filter((s) => SHA_RE.test(s)))];
    let done = 0;
    for (const sha of shas) {
      if (done >= 5) break;
      const had = await aiResultFor(sha);
      if (had && (had.status === "ok" || had.status === "limit") && had.v === AI_VERSION) continue;
      const r = await analyzeArtifact(sha, "автоматически");
      done++;
      if (!r || r.status === "limit") break;
    }
  } catch {
  } finally {
    queueBusy = false;
  }
}

export const VERDICT_TEXT: Record<AiResult["verdict"], string> = {
  likely_cheat: "похоже на чит",
  suspicious: "подозрительно",
  likely_benign: "похоже на обычную программу",
  unknown: "не ясно",
};

/** Файлы для пульта: последние описания (по игроку или все) и заключения по ним */
export async function listArtifacts(opts: { player?: string; limit?: number } = {}) {
  let q = db().from("guard_events").select("player_id, detail, created_at").eq("kind", "artifact").order("created_at", { ascending: false }).limit(opts.limit ?? 100);
  if (opts.player) q = q.eq("player_id", opts.player);
  const { data } = await q;
  const rows = data ?? [];
  const shas = [...new Set(rows.map((r) => String((r.detail as { sha?: string }).sha ?? "")).filter((s) => SHA_RE.test(s)))];
  const players = [...new Set(rows.map((r) => r.player_id).filter((x): x is string => !!x))];
  const [{ data: ai }, { data: pl }] = await Promise.all([
    shas.length ? db().from("guard_events").select("detail, created_at").eq("kind", "ai").in("detail->>sha", shas).order("created_at", { ascending: false }).limit(1000) : Promise.resolve({ data: [] as { detail: unknown; created_at: string }[] }),
    players.length ? db().from("players").select("id, nickname").in("id", players) : Promise.resolve({ data: [] as { id: string; nickname: string }[] }),
  ]);
  const bySha = new Map<string, AiRecord & { at: string }>();
  for (const r of ai ?? []) {
    const d = r.detail as AiRecord;
    const cur = bySha.get(d.sha);
    // лучшее — свежее удачное заключение этой версии; иначе последнее, что было
    if (!cur || (cur.status !== "ok" && d.status === "ok")) bySha.set(d.sha, { ...d, at: r.created_at });
  }
  const names = new Map((pl ?? []).map((p) => [p.id, p.nickname]));
  return rows.map((r) => {
    const d = r.detail as { sha: string; kind: string; meta: Record<string, unknown> };
    return {
      sha: d.sha,
      kind: d.kind,
      at: r.created_at,
      player: r.player_id ? { id: r.player_id, nickname: names.get(r.player_id) ?? "игрок" } : null,
      meta: d.meta as never,
      ai: bySha.get(d.sha) ?? null,
    };
  });
}
