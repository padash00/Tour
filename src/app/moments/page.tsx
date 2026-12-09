import type { Metadata } from "next";
import { MomentsBoard } from "@/components/moments/board";
import { forkViews, momentViews } from "@/components/moments/views";
import { PageHead } from "@/components/next/page-head";
import { Container, EmptyState } from "@/components/ds";
import { isAdmin, requirePlayer } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";
import { mapLabel } from "@/lib/maps";
import { duelsOf, forksOf, momentSession, momentsOf, trainMaps } from "@/lib/moments";
import { warmupMaps } from "@/lib/moments-core";
import { getMapImages } from "@/lib/settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Мои моменты"), robots: { index: false } };
}
export const dynamic = "force-dynamic";

/** «Переиграй свой момент»: свои клатчи из записей игр, один клик — и игрок снова в этом раунде */
export default async function MomentsPage() {
  const t = await getT();
  const player = await requirePlayer("/moments");
  // тренировка пока на доработке: видит только администратор (решение владельца 09.12.2026)
  const [cards, duels, forkList, session, images, trainList] = await Promise.all([momentsOf(player.steam_id), duelsOf(player.steam_id), forksOf(player.steam_id), momentSession(player.id).catch(() => null), getMapImages(), isAdmin(player) ? trainMaps().catch(() => []) : Promise.resolve([])]);
  const moments = momentViews(cards, images);
  const forks = forkViews(forkList, images);
  const warmups = warmupMaps(duels).map((w) => ({ ...w, title: mapLabel(w.map), photo: images[w.map] ?? null }));
  const trainings = trainList.map((w) => ({ ...w, title: mapLabel(w.map), photo: images[w.map] ?? null }));
  return (
    <Container className="pb-16 pt-6">
      <PageHead
        title={t("Мои моменты")}
        map={moments[0]?.map ?? "de_mirage"}
        stats={cards.length ? [{ value: cards.length, label: t("клатчей в записях") }, { value: cards.filter((c) => !c.won && c.vs - c.kills === 1).length, label: t("не хватило одного") }] : []}
      />
      {moments.length || warmups.length || forks.length || trainings.length ? (
        <MomentsBoard moments={moments} warmups={warmups} forks={forks} trainings={trainings} initial={session} />
      ) : (
        <div className="nx-part mt-6">
          <EmptyState title={t("Моментов пока нет")} text={t("Останься один против соперников в любой игре на наших серверах. Через несколько минут после карты этот раунд появится здесь, и его можно будет переиграть.")} />
        </div>
      )}
    </Container>
  );
}
