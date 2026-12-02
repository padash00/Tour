import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentPlayer } from "@/lib/auth";
import { completeLogin } from "@/lib/gather";
import { Button, Callout } from "@/components/ds";

export const metadata: Metadata = { title: "Привязка Telegram", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * Сюда ведёт кнопка бота «Войти и привязать профиль»: игрок входит на сайт как обычно,
 * и Telegram, из которого пришла ссылка, закрепляется за его профилем. Анкету открывать не нужно.
 */
export default async function TelegramLinkPage(props: PageProps<"/tg/link">) {
  const sp = await props.searchParams;
  const token = typeof sp.t === "string" && /^[A-Za-z0-9_-]{10,64}$/.test(sp.t) ? sp.t : "";
  const player = await getCurrentPlayer();
  if (token && !player) redirect(`/login?next=${encodeURIComponent(`/tg/link?t=${token}`)}`);
  const result = token && player ? await completeLogin(token, player) : { ok: false };
  return (
    <div className="flex min-h-[calc(100dvh-var(--header-h))] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-4">
        {result.ok ? (
          <Callout tone="ok" title={`Telegram привязан к профилю ${player?.nickname ?? ""}`}>
            Можно возвращаться в Telegram: вы уже в списке, а дальше запись на игры — одним нажатием.
          </Callout>
        ) : (
          <Callout tone="warn" title="Ссылка устарела">
            Она действует 30 минут и срабатывает один раз. Вернитесь в Telegram и нажмите «Записаться» под списком ещё раз — бот пришлёт новую.
          </Callout>
        )}
        <Button href="/" variant="secondary" block>
          На главную
        </Button>
      </div>
    </div>
  );
}
