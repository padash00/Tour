"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { NEWS_TAGS } from "@/lib/news";
import { db } from "@/lib/supabase";

const TAGS = Object.keys(NEWS_TAGS);

/** Пульт → «Новости»: новая запись или правка (id) */
export async function saveNewsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/news");
  const id = Number(formData.get("id") ?? 0);
  const title = String(formData.get("title") ?? "").trim().slice(0, 160);
  const body = String(formData.get("body") ?? "").trim().slice(0, 6000);
  const tag = String(formData.get("tag") ?? "site");
  const when = String(formData.get("published_at") ?? "").trim();
  if (!title || !body) return { error: "Нужны заголовок и текст" };
  if (!TAGS.includes(tag)) return { error: "Неизвестная тема" };
  // дата и время по Алматы (UTC+5); пусто — сейчас
  const published_at = when ? new Date(`${when}:00+05:00`).toISOString() : new Date().toISOString();
  if (Number.isNaN(Date.parse(published_at))) return { error: "Неверная дата" };
  const images = String(formData.get("images") ?? "")
    .split(/\s+/)
    .filter((u) => /^(https:\/\/|\/news\/)[^\s"'<>]+$/.test(u))
    .slice(0, 6);
  const row = { title, body, tag, images, published_at };
  const { error } = id > 0 ? await db().from("news_posts").update(row).eq("id", id) : await db().from("news_posts").insert({ ...row, created_by: admin.id });
  if (error) return { error: "Не сохранилось" };
  await audit(admin.id, id > 0 ? "news.edit" : "news.add", { type: "news", id: String(id || title).slice(0, 40) });
  revalidatePath("/news");
  revalidatePath("/admin/news");
  return { success: id > 0 ? "Запись обновлена" : "Опубликовано" };
}

export async function deleteNewsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/news");
  const id = Number(formData.get("id") ?? 0);
  if (!(id > 0)) return { error: "Нет такой записи" };
  await db().from("news_posts").delete().eq("id", id);
  await audit(admin.id, "news.delete", { type: "news", id: String(id) });
  revalidatePath("/news");
  revalidatePath("/admin/news");
  return { success: "Удалено" };
}
