import "server-only";
import { KIND_ORDER, SIGN_LABEL, clubNorm, momentText, flagsOf, getCheck, listChecks, totalsOf, type SignKey } from "./checks";
import { forgetDevice, guardAlert, guardEvent, guardLive, guardState } from "./guard";
import { db } from "./supabase";

/**
 * Пульт → «Античит»: игроки с F16 Guard, их компьютеры и журнал. Подозрительное считаем из журнала:
 * один ПК (отпечаток железа) под несколькими аккаунтами, находки проверок, «в Steam другой аккаунт», кики, бан.
 */

export type GuardDeviceRow = {
  id: string;
  fingerprint: string | null;
  version: string | null;
  banned: boolean;
  ban_reason: string | null;
  created_at: string;
  last_seen_at: string | null;
  last_steam_id: string | null;
  player_id: string | null;
};

export type GuardEventRow = { id: number; device_id: string | null; player_id: string | null; steam_id: string | null; kind: string; detail: Record<string, unknown>; ip: string | null; created_at: string };

/** метка подозрительного: что, сколько весит и насколько серьёзно (high — красная, mid — оранжевая, low — серая) */
export type GuardMark = { text: string; pts: number; level: "high" | "mid" | "low" };
export type GuardReview = { verdict: "clean" | "watch" | "ban"; note: string | null; by: string | null; at: string };

export type GuardPlayerRow = {
  player: { id: string; nickname: string; steam_id: string; avatar_url: string | null };
  devices: number;
  lastSeen: string | null;
  online: boolean;
  status: string;
  /** чем подозрителен и сколько это весит; пусто — ничем */
  marks: GuardMark[];
  /** счёт подозрительности: сумма весов меток */
  score: number;
  /** последний вердикт администратора */
  review: GuardReview | null;
  /** в очереди «на разбор»: счёт высокий, а вердикта после последней находки нет */
  queue: boolean;
};

/**
 * База отдаёт не больше 200 строк за запрос (PGRST_DB_MAX_ROWS) — длинные выборки читаем страницами.
 * build(from, to) — запрос с .range(from, to); до max строк.
 */
async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max = 20000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 200) {
    const { data, error } = await build(from, from + 199);
    if (error || !data) break;
    out.push(...data);
    if (data.length < 200) break;
  }
  return out;
}

/** .in() по сотням id — иначе адрес запроса превышает предел и ответ приходит пустым */
async function inChunks<T>(ids: string[], run: (part: string[]) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...((await run(ids.slice(i, i + 100))).data ?? []));
  return out;
}

/** Вердикты разбора словами */
export const VERDICT: Record<string, { text: string; tone: "ok" | "warn" | "danger" }> = {
  clean: { text: "чист", tone: "ok" },
  watch: { text: "наблюдаем", tone: "warn" },
  ban: { text: "бан", tone: "danger" },
};

const DAY = 86_400_000;
/** с этого счёта игрок попадает в очередь «на разбор» */
export const QUEUE_SCORE = 4;
/** сильные находки Guard: подмена Guard, программа в памяти игры, мышь двигает программа, прицел без мыши, подменённые файлы игры */
// «мышь двигает программа» — не сильная: так же выглядят макросы Logitech/Razer, Steam Input, AutoHotkey
const STRONG = ["tamper", "mem", "aim", "gamefile", "hw", "kernel", "driver"];

/** от скольких проверенных карт признаки демок вообще учитываются: по одной-двум картам выбросы случайны */
export const CHECK_MIN_MAPS = 3;
/** со скольких баллов игрок «с подозрениями» */
export const SUS_SCORE = 2;

/**
 * Счёт подозрительности по журналу Guard, проверке демок, жалобам и кикам. Цифры — повод посмотреть, а не приговор.
 * Один признак демок за границей клуба бывает у честных (их 9, у каждого граница — верхние 5%), поэтому он весит 1;
 * с двух признаков — по 3 за каждый, и игрок уходит в очередь. Находки Guard до вердикта «чист» уже разобраны — не в счёт.
 */
