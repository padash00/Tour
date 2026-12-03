import "server-only";
import { db } from "./supabase";
import { sniffImage } from "./data";

/** Загрузка аватара игрока в хранилище avatars. Тексты ошибок — ключи перевода */
export async function uploadAvatar(playerId: string, file: File | null): Promise<{ url: string } | { error: string }> {
  if (!file || file.size === 0) return { error: "Выберите картинку" };
  if (file.size > 1024 * 1024) return { error: "Аватар — не больше 1 МБ" };
  // тип определяем по содержимому файла, а не по заявленному браузером
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) return { error: "Аватар — PNG, JPG или WEBP" };
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const path = `${playerId}/${Date.now()}.${ext}`;
  const { error } = await db().storage.from("avatars").upload(path, bytes, { contentType: type, upsert: true });
  if (error) return { error: "Не удалось загрузить аватар" };
  return { url: db().storage.from("avatars").getPublicUrl(path).data.publicUrl };
}
