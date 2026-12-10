import "server-only";
import { KIND_ORDER, SIGN_LABEL, clubNorm, momentText, flagsOf, getCheck, listChecks, totalsOf, type SignKey } from "./checks";
import { ANALYSIS_BUCKET } from "./analysis";
import { forgetDevice, guardEvent, guardState } from "./guard";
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

export type GuardMark = { text: string; pts: number };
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
const STRONG = ["tamper", "mem", "inject", "aim", "gamefile", "hw"];

/** Счёт подозрительности по журналу Guard и проверке демок. Цифры — повод посмотреть, а не приговор */
export function scoreOf(input: {
  events: Pick<GuardEventRow, "kind" | "detail">[];
  sharedWith: number;
  checkSigns: SignKey[];
  /** сколько разных игроков пожаловались */
  reporters?: number;
}): GuardMark[] {
  const marks: GuardMark[] = [];
  const flags = new Set<string>();
  for (const e of input.events) if (e.kind === "flag") for (const f of ((e.detail as { flags?: string[] }).flags ?? [])) flags.add(f);
  const strong = [...flags].filter((f) => STRONG.includes(f.split(":")[0]));
  const weak = [...flags].filter((f) => !STRONG.includes(f.split(":")[0]));
  if (strong.length) marks.push({ text: `сильные находки Guard: ${strong.length}`, pts: Math.min(15, 5 * strong.length) });
  if (weak.length) marks.push({ text: `находки Guard: ${weak.length}`, pts: Math.min(8, 2 * weak.length) });
  if (input.checkSigns.length) marks.push({ text: `проверка демок: ${input.checkSigns.map((k) => SIGN_LABEL[k]).join(", ")}`, pts: 3 * input.checkSigns.length });
  if (input.reporters) marks.push({ text: `жалобы игроков: ${input.reporters}`, pts: Math.min(4, input.reporters) });
  const kicks = input.events.filter((e) => e.kind === "kick").length;
  if (kicks) marks.push({ text: `кики сервером: ${kicks}`, pts: Math.min(3, kicks) });
  if (input.sharedWith) marks.push({ text: `ПК общий ещё с ${input.sharedWith} акк.`, pts: 2 });
  if (input.events.some((e) => e.kind === "status" && (e.detail as { status?: string }).status === "wrong_steam")) marks.push({ text: "в Steam был другой аккаунт", pts: 1 });
  return marks;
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
  const { data } = await db().from("guard_reviews").select("player_id, verdict, note, created_at, by:players!guard_reviews_by_id_fkey(nickname)").in("player_id", playerIds).order("created_at", { ascending: false }).limit(5000);
  for (const r of (data ?? []) as unknown as { player_id: string; verdict: GuardReview["verdict"]; note: string | null; created_at: string; by: { nickname: string } | null }[])
    if (!out.has(r.player_id)) out.set(r.player_id, { verdict: r.verdict, note: r.note, by: r.by?.nickname ?? null, at: r.created_at });
  return out;
}

/** Все игроки с Guard и все, кого проверка демок вывела за норму клуба, — со счётом подозрительности и очередью разбора */
export async function guardOverview(): Promise<{ rows: GuardPlayerRow[]; devices: number; online: number; queue: number }> {
  const [{ data: devices }, { data: events }, checks, { data: reports }] = await Promise.all([
    db().from("guard_devices").select("id, fingerprint, version, banned, ban_reason, created_at, last_seen_at, last_steam_id, player_id"),
    db().from("guard_events").select("device_id, player_id, kind, detail, created_at").gte("created_at", new Date(Date.now() - 90 * DAY).toISOString()).limit(20000),
    checkSummary(),
    db().from("guard_reports").select("reporter_id, player_id, created_at").gte("created_at", new Date(Date.now() - 90 * DAY).toISOString()).limit(5000),
  ]);
  // жалобы: разные игроки на каждого
  const reported = new Map<string, { who: Set<string>; last: string }>();
  for (const r of reports ?? []) {
    const x = reported.get(r.player_id) ?? { who: new Set<string>(), last: "" };
    x.who.add(r.reporter_id);
    if (r.created_at > x.last) x.last = r.created_at;
    reported.set(r.player_id, x);
  }
  const devs = (devices ?? []) as GuardDeviceRow[];
  const evs = (events ?? []) as Pick<GuardEventRow, "device_id" | "player_id" | "kind" | "detail" | "created_at">[];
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
    const f = flagsOf(t, checks.norm);
    if (f.length) signs.set(t.steamid, f);
  }
  const playerIds = [...new Set([...[...devicePlayers.values()].flatMap((s) => [...s]), ...reported.keys()])];
  const [byIdRes, bySteamRes] = await Promise.all([
    playerIds.length ? db().from("players").select("id, nickname, steam_id, avatar_url").in("id", playerIds) : { data: [] },
    signs.size ? db().from("players").select("id, nickname, steam_id, avatar_url").in("steam_id", [...signs.keys()]) : { data: [] },
  ]);
  const players = [...new Map([...(byIdRes.data ?? []), ...(bySteamRes.data ?? [])].map((p) => [p.id, p])).values()];
  const live = guardState(players.map((p) => p.steam_id));
  const reviews = await latestReviews(players.map((p) => p.id));
  const rows: GuardPlayerRow[] = players.map((p) => {
    const myDevices = [...devicePlayers].filter(([, s]) => s.has(p.id)).map(([d]) => byId.get(d)).filter((d): d is GuardDeviceRow => !!d);
    const mine = evs.filter((e) => e.player_id === p.id);
    const shared = new Set(myDevices.flatMap((d) => (d.fingerprint ? [...(fpPlayers.get(d.fingerprint) ?? [])] : [])).filter((x) => x !== p.id));
    const rep = reported.get(p.id);
    const marks = scoreOf({ events: mine, sharedWith: shared.size, checkSigns: signs.get(p.steam_id) ?? [], reporters: rep?.who.size ?? 0 });
    if (myDevices.some((d) => d.banned)) marks.unshift({ text: "ПК заблокирован", pts: 0 });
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
    check: { totals, norm: checks.norm, signs, cards: cards.length, moments: moments.slice(0, 12) },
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
    case "aim":
    case "inject":
    case "tamper":
      return what;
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
    const { data } = await db().storage.from(ANALYSIS_BUCKET).createSignedUrl(d.path, 3600);
    if (data?.signedUrl) out.push({ id: e.id, at: e.created_at, by: d.by ?? null, url: data.signedUrl });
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