export function scoreOf(input: {
  events: Pick<GuardEventRow, "kind" | "detail" | "created_at">[];
  sharedWith: number;
  checkSigns: SignKey[];
  /** по скольким проверенным картам посчитаны признаки */
  checkMaps?: number;
  /** сколько разных игроков пожаловались */
  reporters?: number;
  /** когда админ последний раз отметил «чист»: находки до этого не считаем */
  cleanAt?: string | null;
}): GuardMark[] {
  const marks: GuardMark[] = [];
  const fresh = input.cleanAt ? input.events.filter((e) => e.created_at > input.cleanAt!) : input.events;
  const flags = new Set<string>();
  for (const e of fresh) if (e.kind === "flag") for (const f of ((e.detail as { flags?: string[] }).flags ?? [])) flags.add(f);
  // «прицел без мыши (N раз)» — старая проверка 10.12.2026, ошибалась у игр от администратора: не считаем
  for (const f of [...flags]) if (/^(aim|inject):.*\(\d+ раз\)$/.test(f)) flags.delete(f);
  const strong = [...flags].filter((f) => STRONG.includes(f.split(":")[0]));
  // удалённый доступ — только для сведения: в компьютерных клубах RustDesk/TeamViewer/VNC стоят на всех ПК
  const info = [...flags].filter((f) => f.startsWith("remote:"));
  const weak = [...flags].filter((f) => !STRONG.includes(f.split(":")[0]) && !f.startsWith("remote:"));
  for (const f of strong.slice(0, 3)) marks.push({ text: flagText(f), pts: 5, level: "high" });
  if (info.length) marks.push({ text: `удалённый доступ: ${info.map((f) => f.slice(7)).join(", ")} (в клубах обычно)`, pts: 0, level: "low" });
  if (weak.length) marks.push({ text: weak.length === 1 ? flagText(weak[0]) : `находки Guard: ${weak.length}`, pts: Math.min(6, 2 * weak.length), level: "mid" });
  const signs = (input.checkMaps ?? CHECK_MIN_MAPS) >= CHECK_MIN_MAPS ? input.checkSigns : [];
  if (signs.length === 1) marks.push({ text: `демки: ${SIGN_LABEL[signs[0]]}`, pts: 1, level: "low" });
  else for (const k of signs) marks.push({ text: `демки: ${SIGN_LABEL[k]}`, pts: 3, level: "mid" });
  if (input.reporters) marks.push({ text: `жалобы игроков: ${input.reporters}`, pts: Math.min(4, input.reporters), level: input.reporters >= 2 ? "mid" : "low" });
  const kicks = fresh.filter((e) => e.kind === "kick").length;
  if (kicks) marks.push({ text: `кики сервером: ${kicks}`, pts: Math.min(3, kicks), level: "low" });
  // 1–2 других аккаунта на ПК — похоже на твинк; от 3 — это общий ПК (клуб), не подозрение
  if (input.sharedWith >= 3) marks.push({ text: `общий ПК (клуб): ещё ${input.sharedWith} акк.`, pts: 0, level: "low" });
  else if (input.sharedWith) marks.push({ text: `ПК общий ещё с ${input.sharedWith} акк.`, pts: 2, level: "mid" });
  if (fresh.some((e) => e.kind === "status" && (e.detail as { status?: string }).status === "wrong_steam")) marks.push({ text: "в Steam был другой аккаунт", pts: 1, level: "low" });
  return marks.sort((x, y) => y.pts - x.pts);
}

let checkCache: { at: number; totals: ReturnType<typeof totalsOf>; norm: ReturnType<typeof clubNorm>; last: Map<string, string> } | null = null;
/** Проверка демок (server/analyzer/check.mjs): итоги игроков, норма клуба, когда игрок последний раз проверен */
export async function checkSummary() {
  if (checkCache && Date.now() - checkCache.at < 120_000) return checkCache;
  const cards = await listChecks().catch(() => []);
  const totals = totalsOf(cards);
  const last = new Map<string, string>();
  for (const c of cards) for (const p of c.players) if ((last.get(p.steamid) ?? "") < c.at) last.set(p.steamid, c.at);
  checkCache = { at: Date.now(), totals, norm: clubNorm(totals), last };
  return checkCache;
}

/** Последний вердикт по каждому игроку */
async function latestReviews(playerIds: string[]): Promise<Map<string, GuardReview>> {
  const out = new Map<string, GuardReview>();
  if (!playerIds.length) return out;
  const data = await inChunks(playerIds, (part) => db().from("guard_reviews").select("player_id, verdict, note, created_at, by:players!guard_reviews_by_id_fkey(nickname)").in("player_id", part).order("created_at", { ascending: false }).limit(200));
  for (const r of data as unknown as { player_id: string; verdict: GuardReview["verdict"]; note: string | null; created_at: string; by: { nickname: string } | null }[])
    if (!out.has(r.player_id)) out.set(r.player_id, { verdict: r.verdict, note: r.note, by: r.by?.nickname ?? null, at: r.created_at });
  return out;
}

