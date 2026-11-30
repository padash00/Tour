import Link from "next/link";
import type { ReactNode } from "react";
import { grantCheckAccess, revokeCheckAccess } from "@/app/actions/checks";
import { Button, EmptyState, Input, cn } from "@/components/ds";
import { clubNorm, flagsOf, totalsOf, type CheckCard, type CheckMoment, type CheckPlayer, type CheckResult, type SignKey } from "@/lib/checks";
import { mapLabel } from "@/lib/maps";
import { SectionHead } from "./panels";

/*
 * Вкладка «Проверка» (только админы и те, кому открыт доступ): игроки против нормы клуба, проверенные карты (новые сверху),
 * разбор одной карты и одного игрока с моментами для просмотра демки.
 */

export type CheckGame = { id: string; code: string | null };
type Href = (params?: Record<string, string>) => string;

const when = (at: string) => `${at.slice(8, 10)}.${at.slice(5, 7)} ${at.slice(11, 16)}`;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const show = (v: number | null | undefined, unit = "") => (v == null ? "—" : `${v}${unit}`);

const SIGN_LABEL: Record<SignKey, string> = {
  aim5: "прицел на враге за стеной",
  tracksPerMap: "слежение за стеной",
  preaimShare: "прицел стоит на выходе",
  ttdCold: "реакция",
  fast: "реакция быстрее 160 мс",
  snapsNoMouse: "рывки без мыши",
  noMouse: "повороты без мыши",
  hs: "доля в голову",
  wallCold: "прострелы без информации",
};

const KIND: Record<string, string> = {
  track: "Слежение за стеной",
  preaim: "Прицел стоял на выходе",
  fast: "Быстрая реакция",
  snap: "Рывок прицела",
  snap0: "Рывок без мыши",
  wallkill: "Прострел без информации",
  smokekill: "Через дым без информации",
  bhop: "Прыжки подряд",
};
/** самые весомые моменты — первыми */
const KIND_ORDER = ["snap0", "track", "wallkill", "fast", "smokekill", "preaim", "snap", "bhop"];

function momentText(m: CheckMoment, name: (i: number | null) => string): string {
  const d = m.d ?? {};
  const v = name(m.v);
  switch (m.k) {
    case "track": return `Вёл прицелом игрока ${v} за стеной ${d.sec} с: тот сместился на ${d.sweep}°, прицел шёл за ним. Дистанция ${d.dist}. Команда его не видела и не слышала.`;
    case "preaim": return `${v} вышел — прицел уже стоял на нём (${d.ang}° от цели, дистанция ${d.dist}). Информации о нём не было.`;
    case "fast": return `Урон по ${v} через ${d.ms} мс после его появления. Информации о нём не было.`;
    case "snap": return `Прицел перенесён на ${d.deg}° за 60 мс и сразу попадание в ${v}${d.hs ? " в голову" : ""}. После выстрела прицел сдвинулся на ${d.after}°.`;
    case "snap0": return `Прицел перенесён на ${d.deg}° за 60 мс и попадание в ${v}${d.hs ? " в голову" : ""} — мышь в эти тики не двигалась.`;
    case "wallkill": return `Убил ${v} прострелом (${d.w})${d.hs ? " в голову" : ""}. Команда не видела его последние 4 с.`;
    case "smokekill": return `Убил ${v} сквозь дым (${d.w})${d.hs ? " в голову" : ""}. Команда не видела его последние 4 с.`;
    case "bhop": return "Три и больше прыжков подряд без задержки на земле.";
    default: return m.k;
  }
}

function Th({ children, title }: { children: ReactNode; title?: string }) {
  return <th title={title} className="whitespace-nowrap px-2.5 py-2 text-right text-micro font-semibold uppercase tracking-[0.08em] text-fg-3 first:text-left">{children}</th>;
}
function Td({ children, hot, className }: { children: ReactNode; hot?: boolean; className?: string }) {
  return <td className={cn("num whitespace-nowrap px-2.5 py-2 text-right text-[14px] first:text-left", hot ? "font-semibold text-danger" : "text-fg-2", className)}>{children}</td>;
}
function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-surface border border-line-subtle bg-surface">
      <table className="w-full border-collapse [&_tbody_tr]:border-t [&_tbody_tr]:border-line-subtle">{children}</table>
    </div>
  );
}

