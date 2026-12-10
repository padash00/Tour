"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { banHardware, unbanHardware } from "@/lib/guard-admin";
import { forgetRules, normalizeRule } from "@/lib/guard-rules";
import { db } from "@/lib/supabase";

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

const KINDS = ["domain", "file", "hash"] as const;

/** Пульт → «Античит» → «Что ищет Guard»: добавить сайт, имя файла или SHA-256. Guard получит со следующей отметкой */
export async function guardRuleAddAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const kind = String(formData.get("kind") ?? "") as (typeof KINDS)[number];
  if (!KINDS.includes(kind)) return { error: "Неизвестный вид" };
  const value = normalizeRule(kind, String(formData.get("value") ?? ""));
  if (!value) return { error: kind === "domain" ? "Нужен адрес сайта, например cheat.example" : kind === "file" ? "Нужна часть имени от 4 букв" : "Нужна SHA-256: 64 знака 0–9 a–f" };
  const note = String(formData.get("note") ?? "").trim().slice(0, 200) || null;
  const { error } = await db().from("guard_rules").upsert({ kind, value, note }, { onConflict: "kind,value" });
  if (error) return { error: "Не сохранилось" };
  forgetRules();
  await audit(admin.id, "guard.rule.add", { type: "guard_rule", id: `${kind}:${value}`.slice(0, 80) }, { note });
  revalidatePath("/admin/guard/rules");
  return { success: "Добавлено — Guard получит в течение минуты" };
}

export async function guardRuleDeleteAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { error: "Нет такой строки" };
  const { data } = await db().from("guard_rules").delete().eq("id", id).select("kind, value").maybeSingle();
  forgetRules();
  if (data) await audit(admin.id, "guard.rule.delete", { type: "guard_rule", id: `${data.kind}:${data.value}`.slice(0, 80) });
  revalidatePath("/admin/guard/rules");
  return { success: "Убрано" };
}
