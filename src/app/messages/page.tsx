import { newUi } from "@/lib/ui-version-server";
import type { Metadata } from "next";
import { Container, PageTitle } from "@/components/ds";
import { MessagesApp } from "@/components/public/messages-app";
import { requirePlayer } from "@/lib/auth";
import { isUuid } from "@/lib/dm";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Сообщения"), robots: { index: false } };
}
export const dynamic = "force-dynamic";

export default async function MessagesPage(props: PageProps<"/messages">) {
  const t = await getT();
  const sp = await props.searchParams;
  const withId = typeof sp.with === "string" && isUuid(sp.with) ? sp.with : null;
  await requirePlayer(withId ? `/messages?with=${withId}` : "/messages");
  if (await newUi())
    return (
      <Container className="pb-8 pt-6">
        <h1 className="sr-only">{t("Сообщения")}</h1>
        <div className="nx-dm">
          <MessagesApp key={withId ?? "list"} withId={withId} />
        </div>
      </Container>
    );
  return (
    <Container className="pb-16 pt-6 sm:pt-8">
      <PageTitle>{t("Сообщения")}</PageTitle>
      <p className="mt-2 text-[15px] text-fg-2">{t("Личная переписка с игроками. Без оскорблений и спама — на сообщение можно пожаловаться, игрока — заблокировать.")}</p>
      <div className="mt-6">
        <MessagesApp key={withId ?? "list"} withId={withId} />
      </div>
    </Container>
  );
}
