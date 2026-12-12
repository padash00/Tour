"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { GUARD_SETTINGS, SECURITY_KEYS, forgetGuardSettings, guardSettings, requestShot, setAllow } from "@/lib/guard";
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

const KINDS = ["domain", "file", "hash", "device"] as const;

/** Пульт → «Античит» → «Что ищет Guard»: добавить сайт, имя файла или SHA-256. Guard получит со следующей отметкой */
export async function guardRuleAddAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const kind = String(formData.get("kind") ?? "") as (typeof KINDS)[number];
  if (!KINDS.includes(kind)) return { error: "Неизвестный вид" };
  const value = normalizeRule(kind, String(formData.get("value") ?? ""));
  if (!value)
    return {
      error:
        kind === "domain" ? "Нужен адрес сайта, например cheat.example" : kind === "file" ? "Нужна часть имени от 4 букв" : kind === "device" ? "Нужен ИД оборудования, например USB\\VID_1234&PID_5678" : "Нужна SHA-256: 64 знака 0–9 a–f",
    };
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

const VERDICTS = ["clean", "watch", "ban"] as const;

/** Разбор (как Overwatch): вердикт по игроку. «Бан» блокирует все его ПК по железу */
export async function guardReviewAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const playerId = String(formData.get("player") ?? "");
  const verdict = String(formData.get("verdict") ?? "") as (typeof VERDICTS)[number];
  const note = String(formData.get("note") ?? "").trim().slice(0, 300) || null;
  if (!/^[0-9a-f-]{36}$/.test(playerId) || !VERDICTS.includes(verdict)) return { error: "Неверный вердикт" };
  if (verdict === "ban" && !note) return { error: "Для бана нужна причина — её увидит игрок" };
  const { error } = await db().from("guard_reviews").insert({ player_id: playerId, verdict, note, by_id: admin.id });
  if (error) return { error: "Не сохранилось" };
  let banned = 0;
  if (verdict === "ban") {
    // железо — только ПК, на которых игрок сейчас вошёл в Guard, и не общие (клубные): если на этом железе бывало
    // 3+ аккаунта, бан по железу задел бы всех, кто садится за этот ПК
    const { data: devs } = await db().from("guard_devices").select("id, fingerprint").eq("player_id", playerId);
    for (const fp of new Set((devs ?? []).map((d) => d.fingerprint).filter((x): x is string => !!x))) {
      const { data: same } = await db().from("guard_devices").select("id").eq("fingerprint", fp).limit(50);
      const ids = (same ?? []).map((d) => d.id);
      const { data: logins } = ids.length ? await db().from("guard_events").select("player_id").in("device_id", ids).eq("kind", "login").limit(200) : { data: [] };
      const accounts = new Set((logins ?? []).map((l) => l.player_id).filter(Boolean));
      if (accounts.size >= 3) continue;
      banned += await banHardware(fp, note!, admin.nickname);
    }
    // и сам аккаунт — как «Заблокирован» в пульте «Игроки»
    await db().from("players").update({ is_banned: true }).eq("id", playerId);
  }
  await audit(admin.id, `guard.review.${verdict}`, { type: "player", id: playerId }, { note, banned });
  revalidatePath("/admin/guard", "layout");
  return { success: verdict === "ban" ? `Аккаунт заблокирован, ПК с Guard — ${banned}` : verdict === "clean" ? "Отмечен как чистый" : "Под наблюдением" };
}

/** Попросить снимок окна игры с ПК игрока: Guard пришлёт со следующей отметкой, если игра запущена и на переднем плане */
export async function guardShotAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const device = String(formData.get("device") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(device)) return { error: "Неизвестный ПК" };
  if ((await guardSettings()).shots === "off") return { error: "Снимки выключены: Античит → Настройки" };
  requestShot(device, admin.nickname);
  await audit(admin.id, "guard.shot", { type: "guard_device", id: device });
  return { success: "Попросил снимок — придёт в журнал через 10–20 секунд, если игра на переднем плане" };
}

