"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { banHardware, unbanHardware } from "@/lib/guard-admin";

/** Пульт → «Античит»: заблокировать ПК по отпечатку железа (новые установки Guard на нём тоже в бане) */
export async function guardBanAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const fp = String(formData.get("fingerprint") ?? "");
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200);
  if (!/^[0-9a-f]{64}$/.test(fp)) return { error: "Неизвестный ПК" };
  const n = await banHardware(fp, reason, admin.nickname);
  await audit(admin.id, "guard.ban", { type: "guard_hw", id: fp.slice(0, 12) }, { reason });
  revalidatePath("/admin/guard", "layout");
  return { success: `ПК заблокирован (установок Guard: ${n})` };
}

export async function guardUnbanAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const fp = String(formData.get("fingerprint") ?? "");
  if (!/^[0-9a-f]{64}$/.test(fp)) return { error: "Неизвестный ПК" };
  await unbanHardware(fp, admin.nickname);
  await audit(admin.id, "guard.unban", { type: "guard_hw", id: fp.slice(0, 12) });
  revalidatePath("/admin/guard", "layout");
  return { success: "Бан ПК снят" };
}