/** Все игроки с Guard и все, кого проверка демок вывела за норму клуба, — со счётом подозрительности и очередью разбора */
export async function guardOverview(): Promise<{ rows: GuardPlayerRow[]; devices: number; online: number; queue: number }> {
  const since = new Date(Date.now() - 90 * DAY).toISOString();
  const [devices, events, checks, reports] = await Promise.all([
    pageAll((a, b) => db().from("guard_devices").select("id, fingerprint, version, banned, ban_reason, created_at, last_seen_at, last_steam_id, player_id").order("id").range(a, b)),
    // для счёта нужны только находки, кики, входы и смена состояния
    pageAll((a, b) => db().from("guard_events").select("device_id, player_id, kind, detail, created_at").in("kind", ["flag", "kick", "login", "status"]).gte("created_at", since).order("id", { ascending: false }).range(a, b)),
    checkSummary(),
    pageAll((a, b) => db().from("guard_reports").select("reporter_id, player_id, created_at").gte("created_at", since).order("id", { ascending: false }).range(a, b), 5000),
  ]);
  // жалобы: разные игроки на каждого
  const reported = new Map<string, { who: Set<string>; last: string }>();
  for (const r of reports) {
    const x = reported.get(r.player_id) ?? { who: new Set<string>(), last: "" };
    x.who.add(r.reporter_id);
    if (r.created_at > x.last) x.last = r.created_at;
    reported.set(r.player_id, x);
  }
  const devs = devices as GuardDeviceRow[];
  const evs = events as Pick<GuardEventRow, "device_id" | "player_id" | "kind" | "detail" | "created_at">[];
  const byId = new Map(devs.map((d) => [d.id, d]));
  // какие игроки входили на каком устройстве (текущая привязка + журнал входов)
  const devicePlayers = new Map<string, Set<string>>();
  const add = (dev: string | null, pl: string | null) => {
    if (!dev || !pl) return;
    (devicePlayers.get(dev) ?? devicePlayers.set(dev, new Set()).get(dev)!).add(pl);
  };
  for (const d of devs) add(d.id, d.player_id);
  for (const e of evs) add(e.device_id, e.player_id);
  // ПК (отпечаток) → игроки
  const fpPlayers = new Map<string, Set<string>>();
  for (const [dev, players] of devicePlayers) {
    const fp = byId.get(dev)?.fingerprint;
    if (!fp) continue;
    const set = fpPlayers.get(fp) ?? fpPlayers.set(fp, new Set()).get(fp)!;
    for (const p of players) set.add(p);
  }
  // признаки проверки демок за нормой клуба — по Steam
  const signs = new Map<string, SignKey[]>();
  for (const t of checks.totals) {
    if (t.maps < CHECK_MIN_MAPS) continue;
    const f = flagsOf(t, checks.norm);
    if (f.length) signs.set(t.steamid, f);
  }
  const playerIds = [...new Set([...[...devicePlayers.values()].flatMap((s) => [...s]), ...reported.keys()])];
  const [byId2, bySteam] = await Promise.all([
    inChunks(playerIds, (part) => db().from("players").select("id, nickname, steam_id, avatar_url").in("id", part)),
    inChunks([...signs.keys()], (part) => db().from("players").select("id, nickname, steam_id, avatar_url").in("steam_id", part)),
  ]);
  const players = [...new Map([...byId2, ...bySteam].map((p) => [p.id, p])).values()];
  const live = guardState(players.map((p) => p.steam_id));
  const reviews = await latestReviews(players.map((p) => p.id));
  const rows: GuardPlayerRow[] = players.map((p) => {
    const myDevices = [...devicePlayers].filter(([, s]) => s.has(p.id)).map(([d]) => byId.get(d)).filter((d): d is GuardDeviceRow => !!d);
    const mine = evs.filter((e) => e.player_id === p.id);
    const shared = new Set(myDevices.flatMap((d) => (d.fingerprint ? [...(fpPlayers.get(d.fingerprint) ?? [])] : [])).filter((x) => x !== p.id));
    const rep = reported.get(p.id);
    const review0 = reviews.get(p.id) ?? null;
    const marks = scoreOf({ events: mine, sharedWith: shared.size, checkSigns: signs.get(p.steam_id) ?? [], reporters: rep?.who.size ?? 0, cleanAt: review0?.verdict === "clean" ? review0.at : null });
    if (myDevices.some((d) => d.banned)) marks.unshift({ text: "ПК заблокирован", pts: 0, level: "high" });
    const score = marks.reduce((a, m) => a + m.pts, 0);
    // последняя улика: находка, кик или проверенная карта с признаками
    const evidence =
      [...mine.filter((e) => e.kind === "flag" || e.kind === "kick").map((e) => e.created_at), ...(signs.has(p.steam_id) ? [checks.last.get(p.steam_id) ?? ""] : []), rep?.last ?? ""].sort().at(-1) ?? "";
    const review = reviews.get(p.id) ?? null;
    const l = live[p.steam_id];
    const lastSeen = myDevices.map((d) => d.last_seen_at).filter(Boolean).sort().at(-1) ?? null;
    return {
      player: p,
      devices: myDevices.length,
      lastSeen,
      online: !!l && l.reason !== "offline",
      status: l?.reason ?? "offline",
      marks,
      score,
      review,
      queue: score >= QUEUE_SCORE && review?.verdict !== "ban" && (!review || review.at < evidence),
    };
  });
  rows.sort((a, b) => Number(b.queue) - Number(a.queue) || b.score - a.score || Number(b.online) - Number(a.online) || (b.lastSeen ?? "").localeCompare(a.lastSeen ?? ""));
  return { rows, devices: devs.length, online: rows.filter((r) => r.online).length, queue: rows.filter((r) => r.queue).length };
}

