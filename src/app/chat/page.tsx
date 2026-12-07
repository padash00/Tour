import { PageHead } from "@/components/next/page-head";
import { newUi } from "@/lib/ui-version-server";
import Link from "next/link";
import type { Metadata } from "next";
import { Container, PageTitle } from "@/components/ds";
import { SiteChat } from "@/components/public/site-chat";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("Чат"),
    description: "Общий чат игроков F16 Arena: найти тиммейтов, договориться об игре, спросить о турнире.",
    alternates: { canonical: "/chat" },
  };
}

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const t = await getT();
  if (await newUi()) {
    return (
      <Container className="space-y-5 pb-12 pt-6">
        <PageHead title={t("Чат")} map="de_anubis" />
        <div className="nx-chat">
          <div>
            <SiteChat />
          </div>
          <aside>
            <Link href="/tg">
              <strong>{t("Telegram-чат")}</strong>
              <span>{t("Здесь объявляют сборы на микс")}</span>
            </Link>
            <Link href="/find">
              <strong>{t("Поиск команды")}</strong>
              <span>{t("Объявления игроков и команд")}</span>
            </Link>
            <Link href="/lobbies">
              <strong>{t("Лобби")}</strong>
              <span>{t("Собрать игру прямо сейчас")}</span>
            </Link>
            <p>{t("Без оскорблений и рекламы: за нарушения администратор удаляет сообщения и закрывает доступ к чату.")}</p>
          </aside>
        </div>
      </Container>
    );
  }
  return (
    <Container width="read" className="pb-16 pt-6 sm:pt-8">
      <PageTitle>{t("Чат")}</PageTitle>
      <p className="mt-2 text-[15px] leading-relaxed text-fg-2">
        {t("Общий чат игроков: найти тиммейтов, договориться об игре, спросить о турнире. Писать могут вошедшие через Steam. Без оскорблений и рекламы — за нарушения администратор удаляет сообщения и закрывает доступ к чату.")}
      </p>
      <div className="mt-6">
        <SiteChat />
      </div>
    </Container>
  );
}
