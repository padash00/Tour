"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";
import { afterChange, canCreate, canManage, loadGather, publishGather, refreshPost, setEntryLevel } from "@/lib/gather";
import { isLevel } from "@/lib/gather-core";
import { db } from "@/lib/supabase";
import type { ActionResult } from "@/components/forms";
import type { Player } from "@/lib/types";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

async function manager(gatherId: number) {
  const player = await getCurrentPlayer();
  const g = Number.isInteger(gatherId) ? await loadGather(gatherId) : null;
  if (!player || !g || !canManage(g.row, player)) return null;
  return { player, g };
}

/** Игрок платформы по нику (точное совпадение без учёта регистра) */
async function playerByNick(nick: string): Promise<Player | "many" | null> {
  const { data } = await db().from("players").select("*").ilike("nickname", nick.replace(/[%_\\]/g, (c) => `\\${c}`)).limit(3);
  if (!data?.length) return null;
  return data.length > 1 ? "many" : (data[0] as Player);
}

/** Новый сбор: создаёт организатор (или администратор), бот сразу публикует пост со списком */
export async function createGather(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const player = await getCurrentPlayer();
  if (!canCreate(player)) return { error: "Создавать сборы могут организаторы — право выдаёт администратор" };
  const title = str(fd, "title").slice(0, 80);
  const perLevel = Number(str(fd, "per_level") || "8");
  const fee = Number(str(fd, "fee") || "0");
  if (title.length < 3) return { error: "Введите название, например «Свободная 40-ка, четверг»" };
  if (!Number.isInteger(perLevel) || perLevel < 1 || perLevel > 16) return { error: "Мест на уровень — от 1 до 16" };
  if (!Number.isInteger(fee) || fee < 0 || fee > 1_000_000) return { error: "Взнос — целое число тенге" };
  const { data, error } = await db()
    .from("gathers")
    .insert({ title, starts_text: str(fd, "starts_text").slice(0, 60), organizer_id: player!.id, fee, pay_note: str(fd, "pay_note").slice(0, 200), per_level: perLevel })
    .select("id")
    .single();
  if (error || !data) return { error: "Не удалось создать сбор" };
  await audit(player!.id, "gather.create", { type: "gather", id: String(data.id) }, { title });
  const problem = await publishGather(data.id);
  revalidatePath("/sbor");
  if (problem) return { error: `Сбор создан, но пост не опубликован: ${problem}` };
  redirect(`/sbor/${data.id}`);
}

/** Опубликовать пост заново (если прошлый удалили или чат сменили) */
export async function republishGather(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const ctx = await manager(Number(str(fd, "gather")));
  if (!ctx) return { error: "Нет доступа к этому сбору" };
  const problem = await publishGather(ctx.g.row.id);
  revalidatePath(`/sbor/${ctx.g.row.id}`);
  return problem ? { error: problem } : { success: "Пост опубликован" };
}

export async function setGatherStatus(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const ctx = await manager(Number(str(fd, "gather")));
  if (!ctx) return { error: "Нет доступа к этому сбору" };
  const status = str(fd, "status");
  if (!["open", "locked", "closed"].includes(status)) return { error: "Неизвестное состояние" };
  await db().from("gathers").update({ status, updated_at: new Date().toISOString() }).eq("id", ctx.g.row.id);
  await refreshPost(ctx.g.row.id);
  await audit(ctx.player.id, "gather.status", { type: "gather", id: String(ctx.g.row.id) }, { status });
  revalidatePath(`/sbor/${ctx.g.row.id}`);
  revalidatePath("/sbor");
  return { success: status === "open" ? "Запись открыта" : status === "locked" ? "Запись закрыта" : "Сбор завершён" };
}

