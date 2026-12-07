"use client";

import { Bell, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { myNotifications } from "@/app/actions/notifications";
import { markNotificationRead, markNotificationsRead } from "@/app/actions/profile";
import { Button, cn } from "@/components/ds";
import { KIND, kindOf, linesOf, titleOf } from "@/components/notifications/kind";
import { refreshViewer } from "@/components/viewer";
import { useT } from "@/lib/i18n/client";
import { intlLocale } from "@/lib/i18n/core";
import type { Notification } from "@/lib/types";

const TZ = "Asia/Almaty";
/** адрес, по которому панель открывается сама: сюда ведут старые ссылки на страницу уведомлений */
export const OPEN_PARAM = "notifications";

/** Колокольчик новой версии: уведомления открываются панелью поверх страницы, отдельной страницы нет */
export function NotificationsButton({ unread }: { unread: number }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const bell = useRef<HTMLButtonElement>(null);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  // грузим ещё при наведении: к нажатию список обычно уже готов, окно не прыгает
  const load = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    myNotifications()
      .then((list) => {
        setItems(list);
        setFailed(false);
      })
      .catch(() => setFailed(true))
      .finally(() => {
        busy.current = false;
      });
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(OPEN_PARAM)) return;
    url.searchParams.delete(OPEN_PARAM);
    window.history.replaceState(window.history.state, "", url);
    const id = setTimeout(() => {
      load();
      setOpen(true);
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  return (
    <>
      <button
        ref={bell}
        type="button"
        onPointerEnter={load}
        onClick={() => {
          if (!open) load();
          setOpen(!open);
        }}
        aria-haspopup="dialog" aria-expanded={open} className="relative grid size-10 place-items-center rounded-full bg-pill text-fg transition-colors hover:bg-ink/[0.14]" aria-label={unread > 0 ? t("Уведомления: {n} новых", { n: unread }) : t("Уведомления")}>
        <Bell className="size-[18px]" />
        {unread > 0 && <span className="num absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold text-accent-ink ring-2 ring-shell">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && createPortal(<Panel bell={bell} items={items} setItems={setItems} failed={failed} onClose={close} unread={unread} />, document.body)}
    </>
  );
}

function Panel({ bell, items, setItems, failed, onClose, unread }: { bell: React.RefObject<HTMLButtonElement | null>; items: Notification[] | null; setItems: React.Dispatch<React.SetStateAction<Notification[] | null>>; failed: boolean; onClose: () => void; unread: number }) {
  const t = useT();
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);
  const [fresh, setFresh] = useState(false);

  // окно стоит под колокольчиком и едет за шапкой, когда страницу прокручивают
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const place = () => {
      const b = bell.current?.getBoundingClientRect();
      if (!b || window.innerWidth < 761) {
        el.style.removeProperty("top");
        el.style.removeProperty("right");
        return;
      }
      el.style.top = `${b.bottom + 14}px`;
      el.style.right = `${Math.max(16, document.documentElement.clientWidth - b.right - 24)}px`;
    };
    place();
    el.focus({ preventScroll: true });
    el.animate([{ opacity: 0, transform: "translateY(-10px)" }, { opacity: 1, transform: "none" }], { duration: 170, easing: "cubic-bezier(.2,.8,.2,1)" });
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [bell]);

  useEffect(() => {
    const button = bell.current;
    const outside = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!panel.current?.contains(at) && !button?.contains(at)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      button?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [bell, onClose]);

  const loc = intlLocale(t.lang);
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString(loc, { timeZone: TZ, day: "numeric", month: "long" });
  const now = new Date();
  const label = (day: string) => (day === dayOf(now.toISOString()) ? t("Сегодня") : day === dayOf(new Date(now.getTime() - 86_400_000).toISOString()) ? t("Вчера") : day);
  const list = (items ?? []).filter((n) => !fresh || !n.read_at);
  const days = [...new Set(list.map((n) => dayOf(n.created_at)))];

  const open = async (n: Notification) => {
    if (!n.read_at) {
      setItems((v) => v?.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)) ?? v);
      await markNotificationRead(n.id).catch(() => null);
      void refreshViewer();
    }
    if (n.link) {
      onClose();
      router.push(n.link);
    }
  };
  const readAll = async () => {
    const r = await markNotificationsRead().catch(() => ({ error: "x" }));
    if (r?.error) return;
    setItems((v) => v?.map((x) => ({ ...x, read_at: x.read_at ?? new Date().toISOString() })) ?? v);
    void refreshViewer();
  };

  return (
    <div className="nx-notes">
      <div ref={panel} tabIndex={-1} role="dialog" aria-label={t("Уведомления")}>
        <header>
          <h2>{t("Уведомления")}</h2>
          <button type="button" onClick={onClose} aria-label={t("Закрыть")}>
            <X className="size-5" />
          </button>
        </header>
        <div className="nx-notes-bar">
          <div className="nx-seg">
            <button type="button" aria-pressed={!fresh} onClick={() => setFresh(false)}>
              {t("Все")}
            </button>
            <button type="button" aria-pressed={fresh} onClick={() => setFresh(true)}>
              {t("Новые")}
            </button>
          </div>
          {(unread > 0 || items?.some((n) => !n.read_at)) && (
            <Button size="sm" variant="ghost" onClick={readAll}>
              {t("Прочитать все")}
            </Button>
          )}
        </div>
        <div className="nx-notes-list">
          {failed && <p className="nx-notes-empty">{t("Не получилось загрузить. Закройте и откройте ещё раз.")}</p>}
          {!items && !failed && Array.from({ length: 5 }, (_, i) => <div key={i} className="nx-notes-wait" aria-hidden />)}
          {items && list.length === 0 && <p className="nx-notes-empty">{fresh ? t("Всё прочитано") : t("Уведомлений пока нет")}</p>}
          {days.map((day) => (
            <section key={day}>
              <h3>{label(day)}</h3>
              {list
                .filter((n) => dayOf(n.created_at) === day)
                .map((n) => {
                  const k = KIND[kindOf(n)];
                  const text = n.body ? linesOf(n.body) : [];
                  return (
                    <button key={n.id} type="button" className={cn("nx-notice", !n.read_at && "nx-fresh")} onClick={() => open(n)}>
                      <span aria-hidden>{k.icon}</span>
                      <span>
                        <strong>{titleOf(n)}</strong>
                        {text.slice(0, 2).map((x, i) => (
                          <small key={i}>{x}</small>
                        ))}
                      </span>
                      <time dateTime={n.created_at}>{new Date(n.created_at).toLocaleTimeString(loc, { timeZone: TZ, hour: "2-digit", minute: "2-digit" })}</time>
                    </button>
                  );
                })}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
