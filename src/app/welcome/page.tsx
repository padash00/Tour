import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { setNickname } from "@/app/actions/profile";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Container } from "@/components/ds";
import { getCurrentPlayer } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";
import { NICK_MAX, NICK_MIN } from "@/lib/nick";
import { safeNext } from "@/lib/redirect";

export const metadata: Metadata = { title: "Придумайте ник", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Первый вход: игрок придумывает ник. Ник из Steam и FACEIT на сайт не берётся, поэтому без этого шага дальше не пускаем. */
export default async function WelcomePage(props: PageProps<"/welcome">) {
  const t = await getT();
  const sp = await props.searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : null);
  const player = await getCurrentPlayer();
  if (!player) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (!player.nick_pending) redirect(next);
  return (
    <Container className="pb-16 pt-10 sm:pt-16">
      <div className="mx-auto max-w-md rounded-surface bg-surface p-6 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] sm:p-8">
        <div className="text-micro font-semibold uppercase tracking-[0.14em] text-accent">{t("Добро пожаловать в F16 Arena")}</div>
        <h1 className="mt-1 text-[24px] font-bold leading-tight text-fg">{t("Придумайте ник")}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-fg-2">
          {t("Под этим ником вас увидят в профиле, рейтинге, лобби и матчах. Он не зависит от Steam и FACEIT. Потом его можно менять раз в 30 дней.")}
        </p>
        <div className="mt-5">
          <ActionForm action={setNickname}>
            <input type="hidden" name="next" value={next} />
            <input
              name="nickname"
              aria-label={t("Ник на сайте")}
              placeholder={t("Ваш ник")}
              minLength={NICK_MIN}
              maxLength={NICK_MAX}
              required
              autoFocus
              autoComplete="off"
              spellCheck={false}
              className="field w-full"
            />
            <SubmitButton className="mt-3 w-full" pendingText={t("Сохраняем…")}>
              {t("Продолжить")}
            </SubmitButton>
          </ActionForm>
        </div>
      </div>
    </Container>
  );
}
