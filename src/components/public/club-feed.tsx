import Link from "next/link";
import { Award, Clapperboard, Flame, Medal } from "lucide-react";
import { Avatar, cn } from "@/components/ds";
import type { FeedItem } from "@/lib/club-feed";
import { feedText } from "@/lib/club-feed-text";
import { intlLocale, type T } from "@/lib/i18n/core";

const TZ = "Asia/Almaty";

/** «сегодня 21:40», «вчера», «3 дек.» — лента живёт несколько дней, год не нужен */
function when(iso: string, t: T, now = Date.now()) {
  const day = (ts: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(ts));
  const time = new Intl.DateTimeFormat(intlLocale(t.lang), { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(iso));
  const d = day(Date.parse(iso));
  if (d === day(now)) return t("сегодня {time}", { time });
  if (d === day(now - 86_400_000)) return t("вчера {time}", { time });
  return new Intl.DateTimeFormat(intlLocale(t.lang), { day: "numeric", month: "short", timeZone: TZ }).format(new Date(iso));
}

export function FeedIcon({ kind, tier, className }: { kind: FeedItem["kind"]; tier: FeedItem["tier"]; className?: string }) {
  const cls = cn("size-4 shrink-0", className);
  if (kind === "clip") return <Clapperboard className={cn(cls, "text-premium")} aria-hidden />;
  if (kind === "record") return <Medal className={cn(cls, "text-gold")} aria-hidden />;
  if (kind === "achievement") return <Award className={cn(cls, tier === "gold" ? "text-gold" : tier === "silver" ? "text-fg-2" : "text-warn")} aria-hidden />;
  return <Flame className={cn(cls, "text-live")} aria-hidden />;
}

/** Лента клуба на главной: кто чем отличился за последние дни. Нажатие — игра, профиль или хайлайт */
export function ClubFeed({ items, t, limit = 8 }: { items: FeedItem[]; t: T; limit?: number }) {
  if (!items.length) return null;
  return (
    <section className="ds-card rounded-surface border border-line-subtle bg-surface p-5" aria-label={t("Лента клуба")}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[17px] font-extrabold text-fg">{t("Лента клуба")}</h2>
        <span className="text-meta text-fg-3">{t("что было за последние дни")}</span>
      </div>
      <div className="mt-3 grid gap-x-6 md:grid-cols-2">
        {items.slice(0, limit).map((x) => (
          <Link key={x.key} href={x.href} className="group flex items-center gap-3 border-b border-line-subtle py-2.5">
            <Avatar src={x.avatar_url} name={x.nickname} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[14.5px] font-bold text-fg group-hover:text-accent">{x.nickname}</span>
                <FeedIcon kind={x.kind} tier={x.tier} />
              </span>
              <span className="block truncate text-[13.5px] text-fg-2">{feedText(x, t)}</span>
            </span>
            <span className="num shrink-0 text-micro text-fg-3">{when(x.at, t)}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
