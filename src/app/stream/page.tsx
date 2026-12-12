import type { Metadata } from "next";
import { Container, PageTitle } from "@/components/ds";
import { StreamSetup } from "@/components/hud/stream-setup";
import { requirePlayer } from "@/lib/auth";
import { SITE_URL } from "@/lib/site";
import { readKey } from "@/lib/stream-hud";
import { db } from "@/lib/supabase";
import "../hud/hud.css";

export const metadata: Metadata = { title: "Худы для стрима", description: "Худ для OBS: своя игра или трансляция матча CS2.", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Худы для стрима: файл для CS2 и ссылки для OBS — у каждого игрока свои */
export default async function StreamPage() {
  const p = await requirePlayer("/stream");
  const { data: inst } = await db().from("server_instances").select("name").order("name");
  const servers = (inst ?? []).map((x) => x.name).filter((n) => /^CS2-\d{2}$/.test(n));
  return (
    <Container className="pb-16 pt-8">
      <PageTitle>Худы для стрима</PageTitle>
      <p className="mt-1 max-w-2xl text-meta text-fg-3">Плашка с вашей игрой для OBS или полный худ трансляции матча. Зрители видят её на стриме, в вашей игре ничего не меняется.</p>
      <div className="mt-6">
        <StreamSetup hudKey={readKey(p.id)} site={SITE_URL} nick={p.nickname} avatar={p.avatar_url} servers={servers} />
      </div>
    </Container>
  );
}
