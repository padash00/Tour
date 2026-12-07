"use client";

import { noChrome } from "@/components/shell/nav";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/*
 * Переход между страницами новой версии: лента закрывает экран → под ней меняется страница → лента уходит дальше вправо.
 * Нажатие на ссылку придерживаем, пока экран не закрыт, и затем повторяем: все обработчики самой ссылки срабатывают как обычно.
 * Вкладки внутри страницы (меняется только ?tab=) и кнопка «Назад» открываются сразу, без ленты.
 * Анимация запускается из кода, а не стилями: у части игроков анимации Windows выключены, и владелец клуба попросил
 * показывать переход всем.
 */

const IN_MS = 420;
const OUT_MS = 620;
/** страница так и не открылась (сеть, ошибка) — экран закрытым не оставляем */
const GIVE_UP_MS = 6000;
const FLAG = "f16_switch";

// в кадрах только transform: такую анимацию видеокарта ведёт отдельно, даже когда страница занята отрисовкой
const enter = [{ transform: "translate3d(-100%,0,0)" }, { transform: "translate3d(0,0,0)" }];
const leave = [{ transform: "translate3d(0,0,0)" }, { transform: "translate3d(100%,0,0)" }];

/** Новая страница нарисована и поток свободен — только тогда убираем ленту, чтобы она не дёргалась. Дольше полсекунды не ждём */
function whenIdle(run: () => void) {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    requestAnimationFrame(() => requestAnimationFrame(run));
  };
  const idle = typeof requestIdleCallback === "function" ? requestIdleCallback(go, { timeout: 500 }) : window.setTimeout(go, 120);
  return () => {
    done = true;
    if (typeof cancelIdleCallback === "function") cancelIdleCallback(idle);
    else window.clearTimeout(idle);
  };
}

export function PageMotion() {
  const pathname = usePathname();
  const cover = useRef<HTMLDivElement>(null);
  const state = useRef<{ closed: Animation | null; timer: number; replay: boolean }>({ closed: null, timer: 0, replay: false });
  const last = useRef(pathname);

  const open = () => {
    const s = state.current;
    if (!s.closed) return;
    window.clearTimeout(s.timer);
    const was = s.closed;
    s.closed = null;
    const el = cover.current;
    const out = el?.animate(leave, { duration: OUT_MS, easing: "cubic-bezier(.65,0,.35,1)", fill: "forwards" });
    was.cancel();
    out?.finished
      .then(() => {
        // пока лента уезжала, могли нажать следующую ссылку
        if (el && !state.current.closed) el.style.visibility = "hidden";
        out.cancel();
      })
      .catch(() => {});
  };

  useEffect(() => {
    const s = state.current;
    const onClick = (e: MouseEvent) => {
      if (s.replay || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !cover.current || (a.target && a.target !== "_self") || a.hasAttribute("download") || a.origin !== location.origin) return;
      // та же страница (вкладка, якорь) и адреса, которые отдают файл или вход, — без ленты
      if (a.pathname === location.pathname || a.pathname.startsWith("/api/") || a.pathname.endsWith("/demo")) return;
      // пульт, ТВ и экраны трансляции живут без ленты
      if (noChrome(location.pathname) || noChrome(a.pathname)) return;
      e.preventDefault();
      e.stopPropagation();
      if (s.closed) return;
      cover.current.style.visibility = "visible";
      const anim = cover.current.animate(enter, { duration: IN_MS, easing: "cubic-bezier(.5,0,.2,1)", fill: "forwards" });
      s.closed = anim;
      s.timer = window.setTimeout(open, GIVE_UP_MS);
      anim.finished
        .then(() => {
          s.replay = true;
          a.click();
          s.replay = false;
        })
        .catch(() => {});
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.clearTimeout(s.timer);
    };
  }, []);

  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    if (!state.current.closed) return;
    return whenIdle(open);
  }, [pathname]);

  return (
    <div ref={cover} className="nx-cover" aria-hidden>
      <i />
      {/* eslint-disable-next-line @next/next/no-img-element -- логотип из папки сайта */}
      <img src="/brand/f16-arena-white.svg" alt="" />
    </div>
  );
}

// ───────────────────────── смена старой и новой версии

const EASE = "cubic-bezier(.7,0,.2,1)";

function shutters() {
  const box = document.createElement("div");
  box.className = "nx-shutters";
  box.setAttribute("aria-hidden", "true");
  box.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
  document.body.append(box);
  return box;
}

/** Закрыть экран лентами и перезагрузить страницу уже в другой версии */
export async function switchVersion() {
  const box = shutters();
  try {
    sessionStorage.setItem(FLAG, "1");
  } catch {}
  await Promise.all([...box.children].map((el, i) => el.animate([{ transform: "translateX(-140%) skewX(-20deg)" }, { transform: "translateX(0) skewX(-20deg)" }], { duration: 520, delay: i * 110, easing: EASE, fill: "both" }).finished)).catch(() => {});
  window.location.reload();
}

/** После перезагрузки ленты уходят вправо */
export function SwitchReveal() {
  useEffect(() => {
    let on = false;
    try {
      on = sessionStorage.getItem(FLAG) === "1";
      sessionStorage.removeItem(FLAG);
    } catch {}
    if (!on) return;
    const box = shutters();
    const parts = [...box.children].reverse().map((el, i) => el.animate([{ transform: "translateX(0) skewX(-20deg)" }, { transform: "translateX(140%) skewX(-20deg)" }], { duration: 620, delay: 100 + i * 110, easing: EASE, fill: "both" }).finished);
    void Promise.all(parts)
      .catch(() => {})
      .then(() => box.remove());
  }, []);
  return null;
}
