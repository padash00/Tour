"use client";

import { useMemo, useState, useTransition } from "react";
import { deleteTemplate, lookupWorkshop, saveTemplate } from "@/app/actions/lobby";
import { mapLabel } from "@/lib/maps";
import { MODES, type ModeKey } from "@/lib/modes";
import { BOT_DIFFICULTY, LIMITS, PICK_SECONDS, POT_FEE_MAX, mapsProblem, PRESETS, withMode, type LobbySettings } from "@/lib/lobby-settings";
import { TIERS, TIER_COLOR, tierRange } from "@/lib/tiers";
import { tint } from "../competition/map-tile";
import { cupTeams } from "@/lib/cup-core";
import { useToast } from "../toast";
import { Choice, Icon, NewBadge, Row, Section, Segments, Slider, Toggle } from "./ui";
import { Sheet, buttonClass as btnClass, cn } from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import { tr } from "@/lib/i18n/core";

export type MapOption = { id: string; image?: string | null };
export type Template = { id: string; name: string; settings: LobbySettings };
type Patch = (p: Partial<LobbySettings>) => void;

const MAP_CHOICE = [
  { value: "host" as const, label: tr("Выбирает хост") },
  { value: "veto" as const, label: tr("Вето капитанов") },
  { value: "random" as const, label: tr("Случайно") },
];
const START = [
  { value: "host" as const, label: tr("Начинает хост") },
  { value: "all_ready" as const, label: tr("Когда все готовы") },
];
const NETWORK = [
  { value: "lan" as const, label: tr("LAN (в клубе)") },
  { value: "internet" as const, label: tr("Интернет") },
];
const VOICE = [
  { value: "all" as const, label: tr("Все слышат всех") },
  { value: "team" as const, label: tr("Только союзники") },
  { value: "off" as const, label: tr("Выключен") },
];
const ARMOR = [
  { value: "default" as const, label: tr("По умолчанию") },
  { value: "kevlar" as const, label: tr("Бесплатный бронежилет") },
  { value: "helmet" as const, label: tr("Броня + шлем") },
];

/** Картинка карты: из «Настройки → Карты», иначе фирменный оттенок */
export function MapThumb({ map, image, className, children }: { map: string; image?: string | null; className?: string; children?: React.ReactNode }) {
  const [a, b] = tint(map);
  return (
    <div className={cn("relative overflow-hidden", className)} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
      {children}
    </div>
  );
}

/**
 * Игра на банк: какие тиры пускать и какой взнос. Раньше задавалось только при создании лобби.
 * Уже вошедших игроков смена тиров не выгоняет — она действует на тех, кто заходит после.
 */
