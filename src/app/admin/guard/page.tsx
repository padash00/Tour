import { openAppealsCount } from "@/lib/guard-appeals";
import type { Metadata } from "next";
import Link from "next/link";
import { AdminHeader, ADMIN_CARD, Dot, Metric, Panel, TableBox } from "@/components/admin/control";
import { Avatar, EmptyState } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { guardSettings } from "@/lib/guard";
import { GUARD_STATUS, QUEUE_SCORE, SUS_SCORE, VERDICT, flagText, guardActivity, guardOverview, latestShots } from "@/lib/guard-admin";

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
  insecure: "защита Windows не включена",
};

/** Пульт → «Античит»: игроки с F16 Guard, сначала подозрительные */

/** Пульт → «Античит»: игроки с Guard и те, кого проверка демок вывела за норму клуба. Сначала — очередь на разбор */
export default async function AdminGuardPage(props: PageProps<"/admin/guard">) {
  await requireAdmin("/admin/guard");
  const sp = await props.searchParams;
  const f = sp.f === "queue" || sp.f === "sus" ? sp.f : "all";
  const [{ rows, devices, queue }, { feed, now }, shots, settings, appeals] = await Promise.all([guardOverview(), guardActivity(), latestShots(), guardSettings(), openAppealsCount()]);
  const sus = rows.filter((r) => r.score >= SUS_SCORE);
  const list = f === "queue" ? rows.filter((r) => r.queue) : f === "sus" ? sus : rows;
  return (
    <div className="space-y-6">
      <AdminHeader
        title="Античит"
        description="F16 Guard у игроков и проверка демок в одном месте: счёт подозрительности, очередь на разбор, журнал каждого игрока. Цифры — повод посмотреть, решение принимает человек."
      />
      <div className={`${ADMIN_CARD} grid grid-cols-2 gap-6 p-5 sm:grid-cols-4`}>
        <Metric label="На разбор" value={queue} tone={queue ? "danger" : undefined} />
        <Metric label="Guard в сети" value={now.length} tone={now.length ? "ok" : undefined} />
        <Metric label="Компьютеров с Guard" value={devices} />
        <Metric label="С подозрениями" value={sus.length} tone={sus.length ? "warn" : undefined} />
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Panel title={`Сейчас с Guard · ${now.length}`}>
          {now.length === 0 ? (
            <p className="text-[15px] text-fg-3">Сейчас никто не в Guard</p>
          ) : (
            <ul className="max-h-[420px] space-y-1 overflow-y-auto pr-1">
              {now.map((l) => (
                <li key={l.steam} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control px-2 py-2 hover:bg-ink/[0.03]">
                  {l.player ? (
                    <Link href={`/admin/guard/${l.player.id}`} className="flex min-w-0 items-center gap-2 font-semibold text-fg hover:text-accent">
                      <Avatar src={l.player.avatar_url} name={l.player.nickname} size={22} />
                      <span className="truncate">{l.player.nickname}</span>
                    </Link>
                  ) : (
                    <span className="num text-[14px] text-fg-3">Steam {l.steam} (не на сайте)</span>
                  )}
                  <span className="inline-flex items-center gap-1.5 text-[14px]">
                    <Dot tone={l.status === "ok" ? "ok" : "warn"} />
                    {GUARD_STATUS[l.status] ?? l.status}
                  </span>
                  <span className="num text-[13px] text-fg-3">
                    {l.version}
                    {l.cs2 ? " · CS2 запущена" : ""}
                    {l.blind ? " · игра от администратора — внутрь не видно" : ""}
                  </span>
                  {l.flags.length > 0 && (
                    <span className="flex w-full flex-wrap gap-1 pl-7">
                      {l.flags.map((f) => (
                        <span
                          key={f}
                          className={`rounded-control px-1.5 py-0.5 text-[12px] font-semibold ${f.startsWith("remote:") ? "bg-ink/[0.06] text-fg-3" : "bg-danger/10 text-danger"}`}
                        >
                          {f.startsWith("remote:") ? `${f.slice(7)} (удалённый доступ, в клубах обычно)` : flagText(f)}
                        </span>
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Лента: кто поставил, вошёл, что нашлось">
          {feed.length === 0 ? (
            <p className="text-[15px] text-fg-3">Событий пока нет</p>
          ) : (
            <ul className="max-h-[420px] space-y-0.5 overflow-y-auto pr-1 text-[14px]">
              {feed.map((f, i) => (
                <li key={i} className="flex gap-3 rounded-control px-2 py-1.5 hover:bg-ink/[0.03]">
                  <span className="num w-[44px] shrink-0 text-fg-3">{new Date(f.at).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" })}</span>
                  <span className="min-w-0">
                    {f.player ? (
                      <Link href={`/admin/guard/${f.player}`} className="font-semibold text-fg hover:text-accent">
                        {f.nickname ?? "игрок"}
                      </Link>
                    ) : (
                      <span className="font-semibold text-fg-3">без аккаунта</span>
                    )}{" "}
                    <span className={f.bad ? "font-semibold text-danger" : "text-fg-2"}>{f.text}</span>
                    {f.ip && <span className="num text-[12px] text-fg-3"> · {f.ip}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title={`Снимки окна игры — по игрокам${shots.length ? ` · ${shots.length}` : ""}`}
        action={
          <Link href="/admin/guard/settings" className="text-[14px] font-semibold text-accent hover:underline">
            {settings.shots === "random" ? "случайно в матче — включено" : settings.shots === "request" ? "только по запросу" : "выключены"}
          </Link>
        }
      >
        {shots.length === 0 ? (
          <p className="text-[15px] text-fg-3">
            {settings.shots === "off" ? "Снимки выключены — включите в настройках." : "Снимков пока нет: Guard снимает окно CS2 во время живого матча на наших серверах, 3–4 раза за карту."}
          </p>
        ) : (
          <div className="space-y-4">
            {shots.map((g, gi) => {
              const l = g.player ? now.find((x) => x.steam === g.player!.steam_id) : null;
              return (
                <div key={g.player?.id ?? gi} className={`${ADMIN_CARD} p-3`}>
                  <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {g.player ? (
                      <Link href={`/admin/guard/${g.player.id}`} className="flex items-center gap-2.5 text-[16px] font-bold text-fg hover:text-accent">
                        <Avatar src={g.player.avatar_url} name={g.player.nickname} size={28} />
                        {g.player.nickname}
                      </Link>
                    ) : (
                      <span className="font-semibold text-fg-3">игрок не вошёл в Guard</span>
                    )}
                    {g.player && <span className="num text-[13px] text-fg-3">Steam {g.player.steam_id}</span>}
                    <span className="inline-flex items-center gap-1.5 text-[14px]">
                      <Dot tone={l?.status === "ok" ? "ok" : l ? "warn" : "muted"} />
                      {l ? (GUARD_STATUS[l.status] ?? l.status) : "Guard не в сети"}
                    </span>
                    <span className="text-[13px] text-fg-3">снимков: {g.shots.length}</span>
                    {g.player && (
                      <Link href={`/admin/guard/${g.player.id}`} className="ml-auto text-[14px] font-semibold text-accent hover:underline">
                        Журнал игрока
                      </Link>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
                    {g.shots.map((s) => (
                      <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className="group block overflow-hidden rounded-control border border-line-subtle">
                        {/* eslint-disable-next-line @next/next/no-img-element -- снимок из закрытого хранилища по ссылке на час */}
                        <img src={s.url} alt={`Снимок ${g.player?.nickname ?? ""}`} className="aspect-video w-full object-cover transition group-hover:opacity-90" loading="lazy" />
                        <div className="num px-2 py-1 text-[12px] text-fg-3">
                          {formatDateTime(s.at)}
                          {s.by ? ` · ${s.by}` : ""}
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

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
          href="/admin/guard/appeals"
          className="inline-flex h-11 items-center gap-2 rounded-control bg-surface px-5 text-[15px] font-semibold text-fg-2 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] transition hover:bg-surface-2"
        >
          Апелляции {appeals > 0 && <span className="num rounded-full bg-accent px-2 text-[13px] text-accent-ink">{appeals}</span>}
        </Link>
        <Link
          href="/admin/guard/files"
          className="inline-flex h-11 items-center rounded-control bg-surface px-5 text-[15px] font-semibold text-fg-2 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] transition hover:bg-surface-2"
        >
          Файлы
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
                <td className={`num text-right text-[16px] font-bold ${r.score >= QUEUE_SCORE ? "text-danger" : r.score >= SUS_SCORE ? "text-warn" : "text-fg-3"}`}>{r.score}</td>
                <td>
                  {r.marks.length ? (
                    <span className="flex flex-wrap gap-1.5">
                      {r.marks.map((m) => (
                        <span
                          key={m.text}
                          className={`rounded-control px-2 py-0.5 text-[13px] font-semibold ${m.level === "high" ? "bg-danger/12 text-danger" : m.level === "mid" ? "bg-warn/15 text-warn" : "bg-ink/[0.06] text-fg-3"}`}
                        >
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
