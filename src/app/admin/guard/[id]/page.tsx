import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { guardBanAction, guardUnbanAction } from "@/app/actions/guard-admin";
import { AdminHeader, ADMIN_CARD, Dot, Panel, TableBox } from "@/components/admin/control";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Avatar, EmptyState } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { flagText, guardPlayer, type GuardEventRow } from "@/lib/guard-admin";

export const metadata: Metadata = { title: "Журнал античита — F16 Control" };
export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  ok: "защита работает",
  offline: "не в сети",
  logged_out: "не вошёл в аккаунт",
  no_steam: "Steam не запущен",
  wrong_steam: "в Steam другой аккаунт",
  banned: "ПК заблокирован",
  outdated: "старая версия Guard",
};

/** Строка журнала словами */
function describe(e: GuardEventRow, me: string, nick: Record<string, string>): { text: string; bad?: boolean } {
  const d = e.detail as Record<string, unknown>;
  // событие другого аккаунта на этом же ПК
  const other = e.player_id && e.player_id !== me ? (nick[e.player_id] ?? "другой аккаунт") : null;
  if (other && e.kind === "login") return { text: `На этом ПК в Guard вошёл аккаунт ${other}`, bad: true };
  if (other && e.kind === "logout") return { text: `Аккаунт ${other} вышел из Guard на этом ПК` };
  switch (e.kind) {
    case "register":
      return { text: `Установил F16 Guard ${d.version ?? ""}${d.hwBanned ? " — на заблокированном ПК" : ""}`, bad: !!d.hwBanned };
    case "login":
      return { text: "Вошёл в Guard этим аккаунтом" };
    case "logout":
      return { text: "Вышел из аккаунта в Guard" };
    case "status":
      return { text: `Состояние: ${STATUS[String(d.status)] ?? d.status}${d.version ? ` · версия ${d.version}` : ""}`, bad: d.status === "wrong_steam" || d.status === "banned" };
    case "ip":
      return { text: "Сменился адрес" };
    case "flag":
      return { text: `Находка проверки: ${(d.flags as string[] | undefined)?.map(flagText).join("; ") ?? ""}`, bad: true };
    case "kick":
      return { text: `Сервер отключил из матча: ${d.reason ?? ""}${d.server ? ` (${d.server})` : ""}`, bad: true };
    case "ban":
      return { text: `ПК заблокирован${d.by ? ` — ${d.by}` : ""}${d.reason ? `: ${d.reason}` : ""}`, bad: true };
    case "unban":
      return { text: `Бан ПК снят${d.by ? ` — ${d.by}` : ""}` };
    default:
      return { text: e.kind };
  }
}

/** Журнал античита одного игрока: компьютеры, события, другие аккаунты с тех же ПК */
export default async function AdminGuardPlayerPage(props: PageProps<"/admin/guard/[id]">) {
  await requireAdmin("/admin/guard");
  const { id } = await props.params;
  const g = await guardPlayer(id);
  if (!g) notFound();
  const { player, devices, events, others, ips, nick, live } = g;
  return (
    <div className="space-y-6">
      <AdminHeader
        title={
          <span className="flex items-center gap-3">
            <Avatar src={player.avatar_url} name={player.nickname} size={36} />
            {player.nickname}
          </span>
        }
        description={
          <span className="inline-flex items-center gap-2">
            <Dot tone={live?.reason === "ok" ? "ok" : live && live.reason !== "offline" ? "warn" : "muted"} />
            {STATUS[live?.reason ?? "offline"] ?? live?.reason}
            <span className="text-fg-3">·</span>
            <Link href={`/players/${player.steam_id}`} className="text-accent hover:underline">
              профиль
            </Link>
          </span>
        }
        actions={
          <Link href="/admin/guard" className="text-[15px] font-semibold text-accent hover:underline">
            Все игроки
          </Link>
        }
      />

      <Panel title="Компьютеры">
        {devices.length === 0 ? (
          <EmptyState compact title="Guard на компьютерах не входил" />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {devices.map((d) => (
              <div key={d.id} className={`${ADMIN_CARD} space-y-2 p-4`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="num font-semibold text-fg">ПК {d.fingerprint ? d.fingerprint.slice(0, 10) : "без отпечатка"}</span>
                  {d.banned ? <span className="rounded-control bg-danger/10 px-2 py-0.5 text-[13px] font-semibold text-danger">заблокирован</span> : null}
                </div>
                <div className="text-[14px] text-fg-2">
                  Guard {d.version ?? "—"} · установлен {formatDateTime(d.created_at)} · в сети {d.last_seen_at ? formatDateTime(d.last_seen_at) : "—"}
                  {d.player_id !== player.id && <span className="text-fg-3"> · сейчас в Guard другой аккаунт или никто</span>}
                </div>
                {d.ban_reason && <div className="text-[14px] text-danger">Причина: {d.ban_reason}</div>}
                {d.fingerprint &&
                  (d.banned ? (
                    <ActionForm action={guardUnbanAction}>
                      <input type="hidden" name="fingerprint" value={d.fingerprint} />
                      <SubmitButton size="sm" variant="secondary" confirm="Снять бан с этого ПК?">
                        Снять бан ПК
                      </SubmitButton>
                    </ActionForm>
                  ) : (
                    <ActionForm action={guardBanAction} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="fingerprint" value={d.fingerprint} />
                      <input name="reason" placeholder="Причина" aria-label="Причина бана" className="field !h-9 w-48 text-[14px]" />
                      <SubmitButton size="sm" variant="ghost" className="text-danger/80 hover:text-danger" confirm="Заблокировать этот ПК? Guard на нём не пустит на серверы с античитом, переустановка не поможет.">
                        Заблокировать ПК
                      </SubmitButton>
                    </ActionForm>
                  ))}
              </div>
            ))}
          </div>
        )}
      </Panel>

      {others.length > 0 && (
        <Panel title="Другие аккаунты с этих же ПК">
          <div className="flex flex-wrap gap-2">
            {others.map((o) => (
              <Link key={o.id} href={`/admin/guard/${o.id}`} className={`${ADMIN_CARD} flex items-center gap-2 px-3 py-2 hover:text-accent`}>
                <Avatar src={o.avatar_url} name={o.nickname} size={22} />
                <span className="font-semibold">{o.nickname}</span>
              </Link>
            ))}
          </div>
        </Panel>
      )}

      {ips.length > 0 && (
        <Panel title="Адреса">
          <div className="num flex flex-wrap gap-2 text-[14px] text-fg-2">
            {ips.map((ip) => (
              <span key={ip} className={`${ADMIN_CARD} px-3 py-1.5`}>
                {ip}
              </span>
            ))}
          </div>
        </Panel>
      )}

      <Panel title="Журнал">
        {events.length === 0 ? (
          <EmptyState compact title="Событий пока нет" />
        ) : (
          <TableBox minWidth={760} maxHeight={720}>
            <thead>
              <tr>
                <th>Когда</th>
                <th>Что</th>
                <th>Steam на ПК</th>
                <th>Адрес</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const d = describe(e, player.id, nick);
                return (
                  <tr key={e.id}>
                    <td className="num whitespace-nowrap">{formatDateTime(e.created_at)}</td>
                    <td className={d.bad ? "font-semibold text-danger" : undefined}>{d.text}</td>
                    <td className="num text-[13px] text-fg-3">{e.steam_id ?? "—"}</td>
                    <td className="num text-[13px] text-fg-3">{e.ip ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </TableBox>
        )}
      </Panel>
    </div>
  );
}