function PotSettings({ s, ro, patch }: { s: LobbySettings; ro: boolean; patch: Patch }) {
  const t = useT();
  const [fee, setFee] = useState(String(s.pot_fee));
  const [feeFor, setFeeFor] = useState(s.pot_fee);
  // взнос поменял кто-то ещё (или сервер поправил значение) — показываем его
  if (feeFor !== s.pot_fee) {
    setFeeFor(s.pot_fee);
    setFee(String(s.pot_fee));
  }
  const commitFee = () => {
    const n = Math.min(POT_FEE_MAX, Math.max(0, Math.round(Number(fee) || 0)));
    setFee(String(n));
    if (n !== s.pot_fee) patch({ pot_fee: n });
  };
  return (
    <>
      <div className="rounded-[10px] bg-ink/[0.03] px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[14px]">{t("Кто может играть")}</span>
          <div className="flex gap-1">
            {TIERS.map((tier) => {
              const on = s.pot_tiers.includes(tier);
              return (
                <button
                  key={tier}
                  type="button"
                  aria-pressed={on}
                  disabled={ro || (on && s.pot_tiers.length === 1)}
                  title={t("Тир {tier}: {range} ELO", { tier, range: tierRange(tier) })}
                  onClick={() => patch({ pot_tiers: TIERS.filter((x) => (x === tier ? !on : s.pot_tiers.includes(x))) })}
                  className={cn("num grid size-8 place-items-center rounded-[7px] border text-[13px] font-bold transition-opacity disabled:cursor-default", on ? "bg-ink/[0.06]" : "opacity-35 hover:opacity-70")}
                  style={{ borderColor: TIER_COLOR[tier], color: TIER_COLOR[tier] }}
                >
                  {tier}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <Row icon={Icon.users()} label={t("Взнос с игрока, тг")}>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={POT_FEE_MAX}
          step={500}
          value={fee}
          disabled={ro}
          onChange={(e) => setFee(e.target.value)}
          onBlur={commitFee}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="num h-9 w-28 rounded-control border border-line bg-surface px-2 text-right text-[14px] text-fg outline-none focus:border-accent/60 disabled:opacity-60"
        />
      </Row>
    </>
  );
}

/** Короткая панель настроек справа (как в лобби CyberShoke) */
/** Как собрать команды. В обычном лобби свободно — значит без капитанов; в игре на банк и на несколько команд капитаны есть всегда, а игроки сами заходят к своему */
function TeamPick({ s, ro, patch }: { s: LobbySettings; ro: boolean; patch: Patch }) {
  const t = useT();
  const led = s.pot || cupTeams(s.players) > 0;
  const free = led ? s.captain_mode === "free" : s.player_pick === "free";
  const hint = !free ? t("Капитаны по очереди выбирают игроков") : led ? t("Капитанов назначает хост, игроки сами заходят к своему") : t("Каждый сам занимает место в команде");
  return (
    <Row icon={Icon.users()} label={t("Как собрать команды")} hint={hint}>
      <Choice
        value={free ? "free" : "captains"}
        disabled={ro}
        onChange={(v) => patch(led ? { captain_mode: v === "free" ? "free" : "draft" } : { player_pick: v })}
        options={[
          { value: "captains" as const, label: tr("Пик капитанов") },
          { value: "free" as const, label: tr("Свободный выбор") },
        ]}
      />
    </Row>
  );
}

export function QuickSettings({ s, editable, patch, maps, images, onAdvanced }: { s: LobbySettings; editable: boolean; patch: Patch; maps: MapOption[]; images: Record<string, string>; onAdvanced: () => void }) {
  const t = useT();
  const ro = !editable;
  const pool = useMemo(() => [...new Set([...maps.map((m) => m.id), ...s.maps])], [maps, s.maps]);
  return (
    <div className="space-y-1.5">
      <TeamPick s={s} ro={ro} patch={patch} />
      <Row icon={Icon.layers()} label="Best of">
        <Segments value={s.best_of} disabled={ro || (s.players > 0 && s.cup_format === "round")} onChange={(v) => patch({ best_of: v })} options={[1, 3, 5].map((n) => ({ value: n as 1 | 3 | 5, label: n }))} />
      </Row>
      {!s.pot && (
        <Row icon={Icon.swords()} label={t("Режим")}>
          <Choice value={s.mode} disabled={ro} onChange={(v) => patch(withMode(s, v))} options={(Object.keys(MODES) as ModeKey[]).map((k) => ({ value: k, label: MODES[k].label.replace(" на ", "×") }))} />
        </Row>
      )}
      <Row icon={Icon.map()} label={t("Выбор карты")}>
        <Choice value={s.map_choice} disabled={ro} onChange={(v) => patch({ map_choice: v })} options={MAP_CHOICE} />
      </Row>
      {s.map_choice === "host" && s.best_of === 1 ? (
        <Row icon={Icon.map()} label={t("Карта")}>
          <Choice value={s.maps[0] ?? ""} disabled={ro} onChange={(v) => patch({ maps: [v] })} options={pool.map((m) => ({ value: m, label: mapLabel(m) }))} />
        </Row>
      ) : (
        <button type="button" onClick={onAdvanced} className="flex min-h-[52px] w-full items-center gap-3 rounded-[10px] bg-ink/[0.03] px-4 py-2 text-left hover:bg-ink/[0.05]">
          <span className="text-fg-3">{Icon.map()}</span>
          <span className="flex-1 text-[14px]">{s.map_choice === "host" ? t("Карты серии") : t("Пул карт")}</span>
          <span className="flex -space-x-2">
            {s.maps.slice(0, 5).map((m) => (
              <MapThumb key={m} map={m} image={images[m]} className="size-7 rounded-full border border-surface-2" />
            ))}
          </span>
          <span className="num text-[13px] text-fg-3">{s.maps.length}</span>
        </button>
      )}
      {s.pot && <PotSettings s={s} ro={ro} patch={patch} />}
      {s.pot ? (
        <div className="rounded-[10px] bg-ink/[0.03] px-4 py-3 text-meta leading-relaxed text-fg-3">
          {t("«Десятка»: 5×5 через интернет, с капитанами, без ботов — эти правила не меняются. Карты, раунды и паузы настраиваются как в обычном лобби.")}
        </div>
      ) : (
        <>
          <Row icon={Icon.signal()} label={t("Сеть")}>
            <Choice value={s.network} disabled={ro} onChange={(v) => patch({ network: v })} options={NETWORK} />
          </Row>
          <Row icon={Icon.play()} label={t("Запуск матча")}>
            <Choice value={s.start} disabled={ro} onChange={(v) => patch({ start: v })} options={START} />
          </Row>
          <Row icon={Icon.users()} label={t("Разрешить вход в команду")}>
            <Toggle on={s.allow_join_team} disabled={ro} onChange={(v) => patch({ allow_join_team: v })} />
          </Row>
          <Row icon={Icon.bot()} label={t("Сложность ботов")}>
            <Choice value={s.bot_difficulty} disabled={ro} onChange={(v) => patch({ bot_difficulty: v })} options={BOT_DIFFICULTY.map((l, i) => ({ value: i as 0 | 1 | 2 | 3, label: l }))} />
          </Row>
        </>
      )}
      {/* наблюдатели по умолчанию выключены: блок в комнате появляется, только когда хост их включил */}
      <Row icon={Icon.tv()} label={t("Наблюдатели")}>
        <Toggle on={s.max_spectators > 0} disabled={ro} onChange={(v) => patch({ max_spectators: v ? LIMITS.max_spectators[1] : 0 })} />
      </Row>
    </div>
  );
}

/** Окно «Расширенные настройки»: все разделы, сетка карт, шаблоны */
export function AdvancedSettings({
  open,
  onClose,
  s,
  editable,
  patch,
  maps,
  images,
  templates,
  onTemplatesChange,
}: {
  open: boolean;
  onClose: () => void;
  s: LobbySettings;
  editable: boolean;
  patch: Patch;
  maps: MapOption[];
  images: Record<string, string>;
  templates: Template[];
  onTemplatesChange: () => void;
}) {
  const t = useT();
  const ro = !editable;
  // правила, которые организатор поменять не может (см. enforcePot): показываем их выключенными с пояснением
  const cup = cupTeams(s.players) > 0;
  const fixed = cup || s.pot;
  const problem = mapsProblem(s, t);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      width={760}
      center
      title={
        <span className="flex items-center gap-3">
          {Icon.gear("size-6")} {t("Настройки")}
        </span>
      }
      description={ro ? t("Менять настройки может только хост лобби") : undefined}
      footer={
        problem ? (
          <div className="flex items-center justify-center gap-2 rounded-[10px] bg-warn px-4 py-3 text-[14px] font-medium text-[#1a1203]">
            {Icon.map("size-4")} {problem}
          </div>
        ) : (
          <button type="button" onClick={onClose} className={btnClass("primary", "md", "w-full")}>
            {t("Готово")}
          </button>
        )
      }
    >
      <div className="space-y-4">
        {editable && <Templates s={s} patch={patch} templates={templates} onChange={onTemplatesChange} />}

        <Section title={t("Основные")}>
          <Row icon={Icon.swords()} label={t("Режим")}>
            <Choice value={s.mode} disabled={ro || fixed} onChange={(v) => patch(withMode(s, v))} options={(Object.keys(MODES) as ModeKey[]).map((k) => ({ value: k, label: MODES[k].title }))} />
          </Row>
          <Row icon={Icon.users()} label={t("Игроков в команде")}>
            <Segments value={s.team_size} disabled={ro || fixed} onChange={(v) => patch({ team_size: v })} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: n }))} />
          </Row>
          <Row icon={Icon.signal()} label={t("Сеть")} hint={s.network === "lan" ? t("Игрокам выдаётся адрес сервера в клубе") : t("Внешний адрес — для игроков из дома")}>
            <Choice value={s.network} disabled={ro || s.pot} onChange={(v) => patch({ network: v })} options={NETWORK} />
          </Row>
          <TeamPick s={s} ro={ro} patch={patch} />
          {s.player_pick === "captains" && !(fixed && s.captain_mode === "free") && (
            <Row icon={Icon.clock()} label={t("Время на выбор игрока")} hint={s.pick_seconds ? t("Не успел — игрока выберет сайт случайно") : t("Капитан думает сколько нужно, авто-выбора нет")}>
              <Segments
                value={s.pick_seconds}
                disabled={ro}
                onChange={(v) => patch({ pick_seconds: v })}
                options={PICK_SECONDS.map((n) => ({ value: n, label: n === 0 ? t("без ограничения") : n < 60 ? t("{n} с", { n }) : t("{n} мин", { n: n / 60 }) }))}
              />
            </Row>
          )}
          <Row icon={Icon.play()} label={t("Запуск матча")}>
            <Choice value={s.start} disabled={ro || fixed} onChange={(v) => patch({ start: v })} options={START} />
          </Row>
          <Row icon={Icon.tv()} label="GOTV" hint={t("Зрители смотрят матч через GOTV (порт сервера + 5)")}>
            <Toggle on={s.gotv} disabled={ro} onChange={(v) => patch({ gotv: v })} />
          </Row>
          <Row icon={Icon.shield()} label={t("Только с F16 Guard")} hint={t("Античит: без запущенного F16 Guard сервер не пустит игрока в матч")}>
            <Toggle on={s.guard} disabled={ro} onChange={(v) => patch({ guard: v })} />
          </Row>
          {s.guard && (
            <Row icon={Icon.shield()} label={t("Строгий античит")} hint={t("Ещё и защита Windows, как у FACEIT: Secure Boot, TPM 2.0, «Целостность памяти». Старые ПК могут не пройти")}>
              <Toggle on={s.guard_strict} disabled={ro} onChange={(v) => patch({ guard_strict: v })} />
            </Row>
          )}
        </Section>

        <Section title={t("Карты")}>
          <Row icon={Icon.layers()} label="Best of">
            <Segments value={s.best_of} disabled={ro || (s.players > 0 && s.cup_format === "round")} onChange={(v) => patch({ best_of: v })} options={[1, 3, 5].map((n) => ({ value: n as 1 | 3 | 5, label: n }))} />
          </Row>
          <Row icon={Icon.map()} label={t("Выбор карты")}>
            <Choice value={s.map_choice} disabled={ro} onChange={(v) => patch({ map_choice: v })} options={MAP_CHOICE} />
          </Row>
          {s.map_choice === "veto" && (
            <Row icon={Icon.clock()} label={t("Время на бан и пик карты")} hint={s.veto_seconds ? t("Не успел — карту выберет сайт случайно") : t("Капитан думает сколько нужно, авто-выбора нет")}>
              <Segments
                value={s.veto_seconds}
                disabled={ro}
                onChange={(v) => patch({ veto_seconds: v })}
                options={PICK_SECONDS.map((n) => ({ value: n, label: n === 0 ? t("без ограничения") : n < 60 ? t("{n} с", { n }) : t("{n} мин", { n: n / 60 }) }))}
              />
            </Row>
          )}
          <MapGrid s={s} ro={ro} patch={patch} maps={maps} images={images} />
        </Section>

        <Section title={t("Лобби")}>
          <Row icon={Icon.users()} label={t("Разрешить вход в команду")} hint={fixed ? t("Игроков по командам разбирают капитаны — поменять нельзя") : undefined}>
            <Toggle on={s.allow_join_team} disabled={ro || fixed} onChange={(v) => patch({ allow_join_team: v })} />
          </Row>
          <Row
            icon={Icon.rotate()}
            label={t("Пересоздание матча")}
            hint={cup ? t("После финала лобби на несколько команд собирается заново — поменять нельзя") : t("После матча лобби остаётся с тем же составом — можно сыграть ещё. Выключено — лобби закрывается.")}
          >
            <Toggle on={s.rematch} disabled={ro || cup} onChange={(v) => patch({ rematch: v })} />
          </Row>
          <Row icon={Icon.mic()} label={t("Голосовой чат")} badge={<NewBadge />}>
            <Choice value={s.voice} disabled={ro} onChange={(v) => patch({ voice: v })} options={VOICE} />
          </Row>
          <Row icon={Icon.users()} label={t("Максимум ожидающих")}>
            <Slider value={s.max_waiting} min={LIMITS.max_waiting[0]} max={LIMITS.max_waiting[1]} disabled={ro} onChange={(v) => patch({ max_waiting: v })} />
          </Row>
          <Row icon={Icon.tv()} label={t("Максимум наблюдателей")}>
            <Slider value={s.max_spectators} min={LIMITS.max_spectators[0]} max={LIMITS.max_spectators[1]} disabled={ro} onChange={(v) => patch({ max_spectators: v })} />
          </Row>
          <Row icon={Icon.filter()} label={t("Фильтрация игроков")} badge={<NewBadge />} hint={s.pot ? t("В игре на банк вход — по тирам FACEIT, фильтр не нужен") : t("Кого пускать в лобби")}>
            <Toggle on={s.filter} disabled={ro || s.pot} onChange={(v) => patch({ filter: v })} />
          </Row>
          {s.filter && (
            <>
              <Row label={t("FACEIT уровень от")}>
                <Slider value={s.filter_faceit_min} min={0} max={10} disabled={ro} onChange={(v) => patch({ filter_faceit_min: v })} />
              </Row>
              <Row label={t("FACEIT уровень до")}>
                <Slider value={s.filter_faceit_max} min={0} max={10} disabled={ro} onChange={(v) => patch({ filter_faceit_max: v })} />
              </Row>
              <Row label={t("Минимум сыгранных матчей на сайте")}>
                <Slider value={s.filter_min_matches} min={0} max={100} disabled={ro} onChange={(v) => patch({ filter_min_matches: v })} />
              </Row>
            </>
          )}
        </Section>

        <Section title={t("Геймплей")}>
          <Row
            icon={Icon.knife()}
            label={t("Стороны")}
            hint={
              s.sides === "pick"
                ? s.map_choice === "veto" && s.best_of > 1
                  ? t("Как на турнирах: на карте, которую пикнула команда, сторону выбирает соперник. Решающая карта — ножевой раунд")
                  : t("Нужны бан-пик капитанов и серия от BO3. Сейчас — ножевой раунд на каждой карте")
                : s.sides === "swap"
                  ? t("Без ножа: первая команда начинает за CT, на следующей карте — вторая")
                  : t("Ножевой раунд на каждой карте, победитель выбирает сторону")
            }
          >
            <Segments
              value={s.sides}
              disabled={ro}
              onChange={(v) => patch({ sides: v })}
              options={[
                { value: "knife" as const, label: t("Нож") },
                { value: "pick" as const, label: t("По пикам") },
                { value: "swap" as const, label: t("Без ножа") },
              ]}
            />
          </Row>
          <Row icon={Icon.shuffle()} label={t("Всего раундов")}>
            <Segments value={s.max_rounds} disabled={ro} onChange={(v) => patch({ max_rounds: v })} options={[16, 24, 30, 60].map((n) => ({ value: n as 16 | 24 | 30 | 60, label: n }))} />
          </Row>
          <Row icon={Icon.rotate()} label={t("Бекапы")} hint={t("Откат раунда при сбое или по просьбе")}>
            <Toggle on={s.backups} disabled={ro} onChange={(v) => patch({ backups: v })} />
          </Row>
          <Row icon={Icon.layers()} label={t("Овертаймы")}>
            <Toggle on={s.overtime} disabled={ro} onChange={(v) => patch({ overtime: v })} />
          </Row>
          <Row icon={Icon.money()} label={t("Начальные деньги")}>
            <Slider value={s.start_money} min={0} max={16000} step={100} prefix="$" disabled={ro} onChange={(v) => patch({ start_money: v })} />
          </Row>
          <Row icon={Icon.money()} label={t("Макс. деньги")}>
            <Slider value={s.max_money} min={800} max={60000} step={100} prefix="$" disabled={ro} onChange={(v) => patch({ max_money: v })} />
          </Row>
          {s.overtime && (
            <Row icon={Icon.money()} label={t("Деньги на овертайме")}>
              <Slider value={s.ot_money} min={0} max={60000} step={100} prefix="$" disabled={ro} onChange={(v) => patch({ ot_money: v })} />
            </Row>
          )}
          <Row icon={Icon.shield()} label={t("Броня")}>
            <Choice value={s.armor} disabled={ro} onChange={(v) => patch({ armor: v })} options={ARMOR} />
          </Row>
          <Row icon={Icon.skull()} label={t("Только в голову")}>
            <Toggle on={s.headshot_only} disabled={ro} onChange={(v) => patch({ headshot_only: v })} />
          </Row>
        </Section>

        <Section title={t("Время и паузы")}>
          <Row icon={Icon.pause()} label={t("Количество пауз")}>
            <Slider value={s.timeouts} min={0} max={10} disabled={ro} onChange={(v) => patch({ timeouts: v })} />
          </Row>
          <Row icon={Icon.clock()} label={t("Длительность паузы, с")}>
            <Slider value={s.timeout_seconds} min={10} max={120} disabled={ro} onChange={(v) => patch({ timeout_seconds: v })} />
          </Row>
          <Row icon={Icon.clock()} label={t("Фризтайм, с")}>
            <Slider value={s.freezetime} min={0} max={30} disabled={ro} onChange={(v) => patch({ freezetime: v })} />
          </Row>
        </Section>

        <Section title={t("Модификаторы")}>
          <Row icon={Icon.radar()} label={t("Отключить радар")}>
            <Toggle on={s.disable_radar} disabled={ro} onChange={(v) => patch({ disable_radar: v })} />
          </Row>
          <Row icon={Icon.flask()} label={t("Низкая гравитация")}>
            <Toggle on={s.low_gravity} disabled={ro} onChange={(v) => patch({ low_gravity: v })} />
          </Row>
          <Row icon={Icon.flask()} label={t("Бесконечные патроны")}>
            <Toggle on={s.infinite_ammo} disabled={ro} onChange={(v) => patch({ infinite_ammo: v })} />
          </Row>
          <Row icon={Icon.flask()} label={t("Без гранат")} hint={t("Гранаты нельзя купить")}>
            <Toggle on={s.no_grenades} disabled={ro} onChange={(v) => patch({ no_grenades: v })} />
          </Row>
          <Row icon={Icon.flask()} label={t("Автобхоп")}>
            <Toggle on={s.autobhop} disabled={ro} onChange={(v) => patch({ autobhop: v })} />
          </Row>
        </Section>

        <Section title={t("Боты")}>
          <Row icon={Icon.bot()} label={t("Сложность ботов")} hint={t("Боты добавляются в пустые слоты команд")}>
            <Choice value={s.bot_difficulty} disabled={ro} onChange={(v) => patch({ bot_difficulty: v })} options={BOT_DIFFICULTY.map((l, i) => ({ value: i as 0 | 1 | 2 | 3, label: l }))} />
          </Row>
        </Section>
      </div>
    </Sheet>
  );
}

