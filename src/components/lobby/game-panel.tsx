"use client";

import { useState } from "react";
import * as A from "@/app/actions/lobby";
import { Confirm } from "@/components/lobby/confirm";
import type { LiveStat, LobbyView } from "@/lib/lobby-view";
import { mapLabel } from "@/lib/maps";
import { MapThumb } from "./settings";
import { Button, CriticalSurface, FeatureSurface, cn } from "@/components/ds";
import { Countdown } from "./countdown";
import { CopyConnect } from "../copy-connect";
import { Avatar } from "../ui";
import type { Run } from "./use-lobby-view";
import { useT } from "@/lib/i18n/client";

/** Адрес сервера виден, кнопка копирует его — как на FACEIT */
function ConnectBox({ address, label }: { address: string; label?: string }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <CopyConnect
        address={address}
        label={
          label ? t("Скопировать {label}", { label }) : t("Скопировать IP")
        }
      />
      <code className="num select-all rounded-control border border-line bg-shell px-3 py-2.5 text-[14px] text-fg-2">
        connect {address}
      </code>
    </div>
  );
}

type StatCol = {
  label: string;
  hint?: string;
  value: (r: LiveStat) => string | number;
  num?: (r: LiveStat) => number;
};
const kd = (r: LiveStat) => (r.deaths ? r.kills / r.deaths : r.kills);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

/**
 * Вкладка «Статистика» идущей карты: лучшие игроки карточками и таблицы по командам с разделами.
 * Цифры обновляются после каждого раунда; лучшее значение в колонке подсвечено золотым.
 */
const weaponName = (w: string) =>
  w
    .replace("_silencer_off", "")
    .replace("_silencer", "-S")
    .replace("hkp2000", "p2000")
    .replace("galilar", "galil")
    .toUpperCase();

