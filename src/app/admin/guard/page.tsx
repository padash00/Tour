import type { Metadata } from "next";
import Link from "next/link";
import { AdminHeader, ADMIN_CARD, Dot, Metric, TableBox } from "@/components/admin/control";
import { Avatar, EmptyState } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { QUEUE_SCORE, VERDICT, guardOverview } from "@/lib/guard-admin";

export const metadata: Metadata = { title: "Античит — F16 Control" };
export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  ok: "защита работает",
  offline: "не в сети",
  logged_out: "не вошёл",
  no_steam: "Steam не запущен",
  wrong_steam: "в Steam другой аккаунт",
  banned: "ПК заблокирован",
  outdated: "старая версия",
  tampered: "Guard изменён",
};

/** Пульт → «Античит»: игроки с F16 Guard, сначала подозрительные */

/** Пульт → «Античит»: игроки с Guard и те, кого проверка демок вывела за норму клуба. Сначала — очередь на разбор */
export default async function AdminGuardPage(props: PageProps<"/admin/guard">) {
  await requireAdmin("/admin/guard");
  const sp = await props.searchParams;
  const f = sp.f === "queue" || sp.f === "sus" ? sp.f : "all";
  const { rows, devices, online, queue } = await guardOverview();
  const sus = rows.filter((r) => r.score > 0);
  const list = f === "queue" ? rows.filter((r) => r.queue) : f === "sus" ? sus : rows;
  return (
    <div className="space-y-6">
      <AdminHeader
        title="Античит"
        description="F16 Guard у игроков и проверка демок в одном месте: счёт подозрительности, очередь на разбор, журнал каждого игрока. Цифры — повод посмотреть, решение принимает человек."
      />
      <div className={`${ADMIN_CARD} grid grid-cols-2 gap-6 p-5 sm:grid-cols-4`}>
        <Metric label="На разбор" value={queue} tone={queue ? "danger" : undefined} />
        <Metric label="Guard в сети" value={online} tone={online ? "ok" : undefined} />
        <Metric label="Компьютеров с Guard" value={devices} />
        <Metric label="С подозрениями" value={sus.length} tone={sus.length ? "warn" : undefined} />
      </div>
      <div className="flex flex-wrap gap-2">
        {[
          { href: "/admin/guard?f=queue", label: "На разбор", n: queue, on: f === "queue" },
          { href: "/admin/guard?f=sus", label: "С подозрениями", n: sus.length, on: f === "sus" },
          { href: "/admin/guard", label: "Все", n: rows.length, on: f === "all" },
        ].map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={`inline-flex h-11 items-center gap-2 rounded-control px-5 text-[15px] font-semibold transition ${t.on ? "bg-accent text-accent-ink" : "bg-surface text-fg-2 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] hover:bg-surface-2"}`}
          >
            {t.label} <span className="num opacity-70">{t.n}</span>
          </Link>
        ))}
        <Link
          href="/admin/guard/settings"
          className="ml-auto inline-flex h-11 items-center rounded-control bg-surface px-5 text-[15px] font-semibold text-fg-2 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] transition hover:bg-surface-2"
        >
          Настройки
        </Link>
        <Link
          href="/admin/guard/rules"
          className="inline-flex h-11 items-center rounded-control bg-surface px-5 text-[15px] font-semibold text-fg-2 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] transition hover:bg-surface-2"
        >
          Что ищет Guard
        </Link>
      </div>
      {list.length === 0 ? (
        <EmptyState compact title={f === "queue" ? "Разбирать нечего" : f === "sus" ? "Подозрительных нет" : "Пока никого нет"} />
      ) : (
        <TableBox minWidth={1040} maxHeight={760}>
          <thead>
            <tr>
              <th>Игрок</th>
              <th className="text-right">Счёт</th>
              <th>Подозрительное</th>
              <th>Вердикт</th>
              <th>Guard сейчас</th>
              <th className="text-right">ПК</th>
              <th className="text-right" />
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.player.id}>
                <td>
                  <Link href={`/admin/guard/${r.player.id}`} className="flex items-center gap-2.5 text-fg hover:text-accent">
                    <Avatar src={r.player.avatar_url} name={r.player.nickname} size={24} />
                    <span className="font-medium">{r.player.nickname}</span>
                    {r.queue && <span className="rounded-control bg-danger px-1.5 py-0.5 text-[12px] font-bold text-white">на разбор</span>}
                  </Link>
                </td>
                <td className={`num text-right text-[16px] font-bold ${r.score >= QUEUE_SCORE ? "text-danger" : r.score ? "text-warn" : "text-fg-3"}`}>{r.score}</td>
                <td>
                  {r.marks.length ? (
                    <span className="flex flex-wrap gap-1.5">
                      {r.marks.map((m) => (
                        <span key={m.text} className="rounded-control bg-danger/10 px-2 py-0.5 text-[13px] font-semibold text-danger">
                          {m.text}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-fg-3">—</span>
                  )}
                </td>
                <td className="text-[14px]">
                  {r.review ? (
                    <span className="inline-flex items-center gap-2" title={r.review.note ?? undefined}>
                      <Dot tone={VERDICT[r.review.verdict].tone} />
                      {VERDICT[r.review.verdict].text}
                      <span className="text-fg-3">{formatDateTime(r.review.at)}</span>
                    </span>
                  ) : (
                    <span className="text-fg-3">—</span>
                  )}
                </td>
                <td>
                  <span className="inline-flex items-center gap-2 text-[14px]">
                    <Dot tone={r.status === "ok" ? "ok" : r.online ? "warn" : "muted"} />
                    {r.devices ? (STATUS[r.status] ?? r.status) : "Guard не ставил"}
                  </span>
                </td>
                <td className="num text-right">{r.devices}</td>
                <td className="text-right">
                  <Link href={`/admin/guard/${r.player.id}`} className="px-2 text-[14px] font-semibold text-accent hover:underline">
                    {r.queue ? "Разобрать" : "Журнал"}
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
    </div>
  );
}