/** Правка строки списка: уровень, основа/резерв, галочки, удаление */
export async function entryAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const ctx = await manager(Number(str(fd, "gather")));
  if (!ctx) return { error: "Нет доступа к этому сбору" };
  const { g, player } = ctx;
  const entry = g.entries.find((e) => e.id === Number(str(fd, "entry")));
  if (!entry) return { error: "Игрока уже нет в списке — обновите страницу" };
  const op = str(fd, "op");
  const upd = (patch: { confirmed?: boolean; paid?: boolean; sort_at?: string }) => db().from("gather_entries").update(patch).eq("id", entry.id);
  if (op.startsWith("level:")) {
    const level = op.slice(6);
    if (!isLevel(level)) return { error: "Неизвестный уровень" };
    await setEntryLevel(entry.id, level, player);
  } else if (op === "main") {
    // в основу: встаёт первым в своём уровне, последний из основы уходит в резерв
    const first = g.entries.filter((e) => e.level === entry.level).map((e) => e.sort_at).sort()[0];
    await upd({ sort_at: new Date(new Date(first ?? Date.now()).getTime() - 1000).toISOString() });
    await afterChange(g.row.id, g.layout);
  } else if (op === "reserve") {
    await upd({ sort_at: new Date().toISOString() });
    await afterChange(g.row.id, g.layout);
  } else if (op === "paid") {
    await upd(entry.paid ? { paid: false } : { paid: true, confirmed: true });
    await refreshPost(g.row.id);
  } else if (op === "confirmed") {
    await upd({ confirmed: !entry.confirmed });
    await refreshPost(g.row.id);
  } else if (op === "remove") {
    await db().from("gather_entries").delete().eq("id", entry.id);
    await afterChange(g.row.id, g.layout);
  } else return { error: "Выберите действие" };
  revalidatePath(`/sbor/${g.row.id}`);
  return { success: "Готово" };
}

/** Привязать строку «не привязан» к профилю платформы — организатор знает игрока в лицо */
export async function linkEntry(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const ctx = await manager(Number(str(fd, "gather")));
  if (!ctx) return { error: "Нет доступа к этому сбору" };
  const { g } = ctx;
  const entry = g.entries.find((e) => e.id === Number(str(fd, "entry")));
  if (!entry) return { error: "Игрока уже нет в списке — обновите страницу" };
  const found = await playerByNick(str(fd, "nick"));
  if (!found) return { error: "Игрока с таким ником на платформе нет" };
  if (found === "many") return { error: "Таких ников несколько — уточните у администратора" };
  if (g.entries.some((e) => e.player_id === found.id && e.id !== entry.id)) return { error: `${found.nickname} уже есть в этом списке` };
  const level = entry.level ?? (isLevel(found.mix_level) ? found.mix_level : null);
  await db().from("gather_entries").update({ player_id: found.id, level }).eq("id", entry.id);
  await afterChange(g.row.id, g.layout);
  await audit(ctx.player.id, "gather.link", { type: "gather", id: String(g.row.id) }, { entry: entry.id, player: found.id });
  revalidatePath(`/sbor/${g.row.id}`);
  return { success: `Строка привязана к профилю ${found.nickname}` };
}

/** Вписать игрока вручную: по нику платформы, а если такого нет — просто именем */
export async function addManual(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const ctx = await manager(Number(str(fd, "gather")));
  if (!ctx) return { error: "Нет доступа к этому сбору" };
  const { g, player } = ctx;
  if (g.row.status === "closed") return { error: "Сбор завершён" };
  const name = str(fd, "name").slice(0, 40);
  const level = str(fd, "level");
  if (name.length < 2) return { error: "Введите ник" };
  if (!isLevel(level)) return { error: "Выберите уровень" };
  const found = await playerByNick(name);
  if (found === "many") return { error: "Таких ников на платформе несколько — уточните" };
  if (found && g.entries.some((e) => e.player_id === found.id)) return { error: `${found.nickname} уже есть в списке` };
  const { error } = await db().from("gather_entries").insert({ gather_id: g.row.id, tg_name: name, player_id: found?.id ?? null, level, added_by: player.id });
  if (error) return { error: "Не удалось добавить" };
  if (found && (!found.mix_level || isAdmin(player))) await db().from("players").update({ mix_level: level }).eq("id", found.id);
  await afterChange(g.row.id, g.layout);
  revalidatePath(`/sbor/${g.row.id}`);
  return { success: found ? `${found.nickname} добавлен` : `${name} добавлен без профиля — привяжите, когда появится на платформе` };
}

/** Администратор выдаёт или снимает право «организатор» */
export async function setOrganizer(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const admin = await getCurrentPlayer();
  if (!isAdmin(admin)) return { error: "Только администратор" };
  const found = await playerByNick(str(fd, "nick"));
  if (!found) return { error: "Игрока с таким ником на платформе нет" };
  if (found === "many") return { error: "Таких ников несколько" };
  const on = str(fd, "on") === "1";
  await db().from("players").update({ is_organizer: on }).eq("id", found.id);
  await audit(admin!.id, "gather.organizer", { type: "player", id: found.id }, { on });
  revalidatePath("/sbor");
  return { success: on ? `${found.nickname} — организатор` : `${found.nickname} больше не организатор` };
}