/** Журнал одного игрока: его компьютеры, события, другие аккаунты с тех же ПК */
export async function guardPlayer(playerId: string) {
  const { data: player } = await db().from("players").select("id, nickname, steam_id, avatar_url").eq("id", playerId).maybeSingle();
  if (!player) return null;
  const { data: logins } = await db().from("guard_events").select("device_id").eq("player_id", playerId).not("device_id", "is", null).limit(500);
  const { data: current } = await db().from("guard_devices").select("id").eq("player_id", playerId);
  const ids = [...new Set([...(logins ?? []).map((x) => x.device_id!), ...(current ?? []).map((x) => x.id)])];
  const { data: devices } = ids.length
    ? await db().from("guard_devices").select("id, fingerprint, version, banned, ban_reason, created_at, last_seen_at, last_steam_id, player_id").in("id", ids)
    : { data: [] };
  const devs = (devices ?? []) as GuardDeviceRow[];
  const { data: events } = ids.length
    ? await db().from("guard_events").select("id, device_id, player_id, steam_id, kind, detail, ip, created_at").or(`player_id.eq.${playerId},device_id.in.(${ids.join(",")})`).order("created_at", { ascending: false }).limit(300)
    : await db().from("guard_events").select("id, device_id, player_id, steam_id, kind, detail, ip, created_at").eq("player_id", playerId).order("created_at", { ascending: false }).limit(300);
  // другие аккаунты на тех же ПК
  const fps = [...new Set(devs.map((d) => d.fingerprint).filter((x): x is string => !!x))];
  const { data: sameHw } = fps.length ? await db().from("guard_devices").select("id, fingerprint, player_id").in("fingerprint", fps) : { data: [] };
  const sameIds = (sameHw ?? []).map((d) => d.id);
  const { data: sameLogins } = sameIds.length ? await db().from("guard_events").select("player_id").in("device_id", sameIds).eq("kind", "login") : { data: [] };
  const others = [...new Set([...(sameHw ?? []).map((d) => d.player_id), ...(sameLogins ?? []).map((e) => e.player_id)].filter((x): x is string => !!x && x !== playerId))];
  const { data: otherPlayers } = others.length ? await db().from("players").select("id, nickname, steam_id, avatar_url").in("id", others) : { data: [] };
  const ips = [...new Set((events ?? []).map((e) => e.ip).filter((x): x is string => !!x))];
  // ники всех, кто встречается в журнале этих ПК — «Вошёл аккаунт …», если это не сам игрок
  const ids2 = [...new Set((events ?? []).map((e) => e.player_id).filter((x): x is string => !!x && x !== playerId))];
  const { data: names } = ids2.length ? await db().from("players").select("id, nickname").in("id", ids2) : { data: [] };
  const nick = Object.fromEntries((names ?? []).map((n) => [n.id, n.nickname]));
  // проверка демок: признаки против нормы клуба и моменты последних карт
  const checks = await checkSummary();
  const totals = checks.totals.find((t) => t.steamid === player.steam_id) ?? null;
  const signs = totals ? flagsOf(totals, checks.norm) : [];
  const cards = (await listChecks().catch(() => [])).filter((c) => c.players.some((x) => x.steamid === player.steam_id)).slice(0, 6);
  const moments: { card: (typeof cards)[number]; k: string; r: number; tick: number; text: string }[] = [];
  for (const card of cards) {
    const res = await getCheck(card.file);
    if (!res) continue;
    const me = res.players.findIndex((x) => x.steamid === player.steam_id);
    const name = (i: number | null) => (i == null ? "—" : (res.players[i]?.name ?? "—"));
    for (const m of res.moments) if (m.p === me && m.k !== "bhop" && m.k !== "snap") moments.push({ card, k: m.k, r: m.r, tick: m.t, text: momentText(m, name) });
  }
  const order = (k: string) => (KIND_ORDER.indexOf(k) + 100) % 100;
  moments.sort((a, b) => order(a.k) - order(b.k) || (a.card.at < b.card.at ? 1 : -1));
  const { data: reviewRows } = await db().from("guard_reviews").select("id, verdict, note, created_at, by:players!guard_reviews_by_id_fkey(nickname)").eq("player_id", playerId).order("created_at", { ascending: false }).limit(50);
  const reviews = ((reviewRows ?? []) as unknown as { id: number; verdict: GuardReview["verdict"]; note: string | null; created_at: string; by: { nickname: string } | null }[]).map((r) => ({ id: r.id, verdict: r.verdict, note: r.note, by: r.by?.nickname ?? null, at: r.created_at }));
  const { data: reportRows } = await db()
    .from("guard_reports")
    .select("id, lobby_code, round, note, created_at, reporter:players!guard_reports_reporter_id_fkey(id, nickname)")
    .eq("player_id", playerId)
    .order("created_at", { ascending: false })
    .limit(50);
  const reports = ((reportRows ?? []) as unknown as { id: number; lobby_code: string | null; round: number | null; note: string | null; created_at: string; reporter: { id: string; nickname: string } | null }[]);
  const marks = scoreOf({
    events: (events ?? []).filter((e) => e.player_id === playerId) as GuardEventRow[],
    sharedWith: others.length,
    checkSigns: signs,
    checkMaps: totals?.maps ?? 0,
    cleanAt: reviews.find((r) => r.verdict === "clean")?.at ?? null,
    reporters: new Set(reports.map((r) => r.reporter?.id).filter(Boolean)).size,
  });
  return {
    player,
    devices: devs,
    events: (events ?? []) as GuardEventRow[],
    others: otherPlayers ?? [],
    ips,
    nick,
    live: guardState([player.steam_id])[player.steam_id],
    marks,
    score: marks.reduce((a, m) => a + m.pts, 0),
    reviews,
    check: { totals, norm: checks.norm, signs, cards: totals?.maps ?? cards.length, moments: moments.slice(0, 12) },
    shots: await shotLinks((events ?? []) as GuardEventRow[]),
    reports,
  };
}

