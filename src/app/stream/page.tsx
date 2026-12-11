import type { Metadata } from "next";
import { Container, PageTitle } from "@/components/ds";
import { StreamSetup } from "@/components/hud/stream-setup";
import { requirePlayer } from "@/lib/auth";
import { SITE_URL } from "@/lib/site";
import { readKey } from "@/lib/stream-hud";
import "../hud/hud.css";

export const metadata: Metadata = { title: "Худы для стрима", description: "Худ для OBS: своя игра или трансляция матча CS2.", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Худы для стрима: файл для CS2 и ссылки для OBS — у каждого игрока свои */
export default async function StreamPage() {
  const p = await requirePlayer("/stream");
  return (
    <Container className="pb-16 pt-8">
      <PageTitle>Худы для стрима</PageTitle>
      <StreamSetup hudKey={readKey(p.id)} site={SITE_URL} nick={p.nickname} avatar={p.avatar_url} />
    </Container>
  );
}
