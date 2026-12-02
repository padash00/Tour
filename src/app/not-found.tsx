import Link from "next/link";
import { Button, Container, Eyebrow } from "@/components/ds";
import { getT } from "@/lib/i18n/server";
import { tr } from "@/lib/i18n/core";
import { RadarScene } from "@/components/radar-scene";

/** Куда обычно шли, когда промахнулись адресом */
const PLACES = [
  { href: "/twenty", label: tr("Микс"), hint: tr("игры на банк и рейтинг") },
  { href: "/lobbies", label: tr("Лобби"), hint: tr("собрать игру сейчас") },
  { href: "/tournaments", label: tr("Турниры"), hint: tr("расписание и регистрация") },
  { href: "/ranking", label: tr("Рейтинг"), hint: tr("игроки и команды") },
];

export default async function NotFound() {
  const t = await getT();
  return (
    <section className="relative overflow-hidden">
      <Container className="grid items-center gap-10 py-16 sm:py-24 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-16 lg:py-28">
        <RadarScene code="404" className="mx-auto lg:order-2 lg:mx-0" />
        <div className="lg:order-1">
          <Eyebrow tone="accent">{t("Ошибка 404")}</Eyebrow>
          <h1 className="mt-4 text-[40px] font-extrabold leading-[1.05] tracking-[-0.03em] text-fg text-balance sm:text-[60px]">{t("На радаре пусто")}</h1>
          <p className="mt-5 max-w-[520px] text-[17px] leading-relaxed text-fg-2 lg:text-[19px]">{t("Такой страницы нет: ссылка устарела или в адресе опечатка. Всё остальное на месте.")}</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Button href="/" size="lg">
              {t("На главную")}
            </Button>
            <Button href="/me" variant="secondary" size="lg">
              {t("Моя игра")}
            </Button>
          </div>
          <ul className="mt-10 grid max-w-[560px] gap-x-8 border-t border-line-subtle sm:grid-cols-2">
            {PLACES.map((p) => (
              <li key={p.href} className="border-b border-line-subtle">
                <Link href={p.href} className="group flex items-baseline justify-between gap-4 py-3.5">
                  <span className="text-[16px] font-semibold text-fg transition-colors group-hover:text-accent">{t(p.label)}</span>
                  <span className="text-[13.5px] text-fg-3">{t(p.hint)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </Container>
    </section>
  );
}