/** Бан ПК по отпечатку железа: все установки Guard на нём, и новые тоже (registerDevice) */
export async function banHardware(fingerprint: string, reason: string, by: string) {
  const { data } = await db().from("guard_devices").update({ banned: true, ban_reason: reason || "решение администратора" }).eq("fingerprint", fingerprint).select("id, player_id");
  for (const d of data ?? []) {
    forgetDevice(d.id);
    await guardEvent({ device: d.id, player: d.player_id, kind: "ban", detail: { reason, by } });
  }
  return (data ?? []).length;
}

export async function unbanHardware(fingerprint: string, by: string) {
  const { data } = await db().from("guard_devices").update({ banned: false, ban_reason: null }).eq("fingerprint", fingerprint).select("id, player_id");
  for (const d of data ?? []) {
    forgetDevice(d.id);
    await guardEvent({ device: d.id, player: d.player_id, kind: "unban", detail: { by } });
  }
  return (data ?? []).length;
}

/** Находка Guard словами для журнала: «site:x», «file:Загрузки\a.exe», «hash:…», «dll:…», «overlay:…» */
export function flagText(f: string): string {
  const i = f.indexOf(":");
  const kind = i > 0 ? f.slice(0, i) : f;
  const what = i > 0 ? f.slice(i + 1) : "";
  switch (kind) {
    case "site":
      return `недавно заходил на ${what}`;
    case "file":
      return `файл или папка ${what}`;
    case "hash":
      return `известный файл чита ${what}`;
    case "dll":
      return `неподписанная DLL в игре ${what}`;
    case "overlay":
      return `прозрачное окно поверх игры (${what})`;
    case "hidden":
      return `окно, скрытое от записи экрана (${what})`;
    case "tool":
      return `инструмент ${what}`;
    case "title":
      return `«читерский» заголовок окна (${what})`;
    case "mem":
      return `программа открыла память игры: ${what}`;
    case "bind":
      return `не тот ПК: ${what}`;
    case "admin":
      return `во время игры запущена неподписанная программа от администратора с доступом к памяти программ: ${what}`;
    case "exec":
      return what;
    case "vm":
      return `игра запущена в виртуальной машине (${what}) — чит может читать её память снаружи`;
    case "aim":
    case "inject":
    case "tamper":
      return what;
    case "kernel":
      return what;
    case "driver":
      return `загружен драйвер, через который читы получают доступ к ядру: ${what}`;
    case "hw":
      return `устройство для читов: ${what}`;
    case "remote":
      return `во время игры запущен удалённый доступ: ${what}`;
    case "gamefile":
      return `файл игры ${what} не такой, как у остальных игроков`;
    default:
      return f;
  }
}

