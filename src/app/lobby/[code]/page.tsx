import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";
import { notFound, redirect } from "next/navigation";
import { myTemplates } from "@/app/actions/lobby";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";
import { siteOrigin } from "@/lib/origin";
import { lobbyMapCatalog } from "@/lib/lobby";
import { buildLobbyView } from "@/lib/lobby-view";
import { LobbyRoom } from "@/components/lobby/lobby-room";
import { getVoiceAddress } from "@/lib/settings";
import { newUi } from "@/lib/ui-version-server";

export const dynamic = "force-dynamic";

export async function generateMetadata(props: PageProps<"/lobby/[code]">): Promise<Metadata> {
  const { code } = await props.params;
  const t = await getT();
  return { title: t("Лобби #{code}", { code: code.toUpperCase() }) };
}

export default async function LobbyPage(props: PageProps<"/lobby/[code]">) {
  const { code } = await props.params;
  const sp = await props.searchParams;
  const invite = typeof sp.t === "string" ? sp.t : null;
  const player = await getCurrentPlayer();
  const [view, maps, templates] = await Promise.all([buildLobbyView(code, player, { admin: isAdmin(player) }), lobbyMapCatalog(), myTemplates()]);
  const voice = await getVoiceAddress();
  if (!view) notFound();
  // закрытое лобби на две команды (в том числе комната матча большого лобби), где игра сыграна: вместо пустой комнаты
  // открываем комнату последнего матча со статистикой. Большое лобби остаётся — там сетка и победитель
  if (view.access === "ok" && view.lobby.status === "closed" && view.teams.length <= 2 && view.history.length > 0) {
    const last = [...view.history].sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? ""))[0];
    redirect(`/lobbies/games/${last.id}`);
  }
  return <LobbyRoom code={view.lobby.code} initial={view} maps={maps} templates={templates} invite={invite} origin={await siteOrigin()} voice={voice} isNew={await newUi()} />;
}
