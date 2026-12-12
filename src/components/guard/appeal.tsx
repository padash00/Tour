import { guardAppealAction } from "@/app/actions/guard";
import { Section } from "@/components/ds";
import { ActionForm, SubmitButton } from "@/components/forms";
import { formatDateTime } from "@/lib/format";
import { APPEAL_MAX, APPEAL_MIN, banInfo, canAppeal, myAppeals } from "@/lib/guard-appeals";
import type { T } from "@/lib/i18n/core";

const STATUS: Record<string, string> = { open: "на рассмотрении", accepted: "бан снят", rejected: "бан оставлен" };

/** /guard → «Бан и апелляция»: причина бана, свои апелляции, форма. Только для игрока с баном */
export async function GuardAppeal({ playerId, t }: { playerId: string; t: T }) {
  const ban = await banInfo(playerId);
  const list = await myAppeals(playerId);
  if (!ban && !list.length) return null;
  const can = canAppeal(list);
  return (
    <Section id="appeal" title={t("Бан и апелляция")}>
      <div className="space-y-4 text-[15px]">
        {ban ? (
          <p className="text-fg">
            {ban.account ? t("Аккаунт заблокирован в F16 Guard") : t("Компьютер заблокирован в F16 Guard")}
            {ban.reason ? `: ${ban.reason}` : ""}
          </p>
        ) : (
          <p className="text-fg-2">{t("Бана нет.")}</p>
        )}
        {list.length > 0 && (
          <ul className="space-y-2">
            {list.map((a) => (
              <li key={a.id} className="rounded-surface border border-line-subtle bg-surface-2 p-4">
                <div className="text-[13px] text-fg-3">
                  {formatDateTime(a.created_at)} · {t(STATUS[a.status] ?? a.status)}
                </div>
                <p className="mt-1 whitespace-pre-line text-fg-2">{a.text}</p>
                {a.answer && (
                  <p className="mt-2 text-fg">
                    <span className="font-semibold">{t("Ответ администратора")}:</span> {a.answer}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {ban &&
          (can.ok ? (
            <ActionForm action={guardAppealAction} className="space-y-3">
              <label className="block">
                <span className="mb-1.5 block font-semibold text-fg">{t("Оспорить бан")}</span>
                <span className="mb-2 block text-[14px] text-fg-2">
                  {t("Расскажите, почему считаете бан ошибкой: какие программы были запущены, на каком ПК играли (дома или в клубе). Решает человек, ответ придёт в уведомления.")}
                </span>
                <textarea name="text" required minLength={APPEAL_MIN} maxLength={APPEAL_MAX} rows={5} className="w-full rounded-control border border-line-subtle bg-surface p-3 text-[15px] text-fg" />
              </label>
              <SubmitButton pendingText={t("Отправляем…")}>{t("Отправить апелляцию")}</SubmitButton>
            </ActionForm>
          ) : (
            <p className="text-[14px] text-fg-3">{t(can.why)}</p>
          ))}
      </div>
    </Section>
  );
}
