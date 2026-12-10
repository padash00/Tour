"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n/client";

export type NewsSlide = { id: number; title: string; text: string; tag: string; date: string; image: string | null };

/** Лента «Что нового» на главной: карточки листаются стрелками, пальцем и сами раз в 7 с (пока курсор не на ленте) */
export function NewsSlider({ slides }: { slides: NewsSlide[] }) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const hold = useRef(false);

  const step = (dir: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    const card = el.firstElementChild as HTMLElement | null;
    const w = card ? card.offsetWidth + 14 : el.clientWidth;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    if (dir === 1 && end) el.scrollTo({ left: 0, behavior: "smooth" });
    else el.scrollBy({ left: dir * w, behavior: "smooth" });
  };

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      if (!hold.current && document.visibilityState === "visible") step(1);
    }, 7000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <section className="nx-home-wide nx-news" aria-label={t("Что нового")} onMouseEnter={() => (hold.current = true)} onMouseLeave={() => (hold.current = false)} onFocus={() => (hold.current = true)} onBlur={() => (hold.current = false)}>
      <div className="nx-title">
        <h2>{t("Что нового")}</h2>
        <div className="nx-news-nav">
          <button type="button" onClick={() => step(-1)} aria-label={t("Назад")}>
            <ChevronLeft className="size-5" />
          </button>
          <button type="button" onClick={() => step(1)} aria-label={t("Дальше")}>
            <ChevronRight className="size-5" />
          </button>
          <Link href="/news">{t("Все новости")}</Link>
        </div>
      </div>
      <div ref={track} className="nx-news-track">
        {slides.map((s) => (
          <Link key={s.id} href={`/news#n${s.id}`} className="nx-news-card">
            <span className="nx-news-pic">
              {/* eslint-disable-next-line @next/next/no-img-element -- снимки из новостей */}
              {s.image && <img src={s.image} alt="" loading="lazy" />}
              <em>{t(s.tag)}</em>
            </span>
            <span className="nx-news-body">
              <time>{s.date}</time>
              <strong>{s.title}</strong>
              <span>{s.text}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
