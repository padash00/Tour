/*
 * Хайлайты Allstar — чистая часть: разбор того, что присылает сервис (уведомление о клипе и строка списка клипов
 * устроены одинаково, только свои данные клипа лежат то в additionalData, то в metadata). Проверяется тестом
 * scripts/test-allstar.mts.
 */

export type ClipStatus = "Submitted" | "Queued" | "Processed" | "OnDemand" | "Error" | "Pruned";

export type ClipPatch = {
  id: string;
  request_id: string | null;
  /** номер нашего запроса на карту: у клипов «каждому игроку» он приходит как parentTrackId */
  parent_request_id: string | null;
  steam_id: string | null;
  status: ClipStatus;
  title: string;
  clip_url: string;
  thumb_url: string | null;
  snapshot_url: string | null;
  length_s: number | null;
  round_number: number | null;
  /** имя файла демо, которое мы сами положили в запрос */
  demo_file: string | null;
  extra: { key: string; value: string }[];
  /** когда клип создан у сервиса */
  created_at: string | null;
};

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

type Pair = { key: string; value: string };

function pairs(v: unknown): Pair[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const o = x as { key?: unknown; value?: unknown };
    return typeof o?.key === "string" && (typeof o.value === "string" || typeof o.value === "number") ? [{ key: o.key, value: String(o.value) }] : [];
  });
}

const OWN_KEYS = new Set(["f16_game", "f16_file", "parentTrackId", "useCase"]);

/** Имя файла демо: дата_время_номерматча_mapN_карта.dem → номер матча MatchZy и номер карты (с нуля) */
export function demoFileInfo(file: string | null): { matchzyId: number; map: number } | null {
  const m = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_(\d+)_map(\d+)_.+\.dem$/.exec(file ?? "");
  return m ? { matchzyId: Number(m[1]), map: Number(m[2]) } : null;
}

/** Клип из уведомления или из списка. null — это не клип (монтаж, ошибка без клипа, мусор) */
export function clipFromPayload(body: unknown): ClipPatch | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return null;
  if (typeof b.event === "string" && b.event !== "clip") return null;
  const id = str(b._id);
  const clipUrl = str(b.clipUrl);
  if (!id || !clipUrl || !/^https:\/\/allstar\.gg\//.test(clipUrl)) return null;
  const meta = [...pairs(b.additionalData), ...pairs(b.metadata)];
  const get = (k: string) => meta.find((p) => p.key === k)?.value ?? null;
  // в списке незаконченная заготовка «по запросу» приходит как Pruned + onDemand
  const raw = str(b.status) ?? "Submitted";
  const status = (raw === "Pruned" && b.onDemand === true ? "OnDemand" : raw) as ClipStatus;
  const image = (v: unknown) => {
    const s = str(v);
    return s && /^https:\/\/[a-z0-9.-]+\.allstar\.gg\//.test(s) ? s : null;
  };
  return {
    id,
    request_id: str(b.requestId),
    parent_request_id: get("parentTrackId"),
    steam_id: /^\d{17}$/.test(String(b.steamid ?? "")) ? String(b.steamid) : null,
    status,
    title: (str(b.clipTitle) ?? "").slice(0, 160),
    clip_url: clipUrl,
    thumb_url: image(b.clipImageThumbURL),
    snapshot_url: image(b.clipSnapshotURL),
    length_s: num(b.clipLength),
    round_number: num(b.roundNumber),
    demo_file: get("f16_file"),
    created_at: str(b.createdDate) && !Number.isNaN(Date.parse(String(b.createdDate))) ? new Date(String(b.createdDate)).toISOString() : null,
    extra: meta.filter((p) => !OWN_KEYS.has(p.key)).map((p) => ({ key: p.key.replace(/^CS_/, ""), value: p.value })).slice(0, 12),
  };
}

/** Ошибка запроса целиком (клипа нет): { event: "clip", status: "Error", requestId, message } */
export function errorFromPayload(body: unknown): { request_id: string; message: string } | null {
  const b = body as Record<string, unknown> | null;
  if (!b || b.status !== "Error" || str(b._id)) return null;
  const id = str(b.requestId);
  return id ? { request_id: id, message: (str(b.message) ?? "").slice(0, 300) } : null;
}

/** Адрес для плеера: к готовому адресу клипа добавляем только свои параметры — кто смотрит и где */
export function playerSrc(clipUrl: string, viewerSteamId: string | null, location: "userProfile" | "matchResults" | "homePage", autoplay = false) {
  const url = new URL(clipUrl);
  if (viewerSteamId) url.searchParams.set("UID", viewerSteamId);
  url.searchParams.set("location", location);
  if (autoplay) url.searchParams.set("autoplay", "true");
  return url.toString();
}

/** Можно ли показывать клип: готов, рендерится или ждёт нажатия игрока. Ошибочные и удалённые — нет */
export const isShowable = (status: string) => status === "Processed" || status === "Submitted" || status === "Queued" || status === "OnDemand";

/** Номер недели клипа: с понедельника по времени Астаны (UTC+5) */
export const clipWeek = (createdAt: string) => Math.floor((new Date(createdAt).getTime() + 5 * 3_600_000 - 4 * 86_400_000) / (7 * 86_400_000));

/**
 * Бесплатные клипы игроков без подписки: первый показываемый клип каждой недели.
 * Остальные открываются только подписчику. На входе — все клипы этих игроков за нужные недели.
 */
export function freeClipIds(rows: { id: string; player_id: string | null; status: string; created_at: string }[]) {
  const first = new Map<string, { id: string; at: string }>();
  for (const r of rows) {
    if (!r.player_id || !isShowable(r.status)) continue;
    const key = `${r.player_id}:${clipWeek(r.created_at)}`;
    const cur = first.get(key);
    if (!cur || r.created_at < cur.at || (r.created_at === cur.at && r.id < cur.id)) first.set(key, { id: r.id, at: r.created_at });
  }
  return new Set([...first.values()].map((v) => v.id));
}
