"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";
import { addManualEntry, afterChange, applyEntryOp, canCreate, canManage, createAndPublish, loadGather, playerByNick, publishGather, setStatus } from "@/lib/gather";
import { isLevel } from "@/lib/gather-core";
import { db } from "@/lib/supabase";
import type { ActionResult } from "@/components/forms";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

async function manager(gatherId: number) {
  const player = await getCurrentPlayer();
  const g = Number.isInteger(gatherId) ? await loadGather(gatherId) : null;
  if (!player || !g || !canManage(g.row, player)) return null;
  return { player, g };
}

/** Новый сбор: создаёт организатор (или администратор), бот сразу публикует пост со списком */
export async function createGather(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const player = await getCurrentPlayer();
  if (!canCreate(player)) return { error: "Создавать сборы могут организаторы — право выдаёт администратор" };
  const r = await createAndPublish(player!, { title: str(fd, "title"), starts_text: str(fd, "starts_text"), fee: Number(str(fd, "fee") || "0"), pay_note: str(fd, "pay_note"), per_level: Number(str(fd, "per_level") || "8") });
  if (r.error || !r.id) return { error: r.error ?? "Не удалось создать сбор" };
  const data = { id: r.id };
  const problem = r.problem;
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
  await setStatus(ctx.g, status as "open" | "locked" | "closed", ctx.player);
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
  if (!(await applyEntryOp(g, entry, str(fd, "op"), player))) return { error: "Выберите действие" };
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
  const level = str(fd, "level");
  if (!isLevel(level)) return { error: "Выберите уровень" };
  const r = await addManualEntry(g, str(fd, "name"), level, player);
  revalidatePath(`/sbor/${g.row.id}`);
  return r;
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
