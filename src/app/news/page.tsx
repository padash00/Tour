import type { Metadata } from "next";
import Link from "next/link";
import { Container, PageTitle, cn } from "@/components/ds";
import { PageHead } from "@/components/next/page-head";
import { formatDate } from "@/lib/format";
import { getLang, getT } from "@/lib/i18n/server";
import { NEWS_TAGS, type NewsTag, listNews } from "@/lib/news";
import { newUi } from "@/lib/ui-version-server";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("Что нового"),
    description: "Что нового на F16 Arena: обновления турниров, лобби, Микса, античита F16 Guard и сайта.",
    alternates: { canonical: "/news" },
  };
}

/** Текст записи: пустая строка — новый абзац, строки с «•» — пункты списка */
function Body({ text }: { text: string }) {
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-fg-2">
      {text.split(/\n\s*\n/).map((par, i) => {
        const lines = par.split("\n");
        const items = lines.filter((l) => /^\s*[•\-–]\s+/.test(l));
        if (items.length > 0 && items.length >= lines.length - 1) {
          const head = lines.find((l) => !/^\s*[•\-–]\s+/.test(l));
          return (
            <div key={i}>
              {head && <p>{head}</p>}
              <ul className="mt-1.5 space-y-1 pl-5 [list-style:disc]">
                {items.map((l, j) => (
                  <li key={j}>{l.replace(/^\s*[•\-–]\s+/, "")}</li>
                ))}
              </ul>
            </div>
          );
        }
        return (
          <p key={i} className="whitespace-pre-line">
            {par}
          </p>
        );
      })}
    </div>
  );
}

/** «Что нового»: лента обновлений платформы, новые сверху; фильтр по теме — ?tag= */
export default async function NewsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [t, lang, sp] = await Promise.all([getT(), getLang(), props.searchParams]);
  const tag = typeof sp.tag === "string" && sp.tag in NEWS_TAGS ? (sp.tag as NewsTag) : undefined;
  const posts = await listNews(60, tag);
  const title = t("Что нового");
  const chip = (key: NewsTag | null, label: string) => (
    <Link
      key={key ?? "all"}
      href={key ? `/news?tag=${key}` : "/news"}
      scroll={false}
      aria-current={(key ?? undefined) === tag ? "page" : undefined}
      className={cn(
        "inline-flex h-9 shrink-0 items-center rounded-full px-4 text-[14px] font-semibold transition-colors",
        (key ?? undefined) === tag ? "bg-accent-dim text-accent shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-pill text-fg hover:bg-ink/[0.14]",
      )}
    >
      {label}
    </Link>
  );
  return (
    <Container className="space-y-5 pb-12 pt-6">
      {(await newUi()) ? <PageHead title={title} map="de_inferno" /> : <PageTitle>{title}</PageTitle>}
      <nav className="flex gap-1.5 overflow-x-auto p-0.5 [scrollbar-width:none]" aria-label={t("Темы")}>
        {chip(null, t("Все"))}
        {(Object.keys(NEWS_TAGS) as NewsTag[]).map((k) => chip(k, t(NEWS_TAGS[k])))}
      </nav>
      {posts.length === 0 ? (
        <p className="py-10 text-center text-fg-3">{t("Пока записей нет")}</p>
      ) : (
        <ol className="space-y-4">
          {posts.map((p) => (
            <li key={p.id} id={`n${p.id}`} className="scroll-mt-24 rounded-card bg-surface p-5 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] sm:p-6">
              <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                <Link href={`/news?tag=${p.tag}`} className="rounded-tiny bg-accent-dim px-2 py-0.5 font-semibold text-accent">
                  {t(NEWS_TAGS[p.tag] ?? NEWS_TAGS.site)}
                </Link>
                <time dateTime={p.published_at} className="text-fg-3">
                  {formatDate(p.published_at, lang)}
                </time>
              </div>
              <h2 className="mb-3 font-[family-name:var(--font-names)] text-[21px] font-extrabold leading-tight text-fg">
                <a href={`#n${p.id}`}>{p.title}</a>
              </h2>
              <Body text={p.body} />
              {p.images?.length > 0 && (
                <div className={cn("mt-4 grid gap-3", p.images.length > 1 && "sm:grid-cols-2")}>
                  {p.images.map((src) => (
                    <a key={src} href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-control shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
                      {/* eslint-disable-next-line @next/next/no-img-element -- снимки экрана из /public/news и хранилища */}
                      <img src={src} alt={p.title} loading="lazy" className="block h-auto w-full" />
                    </a>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </Container>
  );
}