function Moments({ list, name, limit = 80 }: { list: (CheckMoment & { where?: string })[]; name: (m: CheckMoment) => (i: number | null) => string; limit?: number }) {
  const sorted = [...list].sort((a, b) => KIND_ORDER.indexOf(a.k) - KIND_ORDER.indexOf(b.k) || (a.where ?? "").localeCompare(b.where ?? "") * -1 || a.t - b.t);
  if (!sorted.length) return <p className="text-meta text-fg-3">Моментов для просмотра нет.</p>;
  return (
    <ul className="divide-y divide-line-subtle rounded-surface border border-line-subtle bg-surface">
      {sorted.slice(0, limit).map((m, i) => (
        <li key={i} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[13rem_1fr]">
          <div>
            <div className={cn("text-[14px] font-semibold", m.k === "snap0" || m.k === "track" || m.k === "wallkill" ? "text-danger" : "text-fg")}>{KIND[m.k] ?? m.k}</div>
            <div className="num text-meta text-fg-3">
              {m.where ? `${m.where} · ` : ""}раунд {m.r} · {clock(m.s)} · тик {m.t}
            </div>
          </div>
          <p className="text-[14px] text-fg-2">{momentText(m, name(m))}</p>
        </li>
      ))}
      {sorted.length > limit && <li className="px-4 py-3 text-meta text-fg-3">Показаны первые {limit} из {sorted.length}.</li>}
    </ul>
  );
}

