import { Bell, CircleCheck, Clapperboard, LineChart, Server, ShieldCheck, Swords, Users } from "lucide-react";
import type { ReactNode } from "react";
import { mapName } from "@/lib/format";
import type { Notification } from "@/lib/types";

/* Иконка, цвет и текст уведомления — общие для ленты (страница) и панели колокольчика. */

export type Kind = "clip" | "analysis" | "server" | "veto" | "check" | "team" | "admin" | "other";

/** Тип уведомления по тексту — для иконки и цвета */
export function kindOf(n: Notification): Kind {
  // хайлайт и разбор узнаём по ссылке: в их тексте есть «команда» и «карта», по словам они путались с командными
  if (n.link?.includes("clip=")) return "clip";
  if (n.link?.startsWith("/analysis/")) return "analysis";
  const t = `${n.title} ${n.body ?? ""}`.toLowerCase();
  if (t.includes("сервер")) return "server";
  if (t.includes("вето") || t.includes("карт")) return "veto";
  if (t.includes("check-in")) return "check";
  if (t.includes("команд") || t.includes("приглаш") || t.includes("капитан")) return "team";
  if (t.includes("заявк") || t.includes("спор") || t.includes("решени")) return "admin";
  return "other";
}

export const TONE_ICON = {
  ok: "bg-ok-dim text-ok border-ok/30",
  accent: "bg-accent-dim text-accent border-accent/30",
  warn: "bg-warn-dim text-warn border-warn/30",
  neutral: "bg-ink/[0.05] text-fg-2 border-line",
  premium: "bg-premium/[0.12] text-premium border-premium/30",
};

export const KIND: Record<Kind, { icon: ReactNode; tone: keyof typeof TONE_ICON; urgent?: boolean; action?: string }> = {
  clip: { icon: <Clapperboard />, tone: "premium", action: "Смотреть" },
  analysis: { icon: <LineChart />, tone: "accent", action: "Открыть разбор" },
  server: { icon: <Server />, tone: "ok", urgent: true },
  veto: { icon: <Swords />, tone: "accent", urgent: true },
  check: { icon: <CircleCheck />, tone: "warn" },
  team: { icon: <Users />, tone: "neutral" },
  admin: { icon: <ShieldCheck />, tone: "neutral" },
  other: { icon: <Bell />, tone: "neutral" },
};

/** Строки текста: разбор игры приходит несколькими предложениями — показываем списком, а не сплошным абзацем */
export const linesOf = (body: string) => body.split("\n").map((x) => x.trim()).filter(Boolean);

/** «…на mirage готов» → «…на Mirage готов»: в старых уведомлениях карта записана кодом */
export const titleOf = (n: Notification) => n.title.replace(/ на ((?:de|cs|ar)_)?([a-z0-9_]+) готов$/, (_, p, m) => ` на ${mapName(`${p ?? "de_"}${m}`)} готов`);
