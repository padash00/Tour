import Link from "next/link";
import { Bell, ChevronRight, CircleCheck, Clapperboard, LineChart, Server, ShieldCheck, Swords, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { Notification } from "@/lib/types";
import { cn } from "@/components/ds";
import { UnreadNotificationLink } from "@/components/notifications/actions";
import { getT } from "@/lib/i18n/server";
import { intlLocale, type T } from "@/lib/i18n/core";
import { mapName } from "@/lib/format";

/*
 * Уведомления — строками (не карточками). У строки: иконка, заголовок, контекст, время, действие, прочитано или нет.
 * Цвет — по смыслу, а не по срочности: сервер готов — зелёный (можно подключаться), вето — акцент (ваше действие),
 * check-in — внимание, команда / заявки / решения — нейтрально. Срочное отличается весом: обводка иконки.
 */

const tz = "Asia/Almaty";
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { timeZone: tz });
const time = (iso: string, t: T) => new Date(iso).toLocaleTimeString(intlLocale(t.lang), { timeZone: tz, hour: "2-digit", minute: "2-digit" });

function dayLabel(iso: string, now: Date, t: T) {
  const k = dayKey(iso);
  if (k === dayKey(now.toISOString())) return t("Сегодня");
  if (k === dayKey(new Date(now.getTime() - 86_400_000).toISOString())) return t("Вчера");
  return new Date(iso).toLocaleDateString(intlLocale(t.lang), { timeZone: tz, day: "numeric", month: "long" });
}

type Kind = "clip" | "analysis" | "server" | "veto" | "check" | "team" | "admin" | "other";

/** Тип уведомления по тексту — для иконки и цвета */
function kind(n: Notification): Kind {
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

const TONE_ICON = {
  ok: "bg-ok-dim text-ok border-ok/30",
  accent: "bg-accent-dim text-accent border-accent/30",
  warn: "bg-warn-dim text-warn border-warn/30",
  neutral: "bg-ink/[0.05] text-fg-2 border-line",
  premium: "bg-premium/[0.12] text-premium border-premium/30",
};

const KIND: Record<Kind, { icon: ReactNode; tone: keyof typeof TONE_ICON; urgent?: boolean; action?: string }> = {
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
const lines = (body: string) => body.split("\n").map((x) => x.trim()).filter(Boolean);

/** «…на mirage готов» → «…на Mirage готов»: в старых уведомлениях карта записана кодом */
const title = (n: Notification) => n.title.replace(/ на ((?:de|cs|ar)_)?([a-z0-9_]+) готов$/, (_, p, m) => ` на ${mapName(`${p ?? "de_"}${m}`)} готов`);

export async function NotificationItem({ n, compact }: { n: Notification; compact?: boolean }) {
  const t = await getT();
  const unread = !n.read_at;
  const k = KIND[kind(n)];
  const inner = (
    <div className={cn("flex items-start gap-3", compact ? "py-3" : "px-4 py-3.5 sm:px-5")}>
      <span
        className={cn(
          "mt-0.5 grid size-9 shrink-0 place-items-center rounded-control border [&>svg]:size-[18px]",
          TONE_ICON[k.tone],
          unread ? k.urgent && "ring-2 ring-current/20" : "opacity-70",
        )}
        aria-hidden
      >
        {k.icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[15px] leading-snug", unread ? "font-bold text-fg" : "font-semibold text-fg")}>{title(n)}</div>
        {n.body && (compact || lines(n.body).length < 2) && <div className={cn("mt-0.5 text-meta leading-relaxed text-fg-2", compact && "line-clamp-2")}>{n.body}</div>}
        {n.body && !compact && lines(n.body).length >= 2 && (
          <ul className="mt-1.5 space-y-1">
            {lines(n.body).map((line, i) => {
              const cut = line.indexOf(": ");
              const label = cut > 0 && cut < 28 ? line.slice(0, cut) : null;
              return (
                <li key={i} className="flex gap-2 text-meta leading-relaxed text-fg-2">
                  <span className={cn("mt-[0.55em] size-1.5 shrink-0 rounded-full", label === "Главное исправить" ? "bg-warn" : label === "Лучший момент" ? "bg-ok" : "bg-fg-4")} aria-hidden />
                  <span>
                    {label && <span className="font-semibold text-fg">{label}: </span>}
                    {label ? line.slice(cut + 2) : line}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {k.action && n.link && !compact && <div className={cn("mt-2 inline-flex items-center gap-1 text-[13px] font-semibold", k.tone === "premium" ? "text-premium" : "text-accent")}>{t(k.action)}<ChevronRight className="size-3.5" aria-hidden /></div>}
      </div>
      <div className="flex shrink-0 items-center gap-2 pt-0.5">
        <span className="num text-micro text-fg-3">{time(n.created_at, t)}</span>
        {unread && <span className="size-2 rounded-full bg-accent" aria-label={t("Не прочитано")} />}
        {n.link && !compact && <ChevronRight className="size-4 text-fg-4" aria-hidden />}
      </div>
    </div>
  );
  const cls = cn(
    "block",
    !compact && unread && "bg-accent/[0.03]",
    n.link && "transition-colors duration-[var(--dur-hover)] hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60",
  );
  if (n.link && unread) {
    // переход отмечает это уведомление прочитанным и сразу обновляет колокольчик
    return (
      <UnreadNotificationLink id={n.id} href={n.link} className={cls}>
        {inner}
      </UnreadNotificationLink>
    );
  }
  return n.link ? (
    <Link href={n.link} className={cls}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/** Полная лента: группы по дням, в группе — список строк с разделителями */
export async function NotificationFeed({ items, now }: { items: Notification[]; now: Date }) {
  const t = await getT();
  const groups: { label: string; items: Notification[] }[] = [];
  for (const n of items) {
    const label = dayLabel(n.created_at, now, t);
    const g = groups.at(-1);
    if (g && g.label === label) g.items.push(n);
    else groups.push({ label, items: [n] });
  }
  return (
    <div className="space-y-8">
      {groups.map((g) => (
        <section key={g.label} aria-label={g.label}>
          <h2 className="mb-3 text-meta font-medium text-fg-2">{g.label}</h2>
          <div className="divide-y divide-line-subtle overflow-hidden rounded-surface border border-line-subtle bg-surface">
            {g.items.map((n) => (
              <NotificationItem key={n.id} n={n} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
