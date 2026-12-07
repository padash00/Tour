"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/components/ds";

/**
 * Вкладки без запроса к серверу: все панели уже в HTML (страница из кэша CDN),
 * переключение мгновенное. Панели — элементы с data-tab="<key>" внутри [data-tabs-scope={scope}].
 * Активная вкладка хранится в ?tab= (ссылки на вкладки продолжают работать).
 * Выглядит как ContextNav (F16 DS); sticky — прилипает под оболочкой сайта (--shell-h).
 */
export function ClientTabs({
  scope,
  items,
  defaultKey,
  param = "tab",
  aside,
  sticky,
}: {
  scope: string;
  items: { key: string; label: ReactNode }[];
  defaultKey: string;
  param?: string;
  aside?: ReactNode;
  sticky?: boolean;
}) {
  const [active, setActive] = useState(defaultKey);

  // вкладка из адреса — после загрузки
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get(param);
    const first = fromUrl && items.some((i) => i.key === fromUrl) ? setTimeout(() => setActive(fromUrl), 0) : null;
    const onPop = () => {
      const k = new URLSearchParams(window.location.search).get(param);
      setActive(k && items.some((i) => i.key === k) ? k : defaultKey);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      if (first) clearTimeout(first);
      window.removeEventListener("popstate", onPop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.querySelectorAll<HTMLElement>(`[data-tabs-scope="${scope}"] > [data-tab]`).forEach((el) => {
      const key = el.dataset.tab ?? "";
      el.hidden = key !== active;
      el.id = `${scope}-panel-${key}`;
      el.setAttribute("role", "tabpanel");
      el.setAttribute("aria-labelledby", `${scope}-tab-${key}`);
      el.tabIndex = 0;
    });
  }, [active, scope]);

  const select = (key: string) => {
    setActive(key);
    const url = new URL(window.location.href);
    if (key === defaultKey) url.searchParams.delete(param);
    else url.searchParams.set(param, key);
    window.history.pushState(window.history.state, "", url);
  };

  return (
    <div className={cn("ds-tabs border-b border-line-subtle", sticky && "sticky top-[var(--shell-h)] z-30 bg-bg/90 backdrop-blur-md")}>
      <div className="flex items-end justify-between gap-4">
        <div role="tablist" className="-mb-px flex min-w-0 gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.map((t) => (
            <button
              key={t.key}
              id={`${scope}-tab-${t.key}`}
              type="button"
              role="tab"
              aria-selected={t.key === active}
              aria-controls={`${scope}-panel-${t.key}`}
              tabIndex={t.key === active ? 0 : -1}
              onClick={() => select(t.key)}
              onKeyDown={(e) => {
                const index = items.findIndex((item) => item.key === t.key);
                let next = index;
                if (e.key === "ArrowRight") next = (index + 1) % items.length;
                else if (e.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
                else if (e.key === "Home") next = 0;
                else if (e.key === "End") next = items.length - 1;
                else return;
                e.preventDefault();
                const key = items[next].key;
                select(key);
                document.getElementById(`${scope}-tab-${key}`)?.focus();
              }}
              className={cn(
                "inline-flex h-14 shrink-0 items-center whitespace-nowrap border-b-[3px] px-4 text-[16px] font-semibold transition-colors duration-[var(--dur-hover)]",
                t.key === active ? "border-accent text-fg" : "border-transparent text-fg-3 hover:text-fg",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        {aside && <div className="hidden shrink-0 sm:block">{aside}</div>}
      </div>
    </div>
  );
}

/** Панель вкладки: на сервере видна только вкладка по умолчанию, остальные скрыты до гидратации */
export function TabPanel({ tab, defaultKey, children, className }: { tab: string; defaultKey: string; children: ReactNode; className?: string }) {
  return (
    <div data-tab={tab} hidden={tab !== defaultKey} className={className}>
      {children}
    </div>
  );
}
