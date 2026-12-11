import type { Metadata } from "next";
import { PageHead } from "@/components/next/page-head";
import { QuickSearch } from "@/components/next/quick-search";
import { VoiceCard } from "@/components/voice";
import { getCurrentPlayer } from "@/lib/auth";
import { POT_MAPS } from "@/lib/lobby-settings";
import { mapLabel } from "@/lib/maps";
import { getMapImages, getVoiceAddress } from "@/lib/settings";

/*
 * «Быстрая игра»: соло-поиск 5 на 5 по F16 Points. Поиск только с F16 Guard; нашлось 10 — «Принять»;
 * команды собирает сайт, дальше — комната лобби: бан карт BO1, сервер, TeamSpeak, пересчёт FP.
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Быстрая игра", description: "Соло-поиск 5 на 5 по F16 Points с античитом F16 Guard." };

export default async function QuickPage() {
  const [player, images, voice] = await Promise.all([getCurrentPlayer(), getMapImages(), getVoiceAddress()]);
  return (
    <div className="nx-part nx-room">
      <PageHead title="Быстрая игра" map="de_mirage" />
      <QuickSearch photo={images.de_mirage ?? null} foundPhoto={images.de_dust2 ?? null} login={!!player} voice={voice ? <VoiceCard address={voice} wide linked /> : null} />
      <section>
        <div className="nx-title">
          <h2>
            Карты <small>BO1 · баны по очереди, последняя карта — игра</small>
          </h2>
        </div>
        <ol className="nx-pool">
          {POT_MAPS.map((m) => (
            <li key={m}>
              {images[m] && (
                // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                <img src={images[m]} alt="" />
              )}
              <strong>{mapLabel(m)}</strong>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