/** Снимки окна игры из журнала — ссылки на час (хранилище закрытое) */
async function shotLinks(events: GuardEventRow[]) {
  const shots = events.filter((e) => e.kind === "shot" && typeof (e.detail as { path?: string }).path === "string").slice(0, 12);
  const out: { id: number; at: string; by: string | null; url: string }[] = [];
  for (const e of shots) {
    const d = e.detail as { path: string; by?: string };
    // хранилище закрытое (нужен ключ сайта) — снимок отдаёт сайт, только админам
    out.push({ id: e.id, at: e.created_at, by: d.by ?? null, url: `/api/admin/guard-shot?p=${encodeURIComponent(d.path)}` });
  }
  return out;
}

/** Публичный список: игроки, забаненные по разбору античита (последний вердикт — «бан», аккаунт всё ещё заблокирован) */
export async function publicBans(limit = 50): Promise<{ id: string; nickname: string; steam_id: string; avatar_url: string | null; at: string; reason: string | null }[]> {
  const { data } = await db()
    .from("guard_reviews")
    .select("player_id, verdict, note, created_at, player:players!guard_reviews_player_id_fkey(id, nickname, steam_id, avatar_url, is_banned)")
    .order("created_at", { ascending: false })
    .limit(2000);
  const seen = new Set<string>();
  const out: { id: string; nickname: string; steam_id: string; avatar_url: string | null; at: string; reason: string | null }[] = [];
  for (const r of (data ?? []) as unknown as { player_id: string; verdict: string; note: string | null; created_at: string; player: { id: string; nickname: string; steam_id: string; avatar_url: string | null; is_banned: boolean } | null }[]) {
    if (seen.has(r.player_id)) continue;
    seen.add(r.player_id);
    if (r.verdict === "ban" && r.player?.is_banned) out.push({ id: r.player.id, nickname: r.player.nickname, steam_id: r.player.steam_id, avatar_url: r.player.avatar_url, at: r.created_at, reason: r.note });
    if (out.length >= limit) break;
  }
  return out;
}

/** Состояние Guard словами */
export const GUARD_STATUS: Record<string, string> = {
  ok: "защита работает",
  offline: "не в сети",
  logged_out: "не вошёл в аккаунт",
  no_steam: "Steam не запущен",
  wrong_steam: "в Steam другой аккаунт",
  banned: "ПК заблокирован",
  outdated: "старая версия Guard",
  tampered: "Guard на ПК изменён — не пускаем 10 минут",
  insecure: "не включена требуемая защита Windows",
};

