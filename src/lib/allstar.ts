import "server-only";
import { notify } from "./audit";
import { clipFromPayload, clipWeek, demoFileInfo, errorFromPayload, freeClipIds, isShowable, type ClipPatch } from "./allstar-core";
import { isPremium } from "./premium";
import { demoDownloadUrl, demoFileName, type AgentDemoFile } from "./demos";
import { siteOrigin } from "./origin";
import { getSetting } from "./settings";
import { db } from "./supabase";

/*
 * Хайлайты Allstar (allstar.gg). Карта доиграна → сайт отдаёт сервису ссылку на демо → сервис сам выбирает моменты,
 * рендерит клипы и сообщает о каждом на /api/allstar/webhook. Видео у себя не храним (условия сервиса): на сайте —
 * их плеер в окне. Ключи вводятся в «Настройках» сайта: ALLSTAR_API_KEY, ALLSTAR_WEBHOOK_AUTH, режим — ALLSTAR_MODE.
 */

const API = "https://prt.allstar.gg";
/** Не отправляем демо старше этого: при первом включении не тратим клипы на игры прошлых дней */
const FRESH_MS = 12 * 3600_000;
/** Сервис качает демо в несколько потоков, а раздача с серверного ПК ограничена — следующее демо отдаём с паузой */
const GAP_MS = 120_000;

export type AllstarMode = "bp" | "potg";

/** bp — каждому игроку его лучший момент (до 10 клипов с карты), potg — один лучший момент карты; null — выключено */
export async function allstarConfig(): Promise<{ key: string; mode: AllstarMode } | null> {
  const [key, mode] = await Promise.all([getSetting("ALLSTAR_API_KEY"), getSetting("ALLSTAR_MODE")]);
  const m = (mode ?? "").trim().toLowerCase();
  if (!key || (m !== "bp" && m !== "potg")) return null;
  return { key, mode: m };
}

type Owner = { lobby_game_id: string | null; match_id: string | null };

/** Чья это игра по номеру MatchZy */
async function ownerOf(matchzyId: number): Promise<Owner | null> {
  const { data: game } = await db().from("lobby_games").select("id").eq("matchzy_id", matchzyId).maybeSingle();
  if (game) return { lobby_game_id: game.id, match_id: null };
  const { data: match } = await db().from("matches").select("id").eq("matchzy_id", matchzyId).maybeSingle();
  return match ? { lobby_game_id: null, match_id: match.id } : null;
}

/** Фоновая задача: одно новое демо за проход уходит в Allstar */
/** Сверка со списком сервиса — не чаще раза в 10 минут: подбирает клипы, уведомления о которых не дошли */
async function reconcileTick() {
  if (!(await getSetting("ALLSTAR_API_KEY"))) return;
  const { data } = await db().from("app_settings").select("value").eq("key", "ALLSTAR_SYNC_AT").maybeSingle();
  if (data?.value && Date.now() - new Date(data.value).getTime() < 600_000) return;
  const at = new Date().toISOString();
  await db().from("app_settings").upsert({ key: "ALLSTAR_SYNC_AT", value: at, updated_at: at });
  await syncAllstarClips("1d");
}

