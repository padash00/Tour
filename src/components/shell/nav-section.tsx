"use client";

import { useSetNavSection } from "./section";

/** Для серверных страниц: какой раздел меню подсветить, если он не совпадает с адресом (игра «Микса» лежит под /lobbies) */
export function NavSection({ href }: { href: string | null }) {
  useSetNavSection(href);
  return null;
}