/** Строка журнала словами; me — чей это журнал (null — общая лента пульта) */
export function guardEventText(e: GuardEventRow, me: string | null, nick: Record<string, string>): { text: string; bad?: boolean } {
  const d = e.detail as Record<string, unknown>;
  // событие другого аккаунта на этом же ПК
  const other = me && e.player_id && e.player_id !== me ? (nick[e.player_id] ?? "другой аккаунт") : null;
  if (other && e.kind === "login") return { text: `На этом ПК в Guard вошёл аккаунт ${other}`, bad: true };
  if (other && e.kind === "logout") return { text: `Аккаунт ${other} вышел из Guard на этом ПК` };
  switch (e.kind) {
    case "unchecked":
      return { text: `Сайт не отвечал — сервер пустил без проверки Guard${d.reason ? ` (${d.reason})` : ""}` };
    case "rekey":
      return { text: "Ключ устройства перенесён в TPM (защищён от копирования на другой ПК)" };
    case "register":
      return { text: `Новый ПК: установил F16 Guard ${d.version ?? ""}${d.hwBanned ? " — на заблокированном ПК" : ""}`, bad: !!d.hwBanned };
    case "login":
      return { text: "Вошёл в Guard этим аккаунтом" };
    case "logout":
      return { text: "Вышел из аккаунта в Guard" };
    case "status":
      return { text: `Состояние: ${GUARD_STATUS[String(d.status)] ?? d.status}${d.version ? ` · версия ${d.version}` : ""}`, bad: d.status === "wrong_steam" || d.status === "banned" || d.status === "tampered" || d.status === "insecure" };
    case "ip":
      return { text: "Сменился адрес" };
    case "flag":
      return { text: `Находка проверки: ${(d.flags as string[] | undefined)?.map(flagText).join("; ") ?? ""}`, bad: true };
    case "kick":
      return { text: `Сервер отключил из матча: ${d.reason ?? ""}${d.server ? ` (${d.server})` : ""}`, bad: true };
    case "check":
      return { text: `Проверка демок (${d.maps ?? "?"} карт, последняя ${d.map ?? ""}): ${((d.signs as string[] | undefined) ?? []).map((k) => SIGN_LABEL[k as SignKey] ?? k).join(", ")}`, bad: ((d.signs as string[] | undefined) ?? []).length >= 2 };
    case "shot":
      return d.none ? { text: `Снимок не сделан: игра была не на переднем плане${d.by ? ` (${d.by})` : ""}` } : { text: `Снимок окна игры${d.by ? ` — ${d.by}` : ""}` };
    case "ban":
      return { text: `ПК заблокирован${d.by ? ` — ${d.by}` : ""}${d.reason ? `: ${d.reason}` : ""}`, bad: true };
    case "unban":
      return { text: `Бан ПК снят${d.by ? ` — ${d.by}` : ""}` };
    case "artifact": {
      const m = (d.meta ?? {}) as { name?: string; where?: string };
      return { text: `Файл на разбор: ${m.name ?? "?"} (${m.where ?? ""}) — Античит → Файлы` };
    }
    default:
      return { text: e.kind };
  }
}


/** Пульт «Античит», верх страницы: кто сейчас с Guard и лента — кто когда поставил, вошёл, что нашлось, кики, жалобы */
export async function guardActivity() {
  const live = guardLive();
  const [{ data: events }, { data: reports }, { data: livePlayers }] = await Promise.all([
    db().from("guard_events").select("id, device_id, player_id, steam_id, kind, detail, ip, created_at").not("kind", "in", "(ip,ai)").order("id", { ascending: false }).limit(60),
    db().from("guard_reports").select("id, reporter_id, player_id, lobby_code, round, note, created_at").order("id", { ascending: false }).limit(20),
    live.length ? db().from("players").select("id, nickname, steam_id, avatar_url").in("steam_id", live.map((l) => l.steam)) : Promise.resolve({ data: [] }),
  ]);
  const ids = [...new Set([...(events ?? []).map((e) => e.player_id), ...(reports ?? []).flatMap((r) => [r.reporter_id, r.player_id])].filter((x): x is string => !!x))];
  const { data: names } = ids.length ? await db().from("players").select("id, nickname").in("id", ids) : { data: [] };
  const nick = Object.fromEntries((names ?? []).map((n) => [n.id, n.nickname]));
  const bySteam = new Map((livePlayers ?? []).map((p) => [p.steam_id, p]));
  type Item = { at: string; player: string | null; nickname: string | null; text: string; bad: boolean; ip: string | null };
  const feed: Item[] = [
    ...((events ?? []) as GuardEventRow[])
      .filter((e) => {
        // в ленте — то, что важно: установка, вход, находки, кики, снимки, баны и плохие состояния; «Steam не запущен», «не вошёл» — нет
        if (e.kind === "logout") return false;
        if (e.kind === "status") return ["wrong_steam", "banned", "tampered", "outdated", "insecure"].includes(String((e.detail as { status?: string }).status));
        return true;
      })
      .map((e) => {
        const d = guardEventText(e, null, nick);
        const flags = (e.detail as { flags?: string[] }).flags ?? [];
        const info = e.kind === "flag" && flags.every((f) => f.startsWith("remote:"));
        return { at: e.created_at, player: e.player_id, nickname: e.player_id ? (nick[e.player_id] ?? null) : null, text: d.text, bad: !!d.bad && !info, ip: e.ip };
      }),
    ...(reports ?? []).map((r) => ({
      at: r.created_at,
      player: r.player_id,
      nickname: nick[r.player_id] ?? null,
      text: `Жалоба от ${nick[r.reporter_id] ?? "игрока"}: лобби ${r.lobby_code ?? "—"}${r.round ? `, раунд ${r.round}` : ""}${r.note ? ` — ${r.note}` : ""}`,
      bad: true,
      ip: null,
    })),
  ]
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 60);
  const now = live
    .map((l) => ({ ...l, player: bySteam.get(l.steam) ?? null }))
    .sort((a, b) => Number(a.status === "ok") - Number(b.status === "ok") || (a.player?.nickname ?? "").localeCompare(b.player?.nickname ?? ""));
  return { feed, now };
}

