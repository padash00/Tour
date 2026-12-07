import { SettingsFrame } from "@/components/next/settings";
import { newUi } from "@/lib/ui-version-server";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Avatar, Container } from "@/components/ds";
import { SettingsNav } from "@/components/me/settings-nav";
import { getCurrentPlayer } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";

/** Настройки игрока: слева разделы, справа содержимое. Вход проверяет каждая страница сама. */
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const t = await getT();
  const player = await getCurrentPlayer();
  if (await newUi()) {
    return (
      <Container width="wide" className="pb-16 pt-6 sm:pt-8">
        <SettingsFrame player={player} t={t}>
          {children}
        </SettingsFrame>
      </Container>
    );
  }
  return (
    <Container width="wide" className="pb-16 pt-6 sm:pt-8">
      <Link href={player ? `/players/${player.steam_id}` : "/"} className="-ml-1 inline-flex min-h-11 items-center gap-1 text-meta text-fg-3 hover:text-fg sm:min-h-0">
        <ArrowLeft className="size-4" aria-hidden />
        {t("Профиль")}
      </Link>
      <div className="mt-3 grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-10">
        <aside className="lg:sticky lg:top-20">
          {player && (
            <div className="mb-3 hidden items-center gap-3 rounded-surface bg-surface p-3 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] lg:flex">
              <Avatar src={player.avatar_url} name={player.nickname} size="md" />
              <div className="min-w-0">
                <div className="truncate text-[15px] font-bold text-fg">{player.nickname}</div>
                <div className="text-micro text-fg-3">{t("Настройки")}</div>
              </div>
            </div>
          )}
          <SettingsNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </Container>
  );
}