/** Решение по апелляции: снять бан (аккаунт и ПК игрока) или оставить с ответом. Игроку — уведомление */
export async function guardAppealDecideAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const id = Number(formData.get("id"));
  const accept = formData.get("decision") === "accept";
  const answer = String(formData.get("answer") ?? "");
  if (!Number.isInteger(id) || id <= 0) return { error: "Нет такой апелляции" };
  const { decideAppeal } = await import("@/lib/guard-appeals");
  const r = await decideAppeal(id, admin, accept, answer);
  if ("error" in r) return { error: r.error };
  const { notify } = await import("@/lib/audit");
  await notify([r.player], accept ? "Бан снят по апелляции" : "Апелляция отклонена", answer.trim() || (accept ? "Можно снова играть с F16 Guard" : undefined), "/guard#appeal").catch(() => {});
  await audit(admin.id, accept ? "guard.appeal.accept" : "guard.appeal.reject", { type: "guard_appeal", id: String(id) }, { player: r.player, answer: answer.slice(0, 300) });
  revalidatePath("/admin/guard", "layout");
  return { success: accept ? "Бан снят, игрок получил уведомление" : "Бан оставлен, игрок получил ответ" };
}

/** ИИ-разбор файла по кнопке в пульте (из кэша, если уже разобран; «Ещё раз» — заново) */
export async function guardAiAnalyzeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const sha = String(formData.get("sha") ?? "");
  const force = formData.get("force") === "1";
  const { analyzeArtifact } = await import("@/lib/guard-ai");
  const r = await analyzeArtifact(sha, admin.nickname, { force });
  await audit(admin.id, "guard.ai", { type: "guard_artifact", id: sha.slice(0, 16) }, { status: r?.status ?? "none", cost: r?.cost_usd ?? 0 });
  revalidatePath("/admin/guard", "layout");
  if (!r) return { error: "Нет описания этого файла" };
  if (r.status === "ok") return { success: `Готово${r.cost_usd ? ` · $${r.cost_usd.toFixed(4)}` : " (из кэша)"}` };
  return { error: r.error ?? "Не получилось" };
}

/** Настройки античита: Telegram админам, снимки окна игры */
export async function guardSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const tg = formData.get("tg") === "on" ? "on" : "off";
  const shotsRaw = String(formData.get("shots") ?? "off");
  const shots = shotsRaw === "request" || shotsRaw === "random" ? shotsRaw : "off";
  const require = SECURITY_KEYS.filter((k) => formData.get(`req_${k}`) === "on").join(",");
  const lobby = formData.get("lobby") === "on" ? "on" : "off";
  const lobbyStrict = formData.get("lobby_strict") === "on" ? "on" : "off";
  const aiAuto = formData.get("ai_auto") === "on" ? "on" : "off";
  const now = new Date().toISOString();
  await db().from("app_settings").upsert([
    { key: GUARD_SETTINGS.tg, value: tg, updated_by: admin.id, updated_at: now },
    { key: GUARD_SETTINGS.shots, value: shots, updated_by: admin.id, updated_at: now },
    { key: GUARD_SETTINGS.require, value: require, updated_by: admin.id, updated_at: now },
    { key: GUARD_SETTINGS.lobby, value: lobby, updated_by: admin.id, updated_at: now },
    { key: GUARD_SETTINGS.lobbyStrict, value: lobbyStrict, updated_by: admin.id, updated_at: now },
    { key: "GUARD_AI_AUTO", value: aiAuto, updated_by: admin.id, updated_at: now },
  ]);
  forgetGuardSettings();
  await audit(admin.id, "guard.settings", undefined, { tg, shots, require, lobby, lobbyStrict, aiAuto });
  revalidatePath("/admin/guard/settings");
  return { success: "Сохранено" };
}

/** «Пускать как с Guard» до 6 утра (Алматы) — для клуба, где Guard не видит Steam; или снять отметку */
export async function guardAllowAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin("/admin/guard");
  const steam = String(formData.get("steam") ?? "");
  if (!/^7656\d{13}$/.test(steam)) return { error: "Неизвестный игрок" };
  const on = formData.get("on") === "1";
  let until: Date | null = null;
  if (on) {
    // ближайшие 06:00 по Алматы (UTC+5)
    const now = new Date();
    until = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 1, 0, 0));
    if (until <= now) until = new Date(until.getTime() + 86_400_000);
  }
  await setAllow(steam, until);
  await audit(admin.id, on ? "guard.allow" : "guard.allow.off", { type: "player", id: steam });
  revalidatePath("/admin/guard", "layout");
  return { success: on ? "Пускаем как с Guard до 6 утра" : "Отметка снята" };
}