function PlayerRows({ players, href }: { players: CheckPlayer[]; href: Href }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Игрок</Th>
          <Th title="Время без информации о враге, когда прицел стоял в 5° от врага за стеной">За стеной &lt;5°</Th>
          <Th title="Эпизоды, когда прицел шёл за движущимся врагом за стеной">Слежений</Th>
          <Th title="Враг вышел — прицел уже стоял на нём. Из выходов без информации">На выходе</Th>
          <Th title="Медиана времени от появления врага до урона, без информации о нём">Реакция</Th>
          <Th title="Урон быстрее 160 мс после появления врага">&lt;160 мс</Th>
          <Th title="Перенос прицела на 12°+ за 60 мс с попаданием; в скобках — без движения мыши">Рывков</Th>
          <Th title="Повороты от 2° за тик, при которых мышь не двигалась">Без мыши</Th>
          <Th>Убийств</Th>
          <Th>В голову</Th>
          <Th title="Прострелы и убийства через дым, когда команда не видела врага 4 с: без информации / всего">Стена · дым</Th>
          <Th title="Выстрелы стоя на месте">Стоя</Th>
        </tr>
      </thead>
      <tbody>
        {players.map((p) => (
          <tr key={p.steamid}>
            <Td className="max-w-[14rem] truncate">
              <Link href={href({ p: p.steamid })} className="font-medium text-fg hover:text-accent">{p.name}</Link>
            </Td>
            <Td>{show(p.wall.aim5, "%")}</Td>
            <Td>{p.wall.tracks}</Td>
            <Td>{p.wall.preaim}/{p.wall.sightsCold}</Td>
            <Td>{show(p.aim.ttdCold, " мс")}</Td>
            <Td hot={p.aim.fast > 0}>{p.aim.fast}</Td>
            <Td hot={p.aim.snapsNoMouse > 0}>{p.aim.snaps} ({p.aim.snapsNoMouse})</Td>
            <Td>{show(p.aim.bigTurnsNoMouse, "%")}</Td>
            <Td>{p.aim.kills}</Td>
            <Td>{show(p.aim.hs, "%")}</Td>
            <Td hot={p.wall.killsWallCold > 0}>{p.wall.killsWallCold}/{p.wall.killsWall} · {p.wall.killsSmokeCold}/{p.wall.killsSmoke}</Td>
            <Td>{show(p.move.still, "%")}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function CheckTab({
  cards, href, games, file, result, steam, playerChecks, viewers,
}: {
  cards: CheckCard[];
  href: Href;
  games: Record<number, CheckGame>;
  /** выбранная карта и её разбор */
  file: string | null;
  result: CheckResult | null;
  /** выбранный игрок и разборы его последних карт */
  steam: string | null;
  playerChecks: { card: CheckCard; result: CheckResult }[];
  /** кому открыт доступ; null — зритель не админ, управлять доступом не может */
  viewers: { steamid: string; nickname: string }[] | null;
}) {
  if (!cards.length) return <EmptyState title="Проверенных карт пока нет" text="Программа на серверном ПК проверяет каждую записанную демку и присылает результат сюда." />;
  const totals = totalsOf(cards);
  const norm = clubNorm(totals);
  const title = (c: CheckCard) => `${when(c.at)} · ${mapLabel(c.map)}${games[c.matchzy]?.code ? ` · лобби ${games[c.matchzy].code}` : ""}`;

  // ── один игрок
  if (steam) {
    const me = totals.find((t) => t.steamid === steam);
    if (!me) return <EmptyState title="У этого игрока нет проверенных карт" action={<Button href={href()} variant="secondary">К списку</Button>} />;
    const flags = flagsOf(me, norm);
    const rows = cards.filter((c) => c.players.some((p) => p.steamid === steam));
    const moments = playerChecks.flatMap(({ card, result: r }) => {
      const idx = r.players.findIndex((p) => p.steamid === steam);
      return r.moments.filter((m) => m.p === idx).map((m) => ({ ...m, where: title(card), names: r.players.map((p) => p.name) }));
    });
    return (
      <div className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title text-fg">{me.name}</h2>
            <p className="text-meta text-fg-3">Проверено карт: {me.maps}. <Link href={`/players/${steam}`} className="text-fg-2 hover:text-accent">Профиль игрока</Link></p>
          </div>
          <Button href={href()} variant="secondary">Все игроки</Button>
        </div>
        <section>
          <SectionHead title="Против нормы клуба" meta="Норма — игроки, сыгравшие от 3 проверенных карт. Красным — дальше, чем у 19 из 20 игроков" />
          <Table>
            <thead><tr><Th>Признак</Th><Th>Игрок</Th><Th>Обычно в клубе</Th><Th>Граница</Th><Th>На чём посчитано</Th></tr></thead>
            <tbody>
              {([
                ["aim5", show(me.aim5, "%"), "%", `${me.blindSec} с без информации о враге`],
                ["tracksPerMap", `${me.tracksPerMap} на карту`, "", `${me.tracks} эпизодов`],
                ["preaimShare", show(me.preaimShare, "%"), "%", `${me.preaim} из ${me.sightsCold} выходов врага`],
                ["ttdCold", show(me.ttdCold, " мс"), " мс", `${me.ttdColdN} дуэлей`],
                ["fast", String(me.fast), "", `${me.ttdColdN} дуэлей`],
                ["snapsNoMouse", String(me.snapsNoMouse), "", `${me.snaps} рывков всего`],
                ["noMouse", show(me.noMouse, "%"), "%", "повороты от 2° за тик"],
                ["hs", show(me.hs, "%"), "%", `${me.kills} убийств`],
                ["wallCold", String(me.wallCold), "", `ещё через дым: ${me.smokeCold}`],
              ] as [SignKey, string, string, string][]).map(([key, value, unit, basis]) => (
                <tr key={key}>
                  <Td>{SIGN_LABEL[key]}</Td>
                  <Td hot={flags.includes(key)}>{value}</Td>
                  <Td>{norm[key] ? `${norm[key]!.median}${unit}` : "мало данных"}</Td>
                  <Td>{norm[key] ? `${norm[key]!.edge}${unit}` : "—"}</Td>
                  <Td className="text-fg-3">{basis}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="mt-2 text-meta text-fg-3">Движение: стреляет стоя {show(me.still, "%")} выстрелов, смена A/D тик в тик {show(me.adPerfect, "%")}, лучшая серия прыжков подряд — {me.bhopBest}.</p>
        </section>
        <section>
          <SectionHead title="Моменты для просмотра" meta={`Последние карты: ${playerChecks.length}. В игре: demo_gototick <тик>`} />
          <Moments list={moments} name={(m) => (i) => (i == null ? "—" : ((m as CheckMoment & { names: string[] }).names[i] ?? "—"))} />
        </section>
        <section>
          <SectionHead title="Его карты" meta="Новые сверху" />
          <ul className="divide-y divide-line-subtle rounded-surface border border-line-subtle bg-surface">
            {rows.map((c) => (
              <li key={c.file}><Link href={href({ demo: c.file })} className="block px-4 py-2.5 text-[14px] text-fg-2 hover:text-accent">{title(c)}</Link></li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  // ── одна карта
  if (file) {
    const card = cards.find((c) => c.file === file);
    if (!card || !result) return <EmptyState title="Разбор этой карты не найден" action={<Button href={href()} variant="secondary">К списку</Button>} />;
    const game = games[card.matchzy];
    return (
      <div className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title text-fg">{title(card)}</h2>
            <p className="text-meta text-fg-3">
              Раундов: {card.rounds}. Демка: {card.file}
              {!card.geometry && " · геометрии карты нет: видимость не считалась"}
            </p>
          </div>
          <div className="flex gap-2">
            {game && <Button href={`/lobbies/games/${game.id}`} variant="secondary">Матч и демка</Button>}
            <Button href={href()} variant="secondary">Все карты</Button>
          </div>
        </div>
        <PlayerRows players={result.players} href={href} />
        <section>
          <SectionHead title="Моменты карты" meta="В игре: demo_gototick <тик>" />
          <Moments list={result.moments.map((m) => ({ ...m, where: result.players[m.p]?.name }))} name={() => (i) => (i == null ? "—" : (result.players[i]?.name ?? "—"))} limit={150} />
        </section>
      </div>
    );
  }

  // ── общий список
  const ranked = totals.map((t) => ({ t, flags: flagsOf(t, norm) })).sort((a, b) => b.flags.length - a.flags.length || (b.t.aim5 ?? 0) - (a.t.aim5 ?? 0));
  return (
    <div className="space-y-10">
      <section>
        <SectionHead title="Игроки" meta={`Проверено карт: ${cards.length}. Красным — дальше, чем у 19 из 20 игроков клуба`} />
        <Table>
          <thead>
            <tr>
              <Th>Игрок</Th><Th>Карт</Th><Th>Признаков</Th>
              <Th title="Время без информации о враге, когда прицел стоял в 5° от врага за стеной">За стеной &lt;5°</Th>
              <Th title="Эпизодов слежения за движущимся врагом за стеной на карту">Слежений/карта</Th>
              <Th title="Доля выходов врага, когда прицел уже стоял на нём">На выходе</Th>
              <Th title="Время от появления врага до урона, без информации о нём">Реакция</Th>
              <Th>&lt;160 мс</Th>
              <Th title="Рывки прицела с попаданием без движения мыши">Рывки без мыши</Th>
              <Th>В голову</Th>
              <Th title="Прострелы, когда команда не видела врага 4 с">Прострелы</Th>
            </tr>
          </thead>
          <tbody>
            {ranked.map(({ t, flags }) => (
              <tr key={t.steamid}>
                <Td className="max-w-[14rem] truncate"><Link href={href({ p: t.steamid })} className="font-medium text-fg hover:text-accent">{t.name}</Link></Td>
                <Td>{t.maps}</Td>
                <Td hot={flags.length > 0}>{flags.length || "—"}</Td>
                <Td hot={flags.includes("aim5")}>{show(t.aim5, "%")}</Td>
                <Td hot={flags.includes("tracksPerMap")}>{t.tracksPerMap}</Td>
                <Td hot={flags.includes("preaimShare")}>{show(t.preaimShare, "%")}</Td>
                <Td hot={flags.includes("ttdCold")}>{show(t.ttdCold, " мс")}</Td>
                <Td hot={flags.includes("fast")}>{t.fast}</Td>
                <Td hot={flags.includes("snapsNoMouse")}>{t.snapsNoMouse}</Td>
                <Td hot={flags.includes("hs")}>{show(t.hs, "%")}</Td>
                <Td hot={flags.includes("wallCold")}>{t.wallCold}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="mt-2 text-meta text-fg-3">Цифры — повод открыть демку на указанном моменте, а не доказательство. Игрок с одной-двумя картами может выделяться случайно.</p>
      </section>

      <section>
        <SectionHead title="Игры с демками" meta="Новые сверху" />
        <ul className="divide-y divide-line-subtle rounded-surface border border-line-subtle bg-surface">
          {cards.map((c) => (
            <li key={c.file}>
              <Link href={href({ demo: c.file })} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3 hover:bg-surface-2">
                <span className="text-[15px] font-medium text-fg">{title(c)}</span>
                <span className="truncate text-meta text-fg-3">{c.players.map((p) => p.name).join(", ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {viewers && (
        <section>
          <SectionHead title="Доступ" meta="Вкладку видят админы и игроки из этого списка" />
          <div className="space-y-3 rounded-surface border border-line-subtle bg-surface p-4">
            {viewers.length === 0 && <p className="text-meta text-fg-3">Доступ пока никому не открыт.</p>}
            {viewers.map((v) => (
              <form key={v.steamid} action={revokeCheckAccess} className="flex items-center justify-between gap-3">
                <input type="hidden" name="steamid" value={v.steamid} />
                <span className="text-[14px] text-fg">{v.nickname} <span className="num text-fg-3">{v.steamid}</span></span>
                <Button type="submit" size="sm" variant="secondary">Закрыть доступ</Button>
              </form>
            ))}
            <form action={grantCheckAccess} className="flex flex-wrap items-center gap-2 border-t border-line-subtle pt-3">
              <Input name="steamid" placeholder="SteamID64 или ссылка на профиль игрока" className="max-w-sm" required />
              <Button type="submit" size="sm">Открыть доступ</Button>
            </form>
          </div>
        </section>
      )}
    </div>
  );
}
