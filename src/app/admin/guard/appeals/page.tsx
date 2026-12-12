import type { Metadata } from "next";
import Link from "next/link";
import { guardAppealDecideAction } from "@/app/actions/guard-admin";
import { ADMIN_CARD, AdminHeader, Panel } from "@/components/admin/control";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Avatar } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { appealsForAdmin } from "@/lib/guard-appeals";

export const metadata: Metadata = { title: "Апелляции — F16 Control" };
export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = { open: "на рассмотрении", accepted: "бан снят", rejected: "бан оставлен" };

/** Пульт → «Античит» → «Апелляции»: открытые первыми, по очереди подачи */
export default async function AdminGuardAppealsPage() {
  await requireAdmin("/admin/guard");
  const rows = await appealsForAdmin();
  const open = rows.filter((r) => r.status === "open");
  const done = rows.filter((r) => r.status !== "open");
  return (
    <div className="space-y-6">
      <AdminHeader
        title="Апелляции"
        back={{ href: "/admin/guard", label: "Античит" }}
        description="Игрок с баном F16 Guard оспаривает его. «Снять бан» снимает блокировку аккаунта и его ПК (общий ПК клуба — отдельно в карточке). Ответ игрок увидит на странице Guard и в уведомлениях."
      />
      <Panel title={`Ждут решения · ${open.length}`}>
        {open.length === 0 ? (
          <p className="text-[14px] text-fg-3">Открытых апелляций нет.</p>
        ) : (
          <ul className="space-y-3">
            {open.map((a) => (
              <li key={a.id} className={`${ADMIN_CARD} space-y-3 px-4 py-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/admin/guard/${a.player_id}`} className="flex items-center gap-2 font-semibold hover:text-accent">
                    <Avatar src={a.player?.avatar_url ?? null} name={a.player?.nickname ?? "?"} size={24} />
                    {a.player?.nickname ?? "игрок"}
                  </Link>
                  <span className="text-[13px] text-fg-3">{formatDateTime(a.created_at)}</span>
                </div>
                {a.ban && (
                  <p className="text-[14px] text-fg-2">
                    Бан: {a.ban.account ? "аккаунт" : ""}
                    {a.ban.account && a.ban.devices ? " и " : ""}
                    {a.ban.devices ? `ПК (${a.ban.devices})` : ""}
                    {a.ban.reason ? ` — ${a.ban.reason}` : ""}
                  </p>
                )}
                <p className="whitespace-pre-line text-[15px] text-fg">{a.text}</p>
                <ActionForm action={guardAppealDecideAction} className="space-y-2">
                  <input type="hidden" name="id" value={a.id} />
                  <textarea name="answer" rows={2} maxLength={1000} placeholder="Ответ игроку (при отказе обязателен)" className="w-full rounded-control border border-line-subtle bg-surface p-2.5 text-[14px] text-fg" />
                  <div className="flex flex-wrap gap-2">
                    <SubmitButton size="sm" name="decision" value="accept" confirm="Снять бан с аккаунта и ПК игрока?">
                      Снять бан
                    </SubmitButton>
                    <SubmitButton size="sm" variant="secondary" name="decision" value="reject">
                      Оставить бан
                    </SubmitButton>
                  </div>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {done.length > 0 && (
        <Panel title="Решённые">
          <ul className="space-y-2 text-[14px]">
            {done.map((a) => (
              <li key={a.id} className={`${ADMIN_CARD} px-4 py-2.5`}>
                <Link href={`/admin/guard/${a.player_id}`} className="font-semibold hover:text-accent">
                  {a.player?.nickname ?? "игрок"}
                </Link>
                <span className="text-fg-3">
                  {" "}
                  · {STATUS[a.status]} · {a.decided_at ? formatDateTime(a.decided_at) : ""}
                  {a.judge ? ` · ${a.judge.nickname}` : ""}
                </span>
                {a.answer && <p className="mt-1 text-fg-2">{a.answer}</p>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