export async function allstarTick() {
  await reconcileTick();
  const cfg = await allstarConfig();
  if (!cfg) return;
  const { data: listRow } = await db().from("app_settings").select("value").eq("key", "AGENT_DEMOS").maybeSingle();
  let files: AgentDemoFile[] = [];
  try {
    files = (JSON.parse(listRow?.value ?? "{}") as { files?: AgentDemoFile[] }).files ?? [];
  } catch {
    return;
  }
  const fresh = files.filter((f) => Date.now() - new Date(f.at).getTime() < FRESH_MS);
  if (!fresh.length) return;
  const { data: known } = await db().from("allstar_demos").select("file, created_at").in("file", fresh.map((f) => f.file));
  const { data: last } = await db().from("allstar_demos").select("created_at").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.created_at).getTime() < GAP_MS) return;
  const seen = new Set((known ?? []).map((k) => k.file));
  const next = fresh.filter((f) => !seen.has(f.file)).sort((a, b) => (a.at < b.at ? -1 : 1))[0];
  if (!next) return;

  const owner = await ownerOf(next.matchzy_id);
  const base = { file: next.file, matchzy_id: next.matchzy_id, map_number: next.map + 1, mode: cfg.mode, ...(owner ?? { lobby_game_id: null, match_id: null }) };
  // строка появляется до запроса: два прохода подряд не отправят одно демо дважды
  const { error: taken } = await db().from("allstar_demos").insert({ ...base, status: owner ? "sent" : "skipped", error: owner ? null : "матч не найден" });
  if (taken || !owner) return;
  const release = () => db().from("allstar_demos").delete().eq("file", next.file);
  const fail = (error: string) => db().from("allstar_demos").update({ status: "error", error: error.slice(0, 300) }).eq("file", next.file);

  const demoUrl = await demoDownloadUrl(next.matchzy_id, next.file, demoFileName(next.matchzy_id, next.map + 1, next.file.replace(/^.*_map\d+_|\.dem$/g, ""), 1, 1));
  if (!demoUrl) return void (await release());
  const webhookUrl = `${await siteOrigin()}/api/allstar/webhook`;
  const metadata = [{ key: "f16_file", value: next.file }];
  let res: Response;
  try {
    res = await fetch(`${API}/cs/clip/${cfg.mode}`, {
      method: "POST",
      headers: { "X-API-Key": cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify(cfg.mode === "bp" ? { demoUrl, users: [], webhookUrl, metadata } : { demoUrl, webhookUrl, metadata }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return void (await release()); // сеть — попробуем в следующий проход
  }
  const text = await res.text().catch(() => "");
  if (res.status === 204) return void (await db().from("allstar_demos").update({ status: "skipped", error: "клипы уже были" }).eq("file", next.file));
  // 429, сбой сервиса и «не смог проверить файл» (раздача занята другим демо) — временное, строку снимаем
  if (res.status === 429 || res.status >= 500 || (res.status === 400 && /filename|content-type/i.test(text))) return void (await release());
  if (!res.ok) return void (await fail(`HTTP ${res.status} ${text}`));
  let requestId: string | null = null;
  try {
    requestId = (JSON.parse(text) as { requestId?: string }).requestId ?? null;
  } catch {}
  await db().from("allstar_demos").update({ request_id: requestId }).eq("file", next.file);
}

/** Сохранить клип (из уведомления или из сверки). Игроку сообщаем один раз — когда клип можно смотреть */
export async function saveClip(patch: ClipPatch, opts: { quiet?: boolean } = {}) {
  let demo: { file: string; lobby_game_id: string | null; match_id: string | null; map_number: number } | null = null;
  for (const requestId of [patch.parent_request_id, patch.request_id]) {
    if (demo || !requestId) continue;
    demo = (await db().from("allstar_demos").select("file, lobby_game_id, match_id, map_number").eq("request_id", requestId).maybeSingle()).data;
  }
  // запроса в таблице нет (отправляли вручную) — игра находится по имени файла демо из наших данных клипа
  let owner: Owner | null = demo;
  let mapNumber = demo?.map_number ?? null;
  const info = demoFileInfo(patch.demo_file);
  if (!owner && info) {
    owner = await ownerOf(info.matchzyId);
    mapNumber = info.map + 1;
  }
  const { data: player } = patch.steam_id ? await db().from("players").select("id").eq("steam_id", patch.steam_id).maybeSingle() : { data: null };
  const { data: before } = await db().from("allstar_clips").select("notified_at, status").eq("id", patch.id).maybeSingle();
  const ready = patch.status === "Processed" || patch.status === "OnDemand";
  const first = ready && !before?.notified_at && !!player;
  // quiet — клип подтянут сверкой задним числом: в колокольчик и Telegram не пишем, плашка на сайте покажется сама
  const tell = first && !opts.quiet;
  const now = new Date().toISOString();
  const { error } = await db()
    .from("allstar_clips")
    .upsert({
      id: patch.id,
      request_id: patch.request_id,
      demo_file: demo?.file ?? null,
      lobby_game_id: owner?.lobby_game_id ?? null,
      match_id: owner?.match_id ?? null,
      map_number: mapNumber,
      steam_id: patch.steam_id,
      player_id: player?.id ?? null,
      status: patch.status,
      title: patch.title,
      clip_url: patch.clip_url,
      thumb_url: patch.thumb_url,
      snapshot_url: patch.snapshot_url,
      length_s: patch.length_s,
      round_number: patch.round_number,
      extra: patch.extra,
      updated_at: now,
      ...(patch.created_at ? { created_at: patch.created_at } : {}),
      ...(first ? { notified_at: now } : {}),
    });
  if (error) throw new Error("Не удалось сохранить клип", { cause: error });
  if (tell && player && patch.steam_id) {
    await notify([player.id], "Новый хайлайт матча", patch.title || undefined, `/players/${patch.steam_id}?tab=clips&clip=${patch.id}`);
  }
}

/** Уведомление сервиса. true — понято и учтено */
export async function onAllstarWebhook(body: unknown) {
  const failed = errorFromPayload(body);
  if (failed) {
    await db().from("allstar_demos").update({ status: "error", error: failed.message }).eq("request_id", failed.request_id);
    return true;
  }
  const clip = clipFromPayload(body);
  if (!clip) return false;
  await saveClip(clip);
  return true;
}

/** Сверка со списком сервиса: подтягивает клипы, уведомления о которых не дошли. Возвращает, сколько клипов учтено */
export async function syncAllstarClips(age = "3d") {
  const key = await getSetting("ALLSTAR_API_KEY");
  if (!key) return { ok: false as const, error: "Ключ Allstar не задан" };
  const res = await fetch(`${API}/cs/clips?age=${age}&limit=100&onDemand=1`, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res?.ok) return { ok: false as const, error: `Allstar ответил ${res?.status ?? "ошибкой сети"}` };
  const list = ((await res.json().catch(() => null)) as { data?: { clips?: unknown[] } } | null)?.data?.clips ?? [];
  let saved = 0;
  for (const raw of list) {
    const clip = clipFromPayload(raw);
    if (!clip) continue;
    // о клипе старше часа игрок уже не ждёт сообщения
    await saveClip(clip, { quiet: !!clip.created_at && Date.now() - new Date(clip.created_at).getTime() > 3600_000 });
    saved++;
  }
  return { ok: true as const, saved };
}

// ───────────────────────── показ

export type ClipView = {
  id: string;
  title: string;
  url: string;
  thumb: string | null;
  status: string;
  length: number | null;
  steamId: string | null;
  nickname: string | null;
  avatar: string | null;
  createdAt: string;
  /** страница игры, из которой клип */
  gameHref: string | null;
  map: string | null;
  /** закрыт: у владельца нет подписки и это не его бесплатный клип недели. Адрес видео тогда не отдаётся */
  locked: boolean;
};

type Row = {
  id: string;
  title: string;
  clip_url: string;
  thumb_url: string | null;
  status: string;
  length_s: number | null;
  steam_id: string | null;
  player_id: string | null;
  created_at: string;
  lobby_game_id: string | null;
  match_id: string | null;
  extra: unknown;
};
const COLUMNS = "id, title, clip_url, thumb_url, status, length_s, steam_id, player_id, created_at, lobby_game_id, match_id, extra";

async function toViews(rows: Row[]): Promise<ClipView[]> {
  const ids = [...new Set(rows.map((r) => r.player_id).filter((x): x is string => !!x))];
  const { data: players } = ids.length ? await db().from("players").select("id, nickname, avatar_url, premium_until").in("id", ids) : { data: [] };
  const byId = new Map((players ?? []).map((p) => [p.id, p]));
  // игроки без подписки: открыт только первый клип недели, поэтому смотрим все их клипы с начала самой ранней недели
  const noSub = ids.filter((id) => !isPremium(byId.get(id)?.premium_until));
  const shown = rows.filter((r) => r.player_id && noSub.includes(r.player_id));
  let free = new Set<string>();
  if (shown.length) {
    const firstWeek = Math.min(...shown.map((r) => clipWeek(r.created_at)));
    const since = new Date(firstWeek * 7 * 86_400_000 + 4 * 86_400_000 - 5 * 3_600_000).toISOString();
    const { data: all } = await db().from("allstar_clips").select("id, player_id, status, created_at").in("player_id", noSub).gte("created_at", since).limit(5000);
    free = freeClipIds(all ?? []);
  }
  const isLocked = (r: Row) => !!r.player_id && noSub.includes(r.player_id) && !free.has(r.id);
  return rows
    .filter((r) => isShowable(r.status))
    .map((r) => {
      const p = r.player_id ? byId.get(r.player_id) : null;
      const extra = Array.isArray(r.extra) ? (r.extra as { key?: string; value?: string }[]) : [];
      return {
        id: r.id,
        title: r.title,
        url: isLocked(r) ? "" : r.clip_url,
        thumb: r.thumb_url,
        status: r.status,
        length: r.length_s == null ? null : Number(r.length_s),
        steamId: r.steam_id,
        nickname: p?.nickname ?? null,
        avatar: p?.avatar_url ?? null,
        createdAt: r.created_at,
        gameHref: r.lobby_game_id ? `/lobbies/games/${r.lobby_game_id}` : r.match_id ? `/matches/${r.match_id}` : null,
        map: extra.find((e) => e.key === "Map")?.value ?? null,
        locked: isLocked(r),
      };
    });
}

/** До применения миграции таблицы нет — тогда просто пусто, страница не падает */
const rowsOrEmpty = async (q: PromiseLike<{ data: unknown; error: unknown }>) => {
  const { data, error } = await q;
  return error ? [] : ((data ?? []) as Row[]);
};

export async function clipsOfPlayer(playerId: string, limit = 60) {
  return toViews(await rowsOrEmpty(db().from("allstar_clips").select(COLUMNS).eq("player_id", playerId).order("created_at", { ascending: false }).limit(limit)));
}

export async function clipsOfGame(owner: { lobbyGameId?: string; matchId?: string }) {
  const q = db().from("allstar_clips").select(COLUMNS).order("created_at", { ascending: true }).limit(60);
  return toViews(await rowsOrEmpty(owner.lobbyGameId ? q.eq("lobby_game_id", owner.lobbyGameId) : q.eq("match_id", owner.matchId ?? "")));
}

/** Свежий готовый клип, о котором игрок ещё не знает, — для плашки в углу */
export async function unseenClip(playerId: string): Promise<ClipView | null> {
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const rows = await rowsOrEmpty(
    db().from("allstar_clips").select(COLUMNS).eq("player_id", playerId).eq("status", "Processed").is("seen_at", null).gte("created_at", since).order("created_at", { ascending: false }).limit(1),
  );
  return (await toViews(rows))[0] ?? null;
}

/** Игрок закрыл плашку или открыл клип: больше о своих готовых клипах не напоминаем */
export async function markClipsSeen(playerId: string) {
  await db().from("allstar_clips").update({ seen_at: new Date().toISOString() }).eq("player_id", playerId).is("seen_at", null);
}
