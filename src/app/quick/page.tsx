import type { Metadata } from "next";
import { QuickSearch } from "@/components/next/quick-search";
import { getCurrentPlayer } from "@/lib/auth";
import { POT_MAPS } from "@/lib/lobby-settings";
import { mapLabel } from "@/lib/maps";
import { getMapImages } from "@/lib/settings";

/*
 * «Быстрая игра»: соло-поиск 5 на 5 по F16 Points. Поиск только с F16 Guard; нашлось 10 — «Принять»;
 * команды собирает сайт, дальше — комната лобби: бан карт BO1, сервер, TeamSpeak, пересчёт FP.
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Быстрая игра", description: "Соло-поиск 5 на 5 по F16 Points с античитом F16 Guard." };

export default async function QuickPage() {
  const [player, images] = await Promise.all([getCurrentPlayer(), getMapImages()]);
  const maps = POT_MAPS.map((m) => ({ id: m, label: mapLabel(m), img: images[m] ?? null }));
  return (
    <div className="nx-part nx-room">
      <QuickSearch login={!!player} maps={maps} />
    </div>
  );
}
