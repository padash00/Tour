"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { checkViewers, setCheckViewers } from "@/lib/checks";

/** Админ открывает игроку вкладку «Проверка» (по SteamID64 или ссылке на профиль сайта) */
export async function grantCheckAccess(formData: FormData) {
  const admin = await requireAdmin();
  const steamid = /\d{17}/.exec(String(formData.get("steamid") ?? ""))?.[0];
  if (!steamid) return;
  const list = await checkViewers();
  if (!list.includes(steamid)) {
    await setCheckViewers([...list, steamid], admin.id);
    await audit(admin.id, "check.grant", undefined, { steamid });
  }
  revalidatePath("/twenty");
}

export async function revokeCheckAccess(formData: FormData) {
  const admin = await requireAdmin();
  const steamid = String(formData.get("steamid") ?? "");
  const list = await checkViewers();
  if (list.includes(steamid)) {
    await setCheckViewers(list.filter((s) => s !== steamid), admin.id);
    await audit(admin.id, "check.revoke", undefined, { steamid });
  }
  revalidatePath("/twenty");
}