/** Сетка карт с поиском и картами из мастерской по ссылке */
function MapGrid({ s, ro, patch, maps, images }: { s: LobbySettings; ro: boolean; patch: Patch; maps: MapOption[]; images: Record<string, string> }) {
  const t = useT();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [extra, setExtra] = useState<MapOption[]>([]);
  const [pending, start] = useTransition();
  const all = useMemo(() => {
    const seen = new Map<string, MapOption>();
    for (const m of [...maps, ...extra, ...s.maps.map((id) => ({ id }))]) if (!seen.has(m.id)) seen.set(m.id, m);
    return [...seen.values()];
  }, [maps, extra, s.maps]);
  const looksLikeWorkshop = /\d{6,}/.test(q);
  const list = q && !looksLikeWorkshop ? all.filter((m) => m.id.toLowerCase().includes(q.toLowerCase()) || mapLabel(m.id).toLowerCase().includes(q.toLowerCase())) : all;

  const toggle = (id: string) => {
    if (ro) return;
    const has = s.maps.includes(id);
    if (s.map_choice === "host" && s.best_of === 1) return patch({ maps: [id] });
    if (has) {
      if (s.maps.length === 1) return;
      return patch({ maps: s.maps.filter((m) => m !== id) });
    }
    if (s.map_choice === "host" && s.maps.length >= s.best_of) return toast.info(t("Для BO{n} — ровно {n} карт. Сначала уберите лишнюю.", { n: s.best_of }));
    patch({ maps: [...s.maps, id] });
  };

  const addWorkshop = () =>
    start(async () => {
      const r = await lookupWorkshop(q);
      if (r.error || !r.map) return void toast.error(r.error ?? t("Карта не найдена"));
      setExtra((x) => [...x, { id: r.map!, image: r.image }]);
      setQ("");
      if (!s.maps.includes(r.map)) toggle(r.map);
      toast.success(t("Добавлена {title}. Перед первой игрой сервер её скачает — это займёт пару минут.", { title: r.title }));
    });

  return (
    <div className="pt-2">
      {!ro && (
        <div className="mb-3 flex gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && looksLikeWorkshop && addWorkshop()}
            placeholder={t("Название карты или ссылка на мастерскую")}
            className="h-11 min-w-0 flex-1 rounded-[8px] border border-line bg-surface-3 px-3 text-[14px] text-fg outline-none focus:border-accent/50"
          />
          {looksLikeWorkshop ? (
            <button type="button" disabled={pending} onClick={addWorkshop} className={btnClass("secondary", "md")}>
              {pending ? t("Ищем…") : t("Мастерская +")}
            </button>
          ) : (
            q && (
              <button type="button" onClick={() => setQ("")} className={btnClass("ghost", "md")} aria-label={t("Очистить")}>
                {Icon.x("size-4")}
              </button>
            )
          )}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {list.map((m) => {
          const idx = s.maps.indexOf(m.id);
          const on = idx >= 0;
          return (
            <button key={m.id} type="button" onClick={() => toggle(m.id)} disabled={ro} className={cn("group text-left disabled:cursor-default", !on && ro && "opacity-40")}>
              <MapThumb
                map={m.id}
                image={m.image ?? images[m.id]}
                className={cn("h-[78px] rounded-[8px] border transition-all", on ? "border-accent ring-1 ring-accent" : "border-ink/[0.06] group-hover:border-ink/25")}
              >
                <span className="absolute bottom-1.5 left-2 text-[13.5px] font-bold text-white drop-shadow-sm">{mapLabel(m.id)}</span>
                {on && s.map_choice === "host" && s.best_of > 1 && (
                  <span className="num absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-accent text-[11px] font-bold text-accent-ink">{idx + 1}</span>
                )}
                {m.id.includes("@") && <span className="absolute left-1.5 top-1.5 rounded-[6px] bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-white">{t("мастерская")}</span>}
              </MapThumb>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Templates({ s, patch, templates, onChange }: { s: LobbySettings; patch: Patch; templates: Template[]; onChange: () => void }) {
  const t = useT();
  const toast = useToast();
  const [name, setName] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="rounded-[12px] bg-gradient-to-r from-accent/[0.12] to-warm/[0.1] p-4">
      <div className="mb-3 text-[13px] font-medium text-fg-2">{t("Шаблоны настроек")}</div>
      <div className="flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button key={p.key} type="button" title={t(p.text)} onClick={() => patch(p.settings)} className={btnClass("secondary", "sm")}>
            {t(p.name)}
          </button>
        ))}
        {templates.map((tpl) => (
          <span key={tpl.id} className="inline-flex items-center rounded-[7px] border border-accent/30 bg-accent/[0.08]">
            <button type="button" onClick={() => patch(tpl.settings)} className="h-9 px-3 text-[13px] font-semibold text-fg">
              {tpl.name}
            </button>
            <button
              type="button"
              aria-label={t("Удалить шаблон")}
              onClick={() => start(async () => void (await deleteTemplate(tpl.id), onChange()))}
              className="h-9 pr-2.5 text-fg-3 hover:text-danger"
            >
              {Icon.x("size-3.5")}
            </button>
          </span>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("Сохранить текущие как…")}
          maxLength={40}
          className="h-9 min-w-0 flex-1 rounded-[7px] border border-line bg-surface-3 px-3 text-[13px] text-fg outline-none"
        />
        <button
          type="button"
          disabled={pending || name.trim().length < 2}
          onClick={() =>
            start(async () => {
              const r = await saveTemplate(name, s);
              if (r?.error) return void toast.error(r.error);
              setName("");
              toast.success(t("Шаблон сохранён"));
              onChange();
            })
          }
          className={btnClass("primary", "sm")}
        >
          {t("Сохранить")}
        </button>
      </div>
    </div>
  );
}
