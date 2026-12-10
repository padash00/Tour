import type { Metadata } from "next";
import Link from "next/link";
import { AdminHeader, ADMIN_CARD, Dot, Metric, TableBox } from "@/components/admin/control";
import { Avatar, EmptyState } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { guardOverview } from "@/lib/guard-admin";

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
};

/** Пульт → «Античит»: игроки с F16 Guard, сначала подозрительные */
export default async function AdminGuardPage(props: PageProps<"/admin/guard">) {
  await requireAdmin("/admin/guard");
  const sp = await props.searchParams;
  const only = sp.f === "sus";
  const { rows, devices, online } = await guardOverview();
  const sus = rows.filter((r) => r.marks.length > 0);
  const list = only ? sus : rows;
  return (
    <div className="space-y-6">
      <AdminHeader title="Античит" description="F16 Guard у игроков: кто сейчас под защитой, их компьютеры и журнал. Сначала — подозрительные." />
      <div className={`${ADMIN_CARD} grid grid-cols-2 gap-6 p-5 sm:grid-cols-4`}>
        <Metric label="Guard в сети" value={online} tone={online ? "ok" : undefined} />
        <Metric label="Игроков с Guard" value={rows.length} />
        <Metric label="Компьютеров" value={devices} />
        <Metric label="Подозрительных" value={sus.length} tone={sus.length ? "danger" : undefined} />
      </div>
      <div className="flex flex-wrap gap-2">
        {[
          { href: "/admin/guard", label: "Все", n: rows.length, on: !only },
          { href: "/admin/guard?f=sus", label: "Только подозрительные", n: sus.length, on: only },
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
          href="/admin/guard/rules"
          className="ml-auto inline-flex h-11 items-center rounded-control bg-surface px-5 text-[15px] font-semibold text-fg-2 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] transition hover:bg-surface-2"
        >
          Что ищет Guard
        </Link>
      </div>
      {list.length === 0 ? (
        <EmptyState compact title={only ? "Подозрительных нет" : "Пока никто не входил в F16 Guard"} />
      ) : (
        <TableBox minWidth={980} maxHeight={760}>
          <thead>
            <tr>
              <th>Игрок</th>
              <th>Сейчас</th>
              <th className="text-right">ПК</th>
              <th>Был в сети</th>
              <th>Подозрительное</th>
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
                  </Link>
                </td>
                <td>
                  <span className="inline-flex items-center gap-2 text-[14px]">
                    <Dot tone={r.status === "ok" ? "ok" : r.online ? "warn" : "muted"} />
                    {STATUS[r.status] ?? r.status}
                  </span>
                </td>
                <td className="num text-right">{r.devices}</td>
                <td className="num">{r.lastSeen ? formatDateTime(r.lastSeen) : "—"}</td>
                <td>
                  {r.marks.length ? (
                    <span className="flex flex-wrap gap-1.5">
                      {r.marks.map((m) => (
                        <span key={m} className="rounded-control bg-danger/10 px-2 py-0.5 text-[13px] font-semibold text-danger">
                          {m}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-fg-3">—</span>
                  )}
                </td>
                <td className="text-right">
                  <Link href={`/admin/guard/${r.player.id}`} className="px-2 text-[14px] font-semibold text-accent hover:underline">
                    Журнал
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
