import type { Metadata } from "next";
import Link from "next/link";
import { Bell } from "lucide-react";
import { requirePlayer } from "@/lib/auth";
import { db } from "@/lib/supabase";
import type { Notification } from "@/lib/types";
import { MarkAllReadButton } from "@/components/notifications/actions";
import { NotificationFeed } from "@/components/public/notification-feed";
import { Container, EmptyState, Meta, PageTitle, cn } from "@/components/ds";
import { getT } from "@/lib/i18n/server";
import { newUi } from "@/lib/ui-version-server";
import { redirect } from "next/navigation";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Уведомления"), robots: { index: false } };
}

const PAGE = 30;

export default async function NotificationsPage(props: PageProps<"/notifications">) {
  const t = await getT();
  const player = await requirePlayer("/notifications");
  // в новой версии отдельной страницы нет: ссылки из Telegram и меню открывают панель колокольчика
  if (await newUi()) redirect("/?notifications=1");
  const sp = await props.searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const { count: unread } = await db().from("notifications").select("id", { count: "exact", head: true }).eq("player_id", player.id).is("read_at", null);
  // есть непрочитанные — по умолчанию открываем их; ?f=all — все
  const filter = sp.f === "all" ? "all" : sp.f === "unread" || (unread ?? 0) > 0 ? "unread" : "all";

  let q = db()
    .from("notifications")
    .select("*", { count: "exact" })
    .eq("player_id", player.id)
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE, page * PAGE - 1);
  if (filter === "unread") q = q.is("read_at", null);
  const { data, count } = await q;
  const items = (data ?? []) as Notification[];
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE));
  const pageHref = (p: number) => `/notifications?f=${filter}${p > 1 ? `&page=${p}` : ""}`;
  const tabs = [
    { key: "unread", label: t("Непрочитанные"), n: unread ?? 0 },
    { key: "all", label: t("Все"), n: null },
  ];

  return (
    <Container className="pt-8 sm:pt-10">
      <div className="max-w-[820px]">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <PageTitle>{t("Уведомления")}</PageTitle>
            <Meta className="mt-1 block">{unread ? t("Непрочитанных: {n}", { n: unread }) : t("Всё прочитано")}</Meta>
          </div>
          {(unread ?? 0) > 0 && <MarkAllReadButton />}
        </header>

        <nav aria-label={t("Фильтр уведомлений")} className="mt-6 flex gap-1 border-b border-line-subtle">
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              href={`/notifications?f=${tab.key}`}
              aria-current={filter === tab.key ? "page" : undefined}
              className={cn(
                "-mb-px inline-flex h-11 items-center gap-2 border-b-2 px-3 text-[14px] font-medium transition-colors",
                filter === tab.key ? "border-accent text-fg" : "border-transparent text-fg-3 hover:text-fg",
              )}
            >
              {tab.label}
              {tab.n ? <span className="num rounded-chip bg-accent-dim px-1.5 text-micro text-accent">{tab.n}</span> : null}
            </Link>
          ))}
        </nav>

        <div className="mt-8">
          {items.length === 0 ? (
            <EmptyState
              icon={<Bell />}
              title={filter === "unread" ? t("Всё прочитано") : t("Уведомлений пока нет")}
              text={
                filter === "unread"
                  ? t("Новые уведомления появятся здесь и на колокольчике в шапке.")
                  : t("Здесь появятся приглашения в команду, решения по заявкам, вето и готовность сервера.")
              }
              action={
                filter === "unread" ? (
                  <Link href="/notifications?f=all" className="text-[14px] font-medium text-accent hover:text-accent-strong">
                    {t("Показать все →")}
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <NotificationFeed items={items} now={new Date()} />
          )}

          {pages > 1 && (
            <nav aria-label={t("Страницы")} className="mt-10 flex flex-wrap items-center justify-center gap-1.5">
              {page > 1 && (
                <Link href={pageHref(page - 1)} className="grid h-10 place-items-center rounded-control px-3 text-[14px] text-fg-3 hover:bg-ink/[0.04] hover:text-fg">
                  {t("← Назад")}
                </Link>
              )}
              {Array.from({ length: pages }, (_, i) => i + 1).map((p) => (
                <Link
                  key={p}
                  href={pageHref(p)}
                  aria-current={p === page ? "page" : undefined}
                  className={cn("num grid size-10 place-items-center rounded-control text-[14px]", p === page ? "border border-line-strong bg-ink/[0.06] text-fg" : "text-fg-3 hover:bg-ink/[0.04] hover:text-fg")}
                >
                  {p}
                </Link>
              ))}
              {page < pages && (
                <Link href={pageHref(page + 1)} className="grid h-10 place-items-center rounded-control px-3 text-[14px] text-fg-3 hover:bg-ink/[0.04] hover:text-fg">
                  {t("Дальше →")}
                </Link>
              )}
            </nav>
          )}
        </div>
      </div>
    </Container>
  );
}
