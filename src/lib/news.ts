import "server-only";
import { tr } from "./i18n/core";
import { db } from "./supabase";

/** Лента «Что нового»: записи об обновлениях платформы (пульт → «Новости») */
export const NEWS_TAGS = {
  site: tr("Сайт"),
  guard: tr("Античит"),
  lobby: tr("Лобби"),
  tournaments: tr("Турниры"),
  mix: tr("Микс"),
} as const;
export type NewsTag = keyof typeof NEWS_TAGS;

export type NewsPost = { id: number; title: string; body: string; tag: NewsTag; images: string[]; published_at: string };

/** Опубликованные записи, новые сверху (с запасом на страницы — база отдаёт до 200 за раз) */
export async function listNews(limit = 60, tag?: NewsTag): Promise<NewsPost[]> {
  let q = db().from("news_posts").select("id, title, body, tag, images, published_at").lte("published_at", new Date().toISOString()).order("published_at", { ascending: false }).limit(limit);
  if (tag) q = q.eq("tag", tag);
  const { data } = await q;
  return (data ?? []) as NewsPost[];
}

/** Для пульта — все, включая запланированные */
export async function listNewsAdmin(): Promise<NewsPost[]> {
  const { data } = await db().from("news_posts").select("id, title, body, tag, images, published_at").order("published_at", { ascending: false }).limit(200);
  return (data ?? []) as NewsPost[];
}