/** Последние снимки окна игры всех игроков (пульт «Античит»): ссылки на час, ник, когда, кто попросил */
export async function latestShots(limit = 48) {
  const { data } = await db().from("guard_events").select("id, device_id, player_id, steam_id, kind, detail, ip, created_at").eq("kind", "shot").order("id", { ascending: false }).limit(limit * 2);
  const rows = ((data ?? []) as GuardEventRow[]).filter((e) => typeof (e.detail as { path?: string }).path === "string").slice(0, limit);
  const links = await shotLinks(rows);
  const ids = [...new Set(rows.map((r) => r.player_id).filter((x): x is string => !!x))];
  const { data: names } = ids.length ? await db().from("players").select("id, nickname, steam_id, avatar_url").in("id", ids) : { data: [] };
  const who = new Map((names ?? []).map((n) => [n.id, n]));
  // по игрокам: у кого свежее снимок — тот выше
  const groups = new Map<string, { player: { id: string; nickname: string; steam_id: string; avatar_url: string | null } | null; shots: typeof links }>();
  for (const l of links) {
    const e = rows.find((r) => r.id === l.id)!;
    const key = e.player_id ?? `device:${e.device_id}`;
    const g = groups.get(key) ?? { player: e.player_id ? (who.get(e.player_id) ?? null) : null, shots: [] };
    g.shots.push(l);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/**
 * Проверка демок прислала новую карту: игрокам этой карты, у кого признаки за нормой клуба (от 3 проверенных карт),
 * — запись «check» в журнал античита. Новый набор признаков (не такой, как в прошлой записи) — запись и, если признаков
 * два и больше, сообщение админам. Так подозрительный игрок попадает в ленту и очередь сам.
 */
export async function noteCheckedMap(file: string) {
  checkCache = null;
  const checks = await checkSummary();
  const card = (await listChecks()).find((c) => c.file === file);
  if (!card) return;
  for (const p of card.players) {
    const t = checks.totals.find((x) => x.steamid === p.steamid);
    if (!t || t.maps < CHECK_MIN_MAPS) continue;
    const signs = flagsOf(t, checks.norm);
    if (!signs.length) continue;
    const { data: player } = await db().from("players").select("id").eq("steam_id", p.steamid).maybeSingle();
    if (!player) continue;
    const { data: last } = await db().from("guard_events").select("detail").eq("player_id", player.id).eq("kind", "check").order("id", { ascending: false }).limit(1).maybeSingle();
    const before = ((last?.detail as { signs?: string[] } | null)?.signs ?? []).slice().sort().join(",");
    if (before === signs.slice().sort().join(",")) continue;
    await guardEvent({ device: null, player: player.id, steam: p.steamid, kind: "check", detail: { signs, map: card.map, file, maps: t.maps } });
    if (signs.length >= 2) void guardAlert(player.id, p.steamid, "check", `Проверка демок (${t.maps} карт): ${signs.map((k) => SIGN_LABEL[k]).join(", ")}`);
  }
}

/**
 * Значок в публичном профиле: играет с F16 Guard и за 30 дней у него нет сильных находок и бана — «чисто».
 * Подозрения публично не показываем (это повод для разбора, а не приговор): есть находки — просто «F16 Guard».
 */
export async function guardBadge(playerId: string): Promise<"clean" | "guard" | null> {
  const { data: devs } = await db().from("guard_devices").select("id").eq("player_id", playerId).limit(5);
  if (!devs?.length) return null;
  const since = new Date(Date.now() - 30 * DAY).toISOString();
  const [{ data: flags }, { data: rev }] = await Promise.all([
    db().from("guard_events").select("detail").eq("player_id", playerId).eq("kind", "flag").gte("created_at", since).limit(200),
    db().from("guard_reviews").select("verdict").eq("player_id", playerId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (rev?.verdict === "ban") return null;
  const strong = (flags ?? []).some((e) => ((e.detail as { flags?: string[] }).flags ?? []).some((f) => STRONG.includes(f.split(":")[0]) && !/\(\d+ раз\)$/.test(f)));
  return strong && rev?.verdict !== "clean" ? "guard" : "clean";
}
