import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container } from "@/components/ds";
import { LiveStream } from "@/components/next/live-stream";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";

export const metadata: Metadata = { title: "2D-трансляция", robots: { index: false } };
export const dynamic = "force-dynamic";

/** 2D-трансляция матча с задержкой на раунд. Пока на проверке — только администратору */
export default async function LivePage(props: { params: Promise<{ key: string }> }) {
  const { key } = await props.params;
  if (!/^[\w-]{1,40}$/.test(key) || !isAdmin(await getCurrentPlayer())) notFound();
  return (
    <Container className="pb-16 pt-6">
      <LiveStream streamKey={key} />
    </Container>
  );
}