export function LiveStats({
  rows,
  team1,
  team2,
  avatars,
  duels,
}: {
  rows: LiveStat[];
  team1: string;
  team2: string;
  avatars?: Map<string, string | null>;
  duels?: [string, string, number][] | null;
}) {
  const t = useT();
  const [view, setView] = useState<
    | "general"
    | "aim"
    | "nades"
    | "entry"
    | "clutch"
    | "multi"
    | "weapons"
    | "duels"
  >("general");
  const views: Record<typeof view, { label: string; cols: StatCol[] }> = {
    general: {
      label: t("Общее"),
      cols: [
        {
          label: "K",
          hint: t("Убийства"),
          value: (r) => r.kills,
          num: (r) => r.kills,
        },
        { label: "D", hint: t("Смерти"), value: (r) => r.deaths },
        {
          label: "A",
          hint: t("Помощь в убийстве"),
          value: (r) => r.assists,
          num: (r) => r.assists,
        },
        {
          label: "ADR",
          hint: t("Средний урон за раунд"),
          value: (r) => r.adr,
          num: (r) => r.adr,
        },
        {
          label: "KAST",
          value: (r) => (r.kast === null ? "—" : `${r.kast}%`),
          num: (r) => r.kast ?? 0,
        },
        { label: "MVP", value: (r) => r.mvp, num: (r) => r.mvp },
      ],
    },
    aim: {
      label: t("Аим"),
      cols: [
        {
          label: "K/D",
          hint: t("Убийств на смерть"),
          value: (r) => kd(r).toFixed(2),
          num: kd,
        },
        {
          label: "K/R",
          hint: t("Убийств за раунд"),
          value: (r) => (r.rounds ? r.kills / r.rounds : 0).toFixed(2),
          num: (r) => (r.rounds ? r.kills / r.rounds : 0),
        },
        {
          label: "HS",
          hint: t("Убийства в голову"),
          value: (r) => r.hsKills,
          num: (r) => r.hsKills,
        },
        {
          label: "HS%",
          value: (r) => `${r.hs}%`,
          num: (r) => (r.kills >= 5 ? r.hs : 0),
        },
        {
          label: "ADR",
          hint: t("Средний урон за раунд"),
          value: (r) => r.adr,
          num: (r) => r.adr,
        },
      ],
    },
    nades: {
      label: t("Гранаты"),
      cols: [
        {
          label: t("Урон"),
          hint: t("Урон гранатами"),
          value: (r) => r.utilDamage,
          num: (r) => r.utilDamage,
        },
        {
          label: t("Ослепил"),
          hint: t("Ослеплено соперников"),
          value: (r) => r.flashed,
          num: (r) => r.flashed,
        },
        {
          label: t("Флеш-ассисты"),
          hint: t("Убийства ослеплённых им соперников"),
          value: (r) => r.flashAssists,
          num: (r) => r.flashAssists,
        },
        {
          label: t("Своих"),
          hint: t("Ослеплено своих"),
          value: (r) => r.teamFlashed,
        },
        {
          label: t("Бомб"),
          hint: t("Поставлено бомб"),
          value: (r) => r.plants,
          num: (r) => r.plants,
        },
        {
          label: t("Разминир."),
          hint: t("Разминировано бомб"),
          value: (r) => r.defuses,
          num: (r) => r.defuses,
        },
      ],
    },
    entry: {
      label: t("Открытия и трейды"),
      cols: [
        {
          label: t("Первые убийства"),
          hint: t("Первое убийство в раунде"),
          value: (r) => r.firstKills,
          num: (r) => r.firstKills,
        },
        {
          label: t("Первые смерти"),
          hint: t("Погиб первым в раунде"),
          value: (r) => r.firstDeaths,
        },
        {
          label: "+/−",
          hint: t("Первые убийства минус первые смерти"),
          value: (r) =>
            r.firstKills - r.firstDeaths > 0
              ? `+${r.firstKills - r.firstDeaths}`
              : r.firstKills - r.firstDeaths,
          num: (r) => r.firstKills - r.firstDeaths,
        },
        {
          label: t("Трейды"),
          hint: t("Отомстил за товарища в течение 5 секунд"),
          value: (r) => r.tradeKills,
          num: (r) => r.tradeKills,
        },
        {
          label: "KAST",
          value: (r) => (r.kast === null ? "—" : `${r.kast}%`),
          num: (r) => r.kast ?? 0,
        },
      ],
    },
    clutch: {
      label: t("Клатчи"),
      cols: [
        {
          label: t("Всего"),
          hint: t("Выиграно клатчей"),
          value: (r) => sum(r.clutch),
          num: (r) => sum(r.clutch),
        },
        ...([0, 1, 2, 3, 4] as const).map((i): StatCol => ({
          label: `1v${i + 1}`,
          value: (r) => r.clutch[i],
          num: (r) => r.clutch[i],
        })),
      ],
    },
    multi: {
      label: t("Мультикиллы"),
      cols: [
        {
          label: t("Всего"),
          hint: t("Раунды с двумя и более убийствами"),
          value: (r) => sum(r.multi),
          num: (r) => sum(r.multi),
        },
        ...([0, 1, 2, 3] as const).map((i): StatCol => ({
          label: `${i + 2}K`,
          value: (r) => r.multi[i],
          num: (r) => r.multi[i],
        })),
      ],
    },
    weapons: { label: t("Оружие"), cols: [] },
    duels: { label: t("Дуэли"), cols: [] },
  };
  const duelOf = new Map((duels ?? []).map(([a, b, n]) => [`${a}>${b}`, n]));
  const t1 = rows.filter((r) => r.team === 1);
  const t2 = rows.filter((r) => r.team === 2);
  const person = (r: LiveStat) => (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar src={avatars?.get(r.steam_id)} name={r.name} size={28} />
      <span className="truncate font-medium text-fg">{r.name}</span>
    </span>
  );
  // KAST сервер по ходу карты присылает не всегда: пустую колонку не показываем
  const cols = views[view].cols.filter(
    (c) => c.label !== "KAST" || rows.some((r) => r.kast !== null),
  );
  const best = cols.map((c) => (c.num ? Math.max(0, ...rows.map(c.num)) : 0));
  const top = (f: (r: LiveStat) => number) =>
    rows.length ? rows.reduce((a, b) => (f(b) > f(a) ? b : a)) : null;
  const mvp = top((r) => r.rating);
  const nameOfTeam = (r: LiveStat) => (r.team === 1 ? team1 : team2);
  const leaders = [
    {
      who: top((r) => r.kills),
      value: (r: LiveStat) => String(r.kills),
      text: t("убийств"),
      tag: t("Главный фрагер"),
    },
    {
      who: top((r) => (r.kills >= 5 ? r.hs : 0)),
      value: (r: LiveStat) => `${r.hs}%`,
      text: t("в голову"),
      tag: t("Снайпер"),
    },
    {
      who: top((r) => r.utilDamage),
      value: (r: LiveStat) => String(r.utilDamage),
      text: t("урона гранатами"),
      tag: t("Гренадёр"),
    },
  ].filter((l) => l.who && l.value(l.who) !== "0" && l.value(l.who) !== "0%");

  return (
    <div className="space-y-4">
      {mvp && mvp.rounds > 0 && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="relative flex items-center overflow-hidden rounded-surface border border-gold/50 bg-surface p-4 shadow-[inset_0_0_60px_-30px_var(--color-gold)] sm:p-5">
            <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-4">
              <div className="flex min-w-0 items-center gap-4">
                <span className="shrink-0 rounded-full shadow-[0_0_0_2px_var(--color-gold)]">
                  <Avatar
                    src={avatars?.get(mvp.steam_id)}
                    name={mvp.name}
                    size={72}
                  />
                </span>
                <div className="min-w-0">
                  <div className="text-[28px] font-extrabold italic leading-none tracking-[0.02em] text-gold">
                    MVP
                  </div>
                  <div className="mt-1.5 truncate text-[18px] font-semibold text-fg">
                    {mvp.name}
                  </div>
                  <div className="truncate text-meta text-fg-3">
                    {nameOfTeam(mvp)}
                  </div>
                </div>
              </div>
              <div className="ml-auto grid grid-cols-5 gap-2">
                {(
                  [
                    [mvp.rating.toFixed(2), t("Рейтинг"), true],
                    [mvp.kills, t("Убийств")],
                    [mvp.deaths, t("Смертей")],
                    [mvp.assists, t("Помощь")],
                    [mvp.adr, "ADR"],
                  ] as [string | number, string, boolean?][]
                ).map(([value, label, gold]) => (
                  <span
                    key={label}
                    className={cn(
                      "min-w-[62px] rounded-control px-2 py-2.5 text-center",
                      gold ? "bg-gold/[0.16]" : "bg-ink/[0.05]",
                    )}
                  >
                    <span
                      className={cn(
                        "num block text-[20px] font-extrabold italic leading-none",
                        gold ? "text-gold" : "text-fg",
                      )}
                    >
                      {value}
                    </span>
                    <span className="mt-1.5 block text-[11px] leading-none text-fg-3">
                      {label}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-1">
            {leaders.map((l) => (
              <div
                key={l.tag}
                className="flex items-center gap-3 rounded-surface border border-line-subtle bg-surface px-4 py-2.5"
              >
                <span className="num min-w-[64px] text-[24px] font-extrabold italic leading-none text-fg">
                  {l.value(l.who!)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-fg">
                    {l.who!.name}
                  </span>
                  <span className="block truncate text-[12px] text-fg-3">
                    {l.text}
                  </span>
                </span>
                <span className="shrink-0 rounded-chip bg-gold/[0.14] px-2 py-0.5 text-[11px] font-semibold text-gold">
                  {l.tag}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div
        role="tablist"
        aria-label={t("Статистика")}
        className="flex flex-wrap gap-1 rounded-surface border border-line-subtle bg-surface p-1"
      >
        {(Object.keys(views) as (typeof view)[]).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={() => setView(key)}
            className={cn(
              "h-9 rounded-control px-4 text-[14px] font-medium transition-colors",
              view === key
                ? "bg-accent text-accent-ink"
                : "text-fg-2 hover:bg-ink/[0.05] hover:text-fg",
            )}
          >
            {views[key].label}
          </button>
        ))}
      </div>

      {view === "duels" && (
        <div className="overflow-x-auto rounded-surface border border-line-subtle bg-surface">
          {duelOf.size === 0 ? (
            <p className="px-4 py-4 text-[14px] text-fg-3">
              {t("Дуэли появятся через несколько секунд после первого раунда")}
            </p>
          ) : (
            <table className="w-full min-w-[640px] table-fixed text-[14px]">
              <thead>
                <tr>
                  <th className="w-[200px] px-4 py-3 text-left text-[12px] font-medium text-fg-3">
                    {t("слева — убил, справа — погиб")}
                  </th>
                  {t2.map((b) => (
                    <th key={b.steam_id} className="px-2 py-3 font-medium">
                      <span className="flex flex-col items-center gap-1.5">
                        <Avatar
                          src={avatars?.get(b.steam_id)}
                          name={b.name}
                          size={28}
                        />
                        <span className="max-w-full truncate text-[12px] text-fg-2">
                          {b.name}
                        </span>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t1.map((a) => (
                  <tr key={a.steam_id} className="border-t border-line-subtle">
                    <td className="px-4 py-2.5">{person(a)}</td>
                    {t2.map((b) => {
                      const won =
                        duelOf.get(`${a.steam_id}>${b.steam_id}`) ?? 0;
                      const lost =
                        duelOf.get(`${b.steam_id}>${a.steam_id}`) ?? 0;
                      return (
                        <td
                          key={b.steam_id}
                          className="px-2 py-2.5 text-center"
                        >
                          <span
                            className={cn(
                              "num inline-flex min-w-[58px] items-center justify-center gap-1 rounded-[6px] px-2 py-1.5 text-[14px] font-bold",
                              won > lost
                                ? "bg-ok/15"
                                : lost > won
                                  ? "bg-danger/15"
                                  : "bg-ink/[0.05]",
                            )}
                          >
                            <span
                              className={cn(
                                won > lost ? "text-ok" : "text-fg-2",
                              )}
                            >
                              {won}
                            </span>
                            <span className="text-fg-4">:</span>
                            <span
                              className={cn(
                                lost > won ? "text-danger" : "text-fg-2",
                              )}
                            >
                              {lost}
                            </span>
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {view === "weapons" &&
        ([t1, t2] as const).map((list, i) => (
          <div
            key={i}
            className="rounded-surface border border-line-subtle bg-surface"
          >
            <div className="px-4 py-3 text-[16px] font-semibold text-fg">
              {i === 0 ? team1 : team2}
            </div>
            {list.map((r) => (
              <div
                key={r.steam_id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-subtle px-4 py-2.5"
              >
                <span className="w-[200px] shrink-0">{person(r)}</span>
                <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                  {r.weapons.length ? (
                    r.weapons.map(([w, n], k) => (
                      <span
                        key={w}
                        className={cn(
                          "num rounded-[6px] px-2 py-1 text-[12.5px] font-semibold",
                          k === 0
                            ? "bg-gold/[0.16] text-gold"
                            : "bg-ink/[0.06] text-fg-2",
                        )}
                      >
                        {weaponName(w)}{" "}
                        <span className="font-extrabold">{n}</span>
                      </span>
                    ))
                  ) : (
                    <span className="text-[13px] text-fg-3">
                      {t("Убийств пока нет")}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        ))}

      {view !== "duels" &&
        view !== "weapons" &&
        ([1, 2] as const).map((team) => {
          const list = rows.filter((r) => r.team === team);
          return (
            <div
              key={team}
              className="min-w-0 overflow-x-auto rounded-surface border border-line-subtle bg-surface"
            >
              <table className="w-full min-w-[560px] table-fixed text-[14px]">
                <thead>
                  <tr className="text-micro uppercase tracking-[0.08em] text-fg-3">
                    <th className="px-4 py-3 text-left">
                      <span className="block truncate text-[16px] font-semibold normal-case tracking-normal text-fg">
                        {team === 1 ? team1 : team2}
                      </span>
                    </th>
                    <th className="w-[10%] px-3 py-3 text-right font-semibold">
                      {t("Рейтинг")}
                    </th>
                    {cols.map((c) => (
                      <th
                        key={c.label}
                        title={c.hint}
                        className="w-[11%] px-3 py-3 text-right font-semibold"
                      >
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr
                      key={r.steam_id}
                      className="border-t border-line-subtle transition-colors hover:bg-ink/[0.03]"
                    >
                      <td className="px-4 py-2.5">
                        <span className="flex min-w-0 items-center gap-3">
                          <Avatar
                            src={avatars?.get(r.steam_id)}
                            name={r.name}
                            size={28}
                          />
                          <span className="truncate font-medium text-fg">
                            {r.name}
                          </span>
                          {r.steam_id === mvp?.steam_id && r.rating >= 1 && (
                            <span className="shrink-0 rounded-[5px] bg-gold px-1.5 py-0.5 text-[10.5px] font-extrabold leading-none text-[#1a1400]">
                              MVP
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <span
                          className={cn(
                            "num inline-block min-w-[46px] rounded-[6px] px-2 py-1 text-center text-[13px] font-bold leading-none",
                            r.rating >= 1.1
                              ? "bg-ok/20 text-ok"
                              : r.rating < 0.9
                                ? "bg-danger/20 text-danger"
                                : "bg-ink/[0.08] text-fg",
                          )}
                        >
                          {r.rating.toFixed(2)}
                        </span>
                      </td>
                      {cols.map((c, i) => {
                        const isTop =
                          !!c.num && best[i] > 0 && c.num(r) === best[i];
                        return (
                          <td
                            key={c.label}
                            className="num px-3 py-3 text-right"
                          >
                            <span
                              className={cn(
                                isTop
                                  ? "rounded-[5px] bg-gold/[0.16] px-1.5 py-0.5 font-bold text-gold"
                                  : "text-fg-2",
                              )}
                            >
                              {c.value(r)}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {!list.length && (
                    <tr className="border-t border-line-subtle">
                      <td
                        colSpan={cols.length + 2}
                        className="px-4 py-4 text-fg-3"
                      >
                        {t("Цифры появятся после первого раунда")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          );
        })}
    </div>
  );
}

/** Хост: выбор карт заново — пока игре не назначен сервер. Галочка снимает ограничение времени на ход */
function RestartVeto({
  code,
  busy,
  run,
  untimedNow,
}: {
  code: string;
  busy: boolean;
  run: Run;
  untimedNow: boolean;
}) {
  const t = useT();
  const [untimed, setUntimed] = useState(untimedNow);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={busy}
        onClick={() => run(() => A.restartLobbyVeto(code, untimed))}
      >
        {t("Выбрать карты заново")}
      </Button>
      <label className="flex cursor-pointer items-center gap-2 text-meta text-fg-2">
        <input
          type="checkbox"
          className="size-4 accent-accent"
          checked={untimed}
          onChange={(e) => setUntimed(e.target.checked)}
        />
        {t("без ограничения времени")}
      </label>
    </>
  );
}

/** Метка стороны: CT — синяя, T — янтарная (цвета сторон из дизайн-системы) */
function SideTag({
  side,
  className,
}: {
  side: "ct" | "t";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-1.5 py-px text-[11px] font-bold uppercase leading-4 tracking-[0.06em]",
        side === "ct"
          ? "bg-side-ct/15 text-side-ct"
          : "bg-side-t/15 text-side-t",
        className,
      )}
    >
      {side === "ct" ? "CT" : "T"}
    </span>
  );
}

/** Стороны «по пикам»: под картами серии — кто за кого начинает; на решающей — ножевой */
function SeriesSides({ game }: { game: NonNullable<LobbyView["game"]> }) {
  const t = useT();
  if (!game.sides_by_pick || game.maps.length < 2) return null;
  return (
    <ol className="mt-5 grid gap-2 sm:grid-cols-3">
      {game.maps.map((m, i) => (
        <li
          key={m.map}
          className="rounded-control border border-line-subtle bg-shell px-3 py-2.5 text-left"
        >
          <div className="flex items-center justify-between gap-2 text-micro text-fg-3">
            <span>{t("Карта {n}", { n: i + 1 })}</span>
            {m.status === "live" && (
              <span className="font-semibold text-live">LIVE</span>
            )}
          </div>
          <div className="mt-0.5 truncate text-[14px] font-medium text-fg">
            {mapLabel(m.map)}
          </div>
          {m.ct ? (
            <div className="mt-1.5 grid gap-1 text-meta text-fg-2">
              <span className="flex min-w-0 items-center gap-1.5">
                <SideTag side="ct" />
                <span className="truncate">
                  {m.ct === 1 ? game.team1.name : game.team2.name}
                </span>
              </span>
              <span className="flex min-w-0 items-center gap-1.5">
                <SideTag side="t" />
                <span className="truncate">
                  {m.ct === 1 ? game.team2.name : game.team1.name}
                </span>
              </span>
            </div>
          ) : (
            <div className="mt-1.5 text-meta text-fg-2">
              {t("Стороны — ножевой раунд")}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

// ───────────────────────── игра: вето, сервер, LIVE

export function GamePanel({
  view,
  isHost,
  busy,
  run,
  code,
}: {
  view: LobbyView;
  isHost: boolean;
  busy: boolean;
  run: Run;
  code: string;
}) {
  const t = useT();
  const game = view.game!;
  const me = view.me;

  if (game.status === "veto") {
    const team = game.veto_turn === 1 ? game.team1 : game.team2;
    const captainId = team.players[0]?.id ?? view.lobby.host_id;
    const myTurn = me?.id === captainId || (isHost && !team.players.length);
    const used = new Map(game.veto.map((v) => [v.map, v]));
    const choosing = game.veto_action === "side";
    const picker = game.veto_turn === 1 ? game.team2 : game.team1;
    /** кто начинает за CT на пикнутой карте: сторону выбирал соперник пикнувшего */
    const ctName = (v: { team: 1 | 2 | null; side?: "ct" | "t" }) =>
      v.team && v.side
        ? (v.side === "ct") === (v.team === 1)
          ? game.team2.name
          : game.team1.name
        : null;

    return (
      <CriticalSurface tone={myTurn ? "accent" : "warn"}>
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <div className="text-micro font-semibold uppercase tracking-[0.14em] text-accent">
              {myTurn ? t("Ваш ход") : t("Вето карт")}
            </div>
            <h2 className="mt-2 text-heading text-fg">
              {game.veto_turn
                ? `${team.name} · ${choosing ? t("выбор стороны") : game.veto_action === "ban" ? t("бан карты") : t("пик карты")}`
                : t("Вето завершается")}
            </h2>
            <p className="mt-2 text-[14px] text-fg-2">
              {choosing
                ? myTurn
                  ? t(
                      "{team} пикнули {map}. Выберите, за какую сторону вы начнёте эту карту.",
                      { team: picker.name, map: mapLabel(game.side_map ?? "") },
                    )
                  : t(
                      "{team} пикнули {map} — сторону на этой карте выбирает соперник.",
                      { team: picker.name, map: mapLabel(game.side_map ?? "") },
                    )
                : myTurn
                  ? t("Нажмите на доступную карту ниже.")
                  : t(
                      "Дождитесь выбора капитана. Комната обновится автоматически.",
                    )}
            </p>
          </div>
          {game.veto_deadline && (
            <div className="text-right">
              <div className="text-micro text-fg-3">{t("Осталось")}</div>
              <div className="num mt-1 text-[36px] font-semibold leading-none">
                <Countdown deadline={game.veto_deadline} /> {t("с")}
              </div>
            </div>
          )}
        </div>

        {choosing && game.side_map && (
          <div className="mt-5 grid items-stretch gap-3 sm:grid-cols-[minmax(0,220px)_1fr_1fr]">
            <MapThumb
              map={game.side_map}
              image={view.mapImages[game.side_map]}
              className="h-24 rounded-control border border-accent sm:h-full sm:min-h-28"
            >
              <span className="absolute inset-x-3 bottom-2.5 grid gap-0.5">
                <span className="truncate text-[16px] font-semibold text-white">
                  {mapLabel(game.side_map)}
                </span>
                <span className="truncate text-[12px] font-medium text-white/85">
                  {t("пик")} · {picker.name}
                </span>
              </span>
            </MapThumb>
            {(["ct", "t"] as const).map((side) => (
              <button
                key={side}
                type="button"
                disabled={!myTurn || busy}
                onClick={() => run(() => A.lobbySide(code, side))}
                className={cn(
                  "group rounded-control border-2 px-4 py-4 text-left transition-colors disabled:cursor-default",
                  side === "ct"
                    ? "border-side-ct/40 bg-side-ct/10"
                    : "border-side-t/40 bg-side-t/10",
                  myTurn &&
                    !busy &&
                    (side === "ct"
                      ? "hover:border-side-ct hover:bg-side-ct/20"
                      : "hover:border-side-t hover:bg-side-t/20"),
                  !myTurn && "opacity-60",
                )}
              >
                <div
                  className={cn(
                    "text-[28px] font-bold leading-none",
                    side === "ct" ? "text-side-ct" : "text-side-t",
                  )}
                >
                  {side === "ct" ? "CT" : "T"}
                </div>
                <div className="mt-2 text-[14px] font-medium text-fg">
                  {side === "ct" ? t("Начать за защиту") : t("Начать за атаку")}
                </div>
                <div className="mt-0.5 text-meta text-fg-3">
                  {side === "ct"
                    ? t("Спецназ: первая половина в обороне")
                    : t("Террористы: первая половина в нападении")}
                </div>
              </button>
            ))}
            {game.veto_deadline && (
              <p className="text-meta text-fg-3 sm:col-span-3">
                {t("Если время выйдет, сторона будет CT.")}
              </p>
            )}
          </div>
        )}

        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
          {game.veto_pool.map((map) => {
            const action = used.get(map);
            const available = myTurn && !choosing && !action && !busy;
            return (
              <button
                key={map}
                type="button"
                disabled={!available}
                onClick={() => run(() => A.lobbyVeto(code, map))}
                className={cn(
                  "text-left disabled:cursor-default",
                  action?.action === "ban" && "opacity-40 grayscale",
                )}
              >
                <MapThumb
                  map={map}
                  image={view.mapImages[map]}
                  className={cn(
                    "h-20 rounded-control border",
                    action?.action === "pick" || action?.action === "decider"
                      ? "border-accent"
                      : available
                        ? "border-line-strong hover:border-accent"
                        : "border-line-subtle",
                  )}
                >
                  <span className="absolute inset-x-2 bottom-2 grid gap-0.5">
                    <span className="truncate text-[12px] font-medium text-white">
                      {mapLabel(map)}
                    </span>
                    {action && ctName(action) && (
                      <span className="flex min-w-0 items-center gap-1 text-[11px] font-medium text-white/90">
                        <span className="rounded-full bg-side-ct px-1.5 text-[10px] font-bold leading-4 text-white">
                          CT
                        </span>
                        <span className="truncate">{ctName(action)}</span>
                      </span>
                    )}
                  </span>
                  {game.map_edge?.[map] &&
                    !action &&
                    (game.map_edge[map].team1 || game.map_edge[map].team2) && (
                      <span
                        className="num absolute left-2 top-2 flex items-center gap-1 rounded-chip bg-black/55 px-1.5 py-0.5 text-[11px] font-semibold text-white/70"
                        title={t(
                          "Средний рейтинг команд на этой карте по играм Микса: {a} — {x}, {b} — {y}",
                          {
                            a: game.team1.name,
                            x:
                              game.map_edge[map].team1?.rating.toFixed(2) ??
                              "—",
                            b: game.team2.name,
                            y:
                              game.map_edge[map].team2?.rating.toFixed(2) ??
                              "—",
                          },
                        )}
                      >
                        <span
                          className={cn(
                            (game.map_edge[map].team1?.rating ?? 0) >
                              (game.map_edge[map].team2?.rating ?? 0) &&
                              "text-white",
                          )}
                        >
                          {game.map_edge[map].team1?.rating.toFixed(2) ?? "—"}
                        </span>
                        <span className="text-white/50">:</span>
                        <span
                          className={cn(
                            (game.map_edge[map].team2?.rating ?? 0) >
                              (game.map_edge[map].team1?.rating ?? 0) &&
                              "text-white",
                          )}
                        >
                          {game.map_edge[map].team2?.rating.toFixed(2) ?? "—"}
                        </span>
                      </span>
                    )}
                  {action && (
                    <span
                      className={cn(
                        "absolute right-2 top-2 text-micro font-semibold uppercase",
                        action.action === "ban" ? "text-danger" : "text-accent",
                      )}
                    >
                      {action.action === "ban"
                        ? t("бан")
                        : action.action === "pick"
                          ? t("пик")
                          : "decider"}
                    </span>
                  )}
                </MapThumb>
              </button>
            );
          })}
        </div>

        {game.map_edge && (
          <p className="mt-3 text-meta text-fg-3">
            {t(
              "Числа на картах — средний рейтинг команд на этой карте по играм Микса: слева {a}, справа {b}. Прочерк — на карте ещё никто из команды не играл.",
              { a: game.team1.name, b: game.team2.name },
            )}
          </p>
        )}

        {isHost && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <RestartVeto
              code={code}
              busy={busy}
              run={run}
              untimedNow={!game.veto_deadline}
            />
            <Confirm
              title={t("Отменить игру?")}
              text={t(
                "Матч снимется с сервера, счёт этой игры пропадёт. Вернуть его можно будет только вручную.",
              )}
              label={t("Да, отменить")}
              onConfirm={() => run(() => A.cancelCurrentGame(code))}
            >
              {(open) => (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={open}
                >
                  {t("Отменить игру")}
                </Button>
              )}
            </Confirm>
          </div>
        )}
      </CriticalSurface>
    );
  }

  if (game.status === "live") {
    // счёт, адрес сервера и остановка матча — на баннере комнаты; здесь остаются только стороны серии
    if (game.maps.length < 2) return null;
    return (
      <FeatureSurface className="border-live/30">
        <SeriesSides game={game} />
      </FeatureSurface>
    );
  }

  if (game.server_state === "ready") {
    return (
      <CriticalSurface tone="ok">
        <div className="text-micro font-semibold uppercase tracking-[0.14em] text-ok">
          {t("Сервер готов")}
        </div>
        <h2 className="mt-2 text-heading text-fg">
          {game.server_address
            ? t("Подключайтесь к матчу")
            : t("Игроки подключаются")}
        </h2>
        <p className="mt-2 max-w-read text-[14px] text-fg-2">
          {game.server_address
            ? t(
                "Скопируйте адрес и вставьте в консоль CS2 (~). В разминке напишите .r — матч начнётся после готовности всех игроков.",
              )
            : t(
                "Адрес сервера доступен только игрокам матча и наблюдателям лобби.",
              )}
        </p>
        <div className="mt-5 flex flex-col items-start gap-3">
          {game.server_address && <ConnectBox address={game.server_address} />}
          {game.gotv_address && (
            <ConnectBox address={game.gotv_address} label="GOTV" />
          )}
          {isHost && (
            <Confirm
              title={t("Отменить игру?")}
              text={t(
                "Матч снимется с сервера, счёт этой игры пропадёт. Вернуть его можно будет только вручную.",
              )}
              label={t("Да, отменить")}
              onConfirm={() => run(() => A.cancelCurrentGame(code))}
            >
              {(open) => (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={open}
                >
                  {t("Отменить игру")}
                </Button>
              )}
            </Confirm>
          )}
        </div>
        <SeriesSides game={game} />
      </CriticalSurface>
    );
  }

  return (
    <FeatureSurface>
      <div className="text-micro font-semibold uppercase tracking-[0.14em] text-warn">
        {t("Сервер")}
      </div>
      <h2 className="mt-2 text-heading text-fg">{t("Готовим сервер")}</h2>
      <p className="mt-2 text-[14px] text-fg-2">
        {game.note ??
          t(
            "Назначаем инстанс, загружаем карту и составы. Адрес появится здесь автоматически.",
          )}
      </p>
      <div className="mt-5 flex items-center gap-2 text-meta text-fg-3">
        <span className="size-2 animate-pulse rounded-full bg-warn" />
        {t("Ожидание агента")}
      </div>
      <SeriesSides game={game} />
      {isHost && (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {game.veto_pool.length > 0 && !game.server_state && (
            <RestartVeto code={code} busy={busy} run={run} untimedNow={false} />
          )}
          <Confirm
            title={t("Отменить игру?")}
            text={t(
              "Матч снимется с сервера, счёт этой игры пропадёт. Вернуть его можно будет только вручную.",
            )}
            label={t("Да, отменить")}
            onConfirm={() => run(() => A.cancelCurrentGame(code))}
          >
            {(open) => (
              <Button variant="danger" size="sm" disabled={busy} onClick={open}>
                {t("Отменить игру")}
              </Button>
            )}
          </Confirm>
        </div>
      )}
    </FeatureSurface>
  );
}
