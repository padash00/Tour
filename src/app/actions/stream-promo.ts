"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { saveStreamPromo } from "@/lib/stream-promo";

const line = (v: FormDataEntryValue | null, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Пульт → Настройки → Трансляция: объявление и спонсор в плашках всех стримеров */
export async function streamPromoAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/settings");
  const news = line(formData.get("news"), 120);
  const name = line(formData.get("sponsorName"), 30);
  const text = line(formData.get("sponsorText"), 80);
  await saveStreamPromo({ news, sponsor: name ? { name, text } : null }, admin.id);
  await audit(admin.id, "stream.promo", { type: "setting", id: "STREAM_PROMO" }, { news, sponsor: name });
  revalidatePath("/admin/settings");
  return { success: "Сохранено: плашки стримеров обновятся в течение минуты" };
}
