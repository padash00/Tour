import type { T } from "./i18n/core";
import { mapLabel } from "./maps";
import type { FeedItem } from "./club-feed";

/** Что случилось — одной фразой после ника: «сделал эйс · Mirage» */
export function feedText(x: Pick<FeedItem, "kind" | "value" | "label" | "map">, t: T): string {
  const what =
    x.kind === "ace"
      ? Number(x.value) > 1
        ? t("сделал эйсов за карту: {n}", { n: x.value })
        : t("сделал эйс")
      : x.kind === "kills"
        ? t("убийств за карту: {n}", { n: x.value })
        : x.kind === "rating"
          ? t("сыграл карту с рейтингом {n}", { n: x.value })
          : x.kind === "clutch"
            ? t("выиграл клатчей за карту: {n}", { n: x.value })
            : x.kind === "adr"
              ? t("ADR {n} за карту", { n: x.value })
              : x.kind === "hs"
                ? t("убийств в голову за карту: {n}", { n: x.value })
                : x.kind === "record"
                  ? t("новый рекорд Микса — {label}: {n}", { label: t(x.label ?? "").toLowerCase(), n: x.value })
                  : x.kind === "achievement"
                    ? t("получил достижение «{label}»", { label: t(x.label ?? "") })
                    : t("новый хайлайт");
  return x.map ? `${what} · ${mapLabel(x.map)}` : what;
}
