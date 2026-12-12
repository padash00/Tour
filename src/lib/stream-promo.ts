import "server-only";
import { db } from "./supabase";

/*
 * Строка в плашках стримеров: «Играй со мной» (не отключается), объявление и спонсор из пульта.
 * Хранится в app_settings.STREAM_PROMO одной строкой JSON; плашки читают её с метаданными раз в минуту.
 */

export type StreamPromo = { news: string; sponsor: { name: string; text: string } | null };
const KEY = "STREAM_PROMO";
let cache: { at: number; v: StreamPromo } | null = null;

export async function getStreamPromo(): Promise<StreamPromo> {
  if (cache && Date.now() - cache.at < 30_000) return cache.v;
  const { data } = await db().from("app_settings").select("value").eq("key", KEY).maybeSingle();
  let v: StreamPromo = { news: "", sponsor: null };
  try {
    const j = JSON.parse(String(data?.value ?? "{}")) as Partial<StreamPromo>;
    v = {
      news: typeof j.news === "string" ? j.news.slice(0, 120) : "",
      sponsor: j.sponsor && typeof j.sponsor.name === "string" && j.sponsor.name ? { name: j.sponsor.name.slice(0, 30), text: String(j.sponsor.text ?? "").slice(0, 80) } : null,
    };
  } catch {
    // пусто или испорчено — только «Играй со мной»
  }
  cache = { at: Date.now(), v };
  return v;
}

export async function saveStreamPromo(v: StreamPromo, adminId: string) {
  await db().from("app_settings").upsert({ key: KEY, value: JSON.stringify(v), updated_by: adminId, updated_at: new Date().toISOString() }).throwOnError();
  cache = null;
}
