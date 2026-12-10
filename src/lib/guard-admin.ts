import "server-only";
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

export type GuardPlayerRow = {
  player: { id: string; nickname: string; steam_id: string; avatar_url: string | null };
  devices: number;
  lastSeen: string | null;
  online: boolean;
  status: string;
  /** чем подозрителен: пусто — ничем */
  marks: string[];
};

const DAY = 86_400_000;

/** Все игроки, хоть раз входившие в Guard, с метками подозрительного */
export async function guardOverview(): Promise<{ rows: GuardPlayerRow[]; devices: number; online: number }> {
  const [{ data: devices }, { data: events }] = await Promise.all([
    db().from("guard_devices").select("id, fingerprint, version, banned, ban_reason, created_at, last_seen_at, last_steam_id, player_id"),
    db().from("guard_events").select("device_id, player_id, kind, detail, created_at").gte("created_at", new Date(Date.now() - 90 * DAY).toISOString()).limit(20000),
  ]);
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
  const playerIds = [...new Set([...devicePlayers.values()].flatMap((s) => [...s]))];
  const { data: players } = playerIds.length ? await db().from("players").select("id, nickname, steam_id, avatar_url").in("id", playerIds) : { data: [] };
  const live = guardState((players ?? []).map((p) => p.steam_id));
  const rows: GuardPlayerRow[] = (players ?? []).map((p) => {
    const myDevices = [...devicePlayers].filter(([, s]) => s.has(p.id)).map(([d]) => byId.get(d)).filter((d): d is GuardDeviceRow => !!d);
    const mine = evs.filter((e) => e.player_id === p.id);
    const marks: string[] = [];
    const shared = new Set(myDevices.flatMap((d) => (d.fingerprint ? [...(fpPlayers.get(d.fingerprint) ?? [])] : [])).filter((x) => x !== p.id));
    if (shared.size) marks.push(`ПК общий ещё с ${shared.size} акк.`);
    if (myDevices.some((d) => d.banned)) marks.push("ПК заблокирован");
    const flags = mine.filter((e) => e.kind === "flag").length;
    if (flags) marks.push(`находки проверок: ${flags}`);
    const kicks = mine.filter((e) => e.kind === "kick").length;
    if (kicks) marks.push(`кики сервером: ${kicks}`);
    if (mine.some((e) => e.kind === "status" && (e.detail as { status?: string }).status === "wrong_steam")) marks.push("в Steam был другой аккаунт");
    const l = live[p.steam_id];
    const lastSeen = myDevices.map((d) => d.last_seen_at).filter(Boolean).sort().at(-1) ?? null;
    return { player: p, devices: myDevices.length, lastSeen, online: !!l && l.reason !== "offline", status: l?.reason ?? "offline", marks };
  });
  rows.sort((a, b) => b.marks.length - a.marks.length || Number(b.online) - Number(a.online) || (b.lastSeen ?? "").localeCompare(a.lastSeen ?? ""));
  return { rows, devices: devs.length, online: rows.filter((r) => r.online).length };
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
  return { player, devices: devs, events: (events ?? []) as GuardEventRow[], others: otherPlayers ?? [], ips, nick, live: guardState([player.steam_id])[player.steam_id] };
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
    default:
      return f;
  }
}
