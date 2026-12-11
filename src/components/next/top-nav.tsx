"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/components/ds";
import { isActive, type NavItem } from "@/components/shell/nav";
import type { NavData } from "@/app/api/nav/route";
import { useNavSection } from "@/components/shell/section";
import { mapLabel } from "@/lib/maps";
import { useT } from "@/lib/i18n/client";
import { tr } from "@/lib/i18n/core";

/*
 * Разделы новой версии в строке шапки: четыре пункта вместо десяти. «Играть» открывает режимы косыми пластинами
 * с фото карт, «Матчи» — последние игры со счётом, «Игроки» — тройка сезона с фото; у обоих рядом список разделов.
 * Главная — логотип.
 */
type Play = NavItem & { hint: string; map: string };
const PLAY: Play[] = [
  { href: "/quick", label: tr("Быстрая игра"), match: ["/quick"], hint: tr("Соло, 5 на 5, рейтинг FP"), map: "de_mirage" },
  { href: "/twenty", label: tr("Микс"), match: ["/twenty"], hint: tr("Сборы с капитанами"), map: "de_inferno" },
  { href: "/lobbies", label: tr("Лобби"), match: ["/lobbies", "/lobby"], hint: tr("Своя игра с друзьями"), map: "de_dust2" },
  { href: "/tournaments", label: tr("Турниры"), match: ["/tournaments"], hint: tr("Сетки и командные матчи"), map: "de_nuke" },
];
const MATCHES: NavItem[] = [
  { href: "/matches", label: tr("Все матчи"), match: ["/matches"] },
  { href: "/moments", label: tr("Моменты"), match: ["/moments"] },
];
const PLAYERS: NavItem[] = [
  { href: "/stats", label: tr("Рейтинг игроков"), match: ["/stats", "/players"] },
  { href: "/ranking", label: tr("Рейтинг команд"), match: ["/ranking"] },
  { href: "/teams", label: tr("Команды"), match: ["/teams", "/team", "/join"] },
  { href: "/find", label: tr("Поиск команды"), match: ["/find"] },
];
const GROUPS: { key: string; label: string; items: NavItem[] }[] = [
  { key: "play", label: tr("Играть"), items: PLAY },
  { key: "matches", label: tr("Матчи"), items: MATCHES },
  { key: "players", label: tr("Игроки"), items: PLAYERS },
];

export function TopNav({ images = {} }: { images?: Record<string, string> }) {
  const pathname = usePathname();
  const section = useNavSection() ?? pathname;
  const t = useT();
  const nav = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [data, setData] = useState<NavData | null>(null);
  const asked = useRef(false);
  // мышь: смена и закрытие меню — с задержкой. Путь к пластине наискосок задевает соседний пункт или край шапки,
  // и меню не должно пропадать из-под курсора. Вернулся в своё меню — отложенное отменяется
  const later = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (later.current) clearTimeout(later.current);
    later.current = null;
  };
  const defer = (fn: () => void, ms: number) => {
    cancel();
    later.current = setTimeout(() => {
      later.current = null;
      fn();
    }, ms);
  };
  useEffect(() => cancel, []);
  const close = () => {
    cancel();
    setOpen(null);
  };
  // пластины с играми и игроками нужны только тем, кто открыл меню, — спрашиваем один раз на первом открытии
  const show = (key: string) => {
    cancel();
    setOpen(key);
    if (asked.current) return;
    asked.current = true;
    fetch("/api/nav")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: NavData | null) => d && setData(d))
      .catch(() => {});
  };

  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => !nav.current?.contains(e.target as Node) && setOpen(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      nav.current?.querySelector<HTMLElement>("[aria-expanded=true]")?.focus();
      setOpen(null);
    };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", out);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <nav ref={nav} className="nx-nav" aria-label={t("Основное меню")}>
      {GROUPS.map((g) => {
        const on = g.items.some((i) => isActive(section, i));
        const shown = open === g.key;
        return (
          <div
            key={g.key}
            className="nx-nav-group"
            onPointerEnter={(e) => {
              if (e.pointerType !== "mouse") return;
              if (open && open !== g.key) defer(() => show(g.key), 200);
              else show(g.key);
            }}
            onPointerMove={(e) => {
              // идёт вниз через соседний пункт — к открытому меню, а не за новым
              if (e.pointerType === "mouse" && later.current && open && open !== g.key && e.movementY > 0) defer(() => show(g.key), 200);
            }}
            onPointerLeave={(e) => e.pointerType === "mouse" && defer(() => setOpen(null), 350)}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen((x) => (x === g.key ? null : x))}
          >
            <button type="button" aria-expanded={shown} className={cn(on && "nx-on")} onClick={(e) => (shown && e.detail === 0 ? close() : show(g.key))}>
              {t(g.label)}
              <ChevronDown className="size-4" aria-hidden />
            </button>
            {shown && (
              <div className="nx-nav-drop">
                {g.key === "play" &&
                  PLAY.map((i) => (
                    <Link key={i.href} href={i.href} onClick={close} aria-current={isActive(section, i) ? "page" : undefined} className="nx-nav-slat">
                      {images[i.map] && (
                        // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                        <img src={images[i.map]} alt="" />
                      )}
                      <strong>{t(i.label)}</strong>
                      <small>{t(i.hint)}</small>
                    </Link>
                  ))}
                {g.key === "matches" &&
                  data?.games.map((m) => (
                    <Link key={m.id} href={`/lobbies/games/${m.id}`} onClick={close} className="nx-nav-slat nx-nav-game">
                      {m.map && images[m.map] && (
                        // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                        <img src={images[m.map]} alt="" />
                      )}
                      <em>{m.series ?? (m.map ? mapLabel(m.map) : "")}</em>
                      {([0, 1] as const).map((k) => (
                        <span key={k} className={cn(m.score[k] < m.score[1 - k] && "nx-behind")}>
                          <strong>{m.names[k]}</strong>
                          <b>{m.score[k]}</b>
                        </span>
                      ))}
                    </Link>
                  ))}
                {g.key === "players" &&
                  data?.top.map((p, k) => (
                    <Link key={p.steam_id} href={`/players/${p.steam_id}`} onClick={close} className="nx-nav-slat nx-nav-top">
                      {p.avatar && (
                        // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                        <img src={p.avatar.replace(/_medium\.jpg$/, "_full.jpg")} alt="" />
                      )}
                      <i>{k + 1}</i>
                      <strong>{p.nickname}</strong>
                      <small>
                        {t("рейтинг Микса")} <b>{p.rating.toFixed(2)}</b>
                      </small>
                    </Link>
                  ))}
                {g.key !== "play" && (
                  <div className="nx-nav-slat nx-nav-list">
                    {g.items.map((i) => (
                      <Link key={i.href} href={i.href} onClick={close} aria-current={isActive(section, i) ? "page" : undefined}>
                        {t(i.label)}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      <Link href="/news" className="nx-nav-link" aria-current={section === "/news" ? "page" : undefined}>
        {t("Новости")}
      </Link>
    </nav>
  );
}
