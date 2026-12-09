"use client";

import { Segmented } from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import { cupTeams, type CupFormat } from "@/lib/cup-core";

/*
 * Первый вопрос при создании лобби — сколько игроков. До 10 — обычная комната на две команды;
 * 20, 30 или 40 — несколько команд по пять и матчи между ними (сетка или круговая).
 */
export function SizePicker({
  players,
  format,
  onPlayers,
  onFormat,
  final = false,
  onFinal,
  byRounds = false,
  onByRounds,
  small,
}: {
  players: number;
  format: CupFormat;
  onPlayers: (n: number) => void;
  onFormat: (f: CupFormat) => void;
  /** круговая: финал первых двух после круга; без него — лига, чемпион первый в таблице */
  final?: boolean;
  onFinal?: (on: boolean) => void;
  /** круговая: матчи по турам или вразброс */
  byRounds?: boolean;
  onByRounds?: (on: boolean) => void;
  /** подпись для обычного размера: «до 10» в лобби, «10» в игре на банк */
  small: string;
}) {
  const t = useT();
  const teams = cupTeams(players);
  const matches = format === "round" ? (teams * (teams - 1)) / 2 + (final ? 1 : 0) : teams - 1;
  return (
    <div>
      <div className="text-[14px] font-semibold text-fg">{t("Сколько игроков")}</div>
      <Segmented<number>
        className="mt-2"
        label={t("Сколько игроков")}
        value={players}
        onChange={onPlayers}
        options={[
          { value: 0, label: small },
          { value: 20, label: "20" },
          { value: 30, label: "30" },
          { value: 40, label: "40" },
        ]}
      />
      {teams > 0 ? (
        <>
          <div className="mt-4 text-[14px] font-semibold text-fg">{t("Как играют команды")}</div>
          <Segmented<CupFormat>
            className="mt-2"
            label={t("Как играют команды")}
            value={format}
            onChange={onFormat}
            options={[
              { value: "bracket", label: t("Сетка на вылет") },
              { value: "round", label: t("Круговая") },
            ]}
          />
          <p className="mt-2 text-meta text-fg-3">
            {t("{teams} команд по 5 игроков, матчей: {matches}. Игроков по командам разбирают капитаны, каждый матч идёт в своей комнате на своём сервере.", { teams, matches })}
            {format === "round"
              ? ` ${t("Каждая команда играет с каждой, все матчи — BO1. Победа — 3 очка. Места — по таблице: очки, при равенстве — разница карт, затем разница раундов, затем личная встреча.")} ${final ? t("После круга первое и второе место играют финал BO3, его победитель — чемпион.") : t("Чемпион — первый в таблице, как в футбольной лиге.")}`
              : ""}
          </p>
          {format === "round" && onFinal && (
            <>
              <div className="mt-4 text-[14px] font-semibold text-fg">{t("Кто чемпион")}</div>
              <Segmented<"table" | "final">
                className="mt-2"
                label={t("Кто чемпион")}
                value={final ? "final" : "table"}
                onChange={(v) => onFinal(v === "final")}
                options={[
                  { value: "table", label: t("Первый в таблице") },
                  { value: "final", label: t("Финал первых двух BO3") },
                ]}
              />
            </>
          )}
          {format === "round" && onByRounds && (
            <>
              <div className="mt-4 text-[14px] font-semibold text-fg">{t("Как идут матчи")}</div>
              <Segmented<"free" | "rounds">
                className="mt-2"
                label={t("Как идут матчи")}
                value={byRounds ? "rounds" : "free"}
                onChange={(v) => onByRounds(v === "rounds")}
                options={[
                  { value: "free", label: t("Вразброс") },
                  { value: "rounds", label: t("По турам") },
                ]}
              />
              <p className="mt-2 text-meta text-fg-3">
                {byRounds
                  ? t("Следующий тур начинается, когда доиграны все матчи текущего: таблица всегда ровная, но все ждут самый долгий матч тура.")
                  : t("Доигравшая команда сразу играет со свободной командой: быстрее, но по ходу у команд разное число сыгранных матчей.")}
              </p>
            </>
          )}
        </>
      ) : (
        <p className="mt-2 text-meta text-fg-3">{t("Две команды, один матч.")}</p>
      )}
    </div>
  );
}
