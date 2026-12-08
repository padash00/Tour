"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ClipView, NADE_COLOR, SIDE_COLOR, placeLabel, useGzJson } from "./replay";

/*
 * Разбор игрока против топов (server/analyzer/coach.mjs): цифры «ты / топы», выводы по темам,
 * у каждого момента — два клипа рядом: слева твой момент, справа такой же момент у про.
 */

type ClipRef = { analysis: string; round: number; t: number; t1?: number; end?: number; who: string | null };
type Moment = ClipRef & {
  place?: string | null; side?: "T" | "CT"; by?: string; weapon?: string; rt?: number;
  type?: string; from?: string | null; to?: string | null; standard?: boolean;
  died?: boolean; gotKill?: boolean; gap?: number; proDied?: number | null; proCount?: number;
  vs?: number; won?: boolean; kills?: number; route?: string[]; nades?: string[]; proWin?: number | null;
  proShare?: number;
  why?: { proFrom: string | null; proRt: number | null; proRate: number | null; throwOff: number | null; landOff: number | null; late: number | null; alt: { to: string; rate: number } | null };
  at?: number; react?: number; proReact?: number; waited?: number; proTo?: string | null; proRate?: number; proStay40?: number; proRt?: number | null; traded?: boolean; zone?: string;
  rifleShots?: number; moving?: number; burst?: number; secs?: number;
  shots?: number; team?: number; mate?: string; dist?: number; self?: boolean; enemies?: number; kind?: string; equip?: number; money?: number; teamAvg?: number;
  pro?: (ClipRef & { from?: string; to?: string; route?: string[]; nades?: string[]; tradeS?: number; victim?: string | null; by?: string | null }) | null;
};
type Pair = [number | null, number | null];
type Skill = {
  accuracy: Pair; hs: Pair; firstBullet: Pair; spray: Pair; shotsPerKill: Pair; enemiesPerFlash: Pair; blindSecPerFlash: Pair; teamFlashPct: Pair; flashKillPct: Pair; heDmg: Pair; mollyDmg: Pair;
  counterStrafe?: Pair; ttd?: Pair; crosshair?: Pair; utilOnDeath?: Pair; ctSmokeStop?: Pair; tradeAttempt?: Pair; tradeSuccess?: Pair; tradedAttempt?: Pair; tradedSuccess?: Pair;
};
type RoleNums = { rounds: number; win: number; kpr: number; death: number; earlyDeath: number; traded: number; stay40: number; stay60: number; leftAt: number | null; leftTo: { place: string; share: number }[]; react: number | null; reactN: number; stayedAfter: number; nadesPerRound: number };
type Zone = {
  side: "T" | "CT"; zone: string; rounds: number; me: RoleNums;
  pro: (RoleNums & { share: number; pros: { name: string; team: string | null; n: number }[] }) | null;
  nades: { type: string; to: string; pro: number; proRt: number | null; mine: number; mineRt: number | null }[];
  odd: { type: string; to: string; rounds: number; rt: number | null }[];
  moments: Moment[];
};
type Finding = { topic: string; title: string; moments: Moment[]; perRound?: Record<string, [number, number]>; skill?: Skill; zones?: Zone[] };
type Highlight = ClipRef & { kind: string; title: string; kills: number; hs?: number; weapons?: string[] };
type Fight = { at: number; enemy: string; place: string | null; shots: number; hits: number; head: number; dmg: number; took: number; firstHit: string; result: string; moving: number | null; rifleShots: number; ttd: number | null; aimDeg: number | null };
type RoundStory = {
  n: number; side: "T" | "CT"; won: boolean; buy: string | null; equip: number | null;
  route: { place: string; at: number }[]; at20: string | null; at20Pro: number | null;
  nades: { type: string; from: string | null; to: string | null; at: number; enemies?: number }[];
  fights: Fight[]; kills: { at: number; victim: string; hs: boolean }[]; damage: number;
  death: { at: number; place: string | null; by: string | null; traded: boolean; nearestMate: number | null; util: number | null } | null;
  bomb: string | null; tags: string[]; start: number; end: number; text: string;
};
type Report = {
  v: number; map: string; player: { name: string; steamid: string }; analysis: string; proMaps: number;
  stats: { rounds: number; kpr: [number, number]; dpr: [number, number]; adr: [number, number]; openingDeathRate: [number, number]; openingKillRate: [number, number]; traded: [number, number]; nadesPerRound: Record<string, [number, number]> };
  findings: Finding[];
  highlights?: Highlight[];
  rounds?: RoundStory[];
  skill?: Skill;
};

const TR = 64;
const P = (n: string | null | undefined) => (n ? placeLabel(n) : "?");
const t = (s?: number) => (s == null ? "" : `${Math.floor(Math.max(0, s) / 60)}:${String(Math.round(Math.max(0, s) % 60)).padStart(2, "0")}`);
const NADE_ONE: Record<string, string> = { smoke: "смок", flash: "флешка", molotov: "молотов", he: "HE" };
const ORDER = ["trades", "opening_deaths", "aim", "utility", "flashes", "repeeks", "clutches", "economy", "positions"];
const ABOUT: Record<string, string> = {
  trades: "Размен — когда напарник убивает твоего убийцу. «Мог разменять» — ты был в 10 м от убийцы напарника или видел его; «пытался» — вступил с ним в бой за 5 секунд. Ниже — смерти без размена и моменты, когда напарника убили рядом, а ты не вступил.",
  opening_deaths: "Первая смерть раунда — самое дорогое: команда сразу играет 4 против 5. Справа — как про на этом же месте выигрывает первую дуэль.",
  utility: "Каждую твою гранату сравниваем с раскидками топов: та же точка броска и то же место падения — «как у топов». Справа — как её кидает про.",
  repeeks: "Второй тайминг — выглянул, спрятался и снова вышел в тот же угол. Соперник уже ждёт, поэтому это часто кончается смертью.",
  clutches: "Последний живой против одного или нескольких. Справа — выигранный клатч про в похожей ситуации.",
  positions: "Где ты стоишь на 20-й секунде раунда и насколько часто там стоят топы. Редкая позиция — не ошибка, но повод проверить, зачем ты там.",
  aim: "Считаем только выстрелы в бою (видел врага или шёл обмен уроном). Время до урона — от появления врага до первого попадания. Довод прицела — на сколько градусов пришлось довести прицел до попадания: меньше — значит прицел уже стоял на уровне головы. Контрстрейф — доля выстрелов из винтовки с остановки (скорость ниже 34% от максимальной). Спрей — очереди из винтовки от 3 пуль.",
  flashes: "Хорошая флешка ослепляет врагов дольше 1.1 секунды и не трогает своих. Слепота — по самому ослеплённому врагу. Ниже — флешки, которые ослепили своих или никого; справа — как про кидает флешку в это место.",
  economy: "Закупка вместе с командой — основа экономики. Форс в одного, сейв, когда все купились, и недокуп с деньгами в кармане обычно стоят раунда.",
};

function SkillRow({ items }: { items: (readonly [string, Pair, "up" | "down", string?])[] }) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {items.map(([label, [me, pro], better, unit]) => {
        const good = me == null || pro == null ? null : better === "up" ? me >= pro : me <= pro;
        return (
          <div key={label} className="rounded-lg border border-line-subtle bg-ink/[0.04] px-3 py-2">
            <div className="text-[12px] text-fg-2">{label}</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className={`num text-[19px] font-black ${good == null ? "text-fg" : good ? "text-ok" : "text-danger"}`}>{me ?? "—"}{me != null ? unit ?? "" : ""}</span>
              <span className="text-[12px] text-fg-3">топы {pro ?? "—"}{pro != null ? unit ?? "" : ""}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function momentText(f: Finding, m: Moment) {
  const head = `Раунд ${m.round}${m.rt != null ? ` · ${t(m.rt)}` : ""}`;
  switch (f.topic) {
    case "opening_deaths":
      return { head, body: `Умер первым на ${P(m.place)} — убил ${m.by} (${m.weapon})`, tone: "bad" as const };
    case "trades":
      if (m.kind === "missed") return { head, body: `Напарника ${m.mate ?? ""} убил ${m.by ?? "?"}${m.place ? ` на ${P(m.place)}` : ""} в ${Math.round((m.dist ?? 0) / 100)} м от тебя — ты не вступил в бой`, tone: "warn" as const, tag: "упущенный размен" };
      return { head, body: `Смерть на ${P(m.place)} — напарника рядом не было, не разменяли`, tone: "bad" as const };
    case "utility":
      return { head, body: `${NADE_ONE[m.type ?? ""] ?? m.type}: ${P(m.from)} → ${P(m.to)}`, tone: m.standard ? ("good" as const) : ("warn" as const), tag: m.standard ? "как у топов" : "не так, как у топов" };
    case "repeeks":
      return { head, body: `${P(m.place)}: снова вышел через ${m.gap} с → ${m.died ? "умер" : m.gotKill ? "убил" : "без результата"}${m.proDied != null ? ` · у топов здесь умирают в ${m.proDied}%` : ""}`, tone: m.died ? ("bad" as const) : ("good" as const) };
    case "clutches":
      return { head, body: `1 против ${m.vs} — ${m.won ? "вытащил" : "проиграл"}, убил ${m.kills}${m.route?.length ? ` · ${m.route.map(P).join(" → ")}` : ""}${m.proWin != null ? ` · топы выигрывают 1v${m.vs} в ${m.proWin}%` : ""}`, tone: m.won ? ("good" as const) : ("bad" as const) };
    case "aim":
      return { head, body: `Умер после очереди мимо: ${m.shots} выстрелов, ни одного попадания — убил ${m.by ?? "?"}`, tone: "bad" as const };
    case "flashes":
      return {
        head,
        body: `Флешка ${P(m.from)} → ${P(m.to)}: ${m.team ? `ослепила своих (${m.team})` : ""}${m.team && m.self ? ", " : ""}${m.self ? "ослепила тебя" : ""}${!m.team && !m.self ? "никого не ослепила" : ""}${m.enemies ? ` · врагов: ${m.enemies}` : ""}`,
        tone: m.team || m.self ? ("bad" as const) : ("warn" as const),
      };
    case "economy": {
      const what = m.kind === "force_alone" ? `Форс в одного: у тебя $${m.equip}, у команды в среднем $${m.teamAvg}` : m.kind === "save_alone" ? `Сейв в одного: у тебя $${m.equip}, команда купилась ($${m.teamAvg})` : `Недокуп: снаряжение $${m.equip}, а в кармане $${m.money}`;
      return { head, body: `${what} · раунд ${m.won ? "выигран" : "проигран"}`, tone: m.won ? ("warn" as const) : ("bad" as const) };
    }
    case "positions":
      return { head: `Раунд ${m.round}`, body: `${m.side} · ${P(m.place)} — у топов здесь ${m.proShare}% игроков на 0:20`, tone: (m.proShare ?? 0) < 3 ? ("warn" as const) : ("good" as const), tag: (m.proShare ?? 0) < 3 ? "редкая позиция" : undefined };
    default:
      return { head, body: "", tone: "good" as const };
  }
}

/** Момент на позиции — обычными словами: что сделал и как на этой же позиции играют топы */
function roleText(m: Moment) {
  switch (m.kind) {
    case "early_death":
      return { tag: "ранняя смерть", body: `Умер на позиции на ${t(m.at)}${m.traded ? "" : " — и отомстить за тебя не успели"}. Топы здесь так рано умирают в ${m.proRate}% раундов.` };
    case "left_early":
      return { tag: "рано ушёл", body: `Ушёл с позиции на ${t(m.at)} → ${P(m.to)}, хотя стрельбы ещё нигде не было. Топы в ${m.proStay40}% раундов стоят здесь до 0:40.` };
    case "slow_rotate":
      return { tag: "поздняя перетяжка", body: `Пошёл на перетяжку через ${m.react} с после первого убийства в другом месте. Топы уходят отсюда через ${m.proReact} с.` };
    case "no_rotate":
      return { tag: "нет перетяжки", body: `Стрельба шла в другом месте ${m.waited} с, а ты остался на позиции. Топы уходят отсюда через ${m.proReact} с${m.proTo ? ` — обычно на ${P(m.proTo)}` : ""}.` };
    default:
      return { tag: "нет гранаты", body: `Не кинул ${NADE_ONE[m.type ?? ""] ?? m.type} в ${P(m.to)}. Топы с этой позиции кидают его в ${m.proShare}% раундов${m.proRt != null ? `, обычно на ${t(m.proRt)}` : ""}.` };
  }
}

function RoleRow({ label, me, pro, unit = "%", better }: { label: string; me: number | null; pro: number | null; unit?: string; better?: "up" | "down" }) {
  const tone = me == null || pro == null || !better ? "text-fg" : (better === "up" ? me >= pro : me <= pro) ? "text-ok" : "text-danger";
  return (
    <div className="flex items-baseline justify-between gap-3 rounded-control bg-bg/60 px-3 py-2 shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
      <span className="text-[13px] text-fg-2">{label}</span>
      <span className="num text-[14px]"><b className={tone}>{me == null ? "—" : `${me}${unit}`}</b><span className="text-fg-3"> / {pro == null ? "—" : `${pro}${unit}`}</span></span>
    </div>
  );
}

/** Вкладка «Позиции»: какие зоны карты играл игрок и как эти же зоны играют топы */
function Roles({ f, data, open, setOpen }: { f: Finding; data: Report; open: string | null; setOpen: (k: string | null) => void }) {
  return (
    <>
      <p className="text-[13.5px] text-fg-2">
        Позиция — место, где ты провёл начало раунда (с 0:10 по 0:30). Для каждой смотрим, что на ней делают топы: какие гранаты кидают и когда, сколько стоят,
        когда уходят на помощь. Цифры парами: <b className="text-fg">ты</b> / топы.
      </p>
      {(f.zones ?? []).map((z) => (
        <section key={`${z.side}-${z.zone}`} className="ds-card rounded-feature border border-line-subtle bg-surface p-4 text-fg sm:p-5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="rounded px-1.5 text-[12px] font-black text-[#0b0d09]" style={{ background: SIDE_COLOR[z.side] }}>{z.side === "T" ? "Атака" : "Защита"}</span>
            <h2 className="text-[20px] font-extrabold">{P(z.zone)}</h2>
            <span className="text-[13.5px] text-fg-2">{z.rounds} {z.rounds === 1 ? "раунд" : z.rounds < 5 ? "раунда" : "раундов"}</span>
            {z.rounds < 3 && <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11.5px] font-bold text-warn">мало раундов — выводы осторожные</span>}
          </div>
          {z.pro ? (
            <>
              <p className="mt-1.5 text-[13.5px] text-fg-2">
                У топов эту позицию чаще всех играют: <b className="text-fg">{z.pro.pros.slice(0, 4).map((p) => p.name).join(", ")}</b> — всего {z.pro.rounds} раундов в библиотеке.
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <RoleRow label="Раунд выигран" me={z.me.win} pro={z.pro.win} better="up" />
                <RoleRow label="Умер в раунде" me={z.me.death} pro={z.pro.death} better="down" />
                <RoleRow label="Умер на позиции до 0:30" me={z.me.earlyDeath} pro={z.pro.earlyDeath} better="down" />
                <RoleRow label="На 0:40 всё ещё на позиции" me={z.me.stay40} pro={z.pro.stay40} />
                <RoleRow label="Убийств за раунд" me={z.me.kpr} pro={z.pro.kpr} unit="" better="up" />
                <RoleRow label="Гранат за раунд" me={z.me.nadesPerRound} pro={z.pro.nadesPerRound} unit="" better="up" />
              </div>
              {z.pro.leftTo.length > 0 && (
                <p className="mt-3 text-[13.5px] text-fg-2">
                  Куда топы уходят с этой позиции: {z.pro.leftTo.slice(0, 3).map((x) => `${P(x.place)} (${x.share}%)`).join(", ")}
                  {z.pro.react != null && z.pro.reactN >= 8 ? ` · на перетяжку срываются через ${z.pro.react} с после первого убийства в другом месте` : ""}.
                </p>
              )}
              {z.nades.length > 0 && (
                <div className="mt-4">
                  <div className="text-[12px] font-bold uppercase tracking-wide text-fg-3">Что топы кидают с этой позиции</div>
                  <div className="mt-2 space-y-1.5">
                    {z.nades.map((n) => (
                      <div key={`${n.type}-${n.to}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-control bg-bg/60 px-3 py-2 text-[14px] shadow-[inset_0_0_0_1px_var(--color-line-subtle)]">
                        <span className="inline-block size-2.5 shrink-0 rounded-full shadow-[0_0_0_1px_var(--color-line-strong)]" style={{ background: NADE_COLOR[n.type] }} />
                        <span className="min-w-0 flex-1 font-semibold">{NADE_ONE[n.type] ?? n.type} → {P(n.to)}</span>
                        <span className="num text-[13px] text-fg-2">топы: в {n.pro}% раундов{n.proRt != null ? `, на ${t(n.proRt)}` : ""}</span>
                        <span className={`num text-[13px] font-bold ${n.mine > 0 ? "text-ok" : n.pro >= 40 ? "text-danger" : "text-fg-3"}`}>ты: {n.mine} из {z.rounds}{n.mine > 0 && n.mineRt != null ? `, на ${t(n.mineRt)}` : ""}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {z.odd.length > 0 && (
                <p className="mt-3 text-[13.5px] text-fg-2">
                  Твои гранаты отсюда, которых у топов с этой позиции нет: {z.odd.map((o) => `${NADE_ONE[o.type] ?? o.type} → ${P(o.to)}${o.rounds > 1 ? ` ×${o.rounds}` : ""}`).join(", ")}. Это не обязательно ошибка — но проверь, что она что-то закрывает.
                </p>
              )}
            </>
          ) : (
            <p className="mt-2 text-[14px] text-fg-2">Топы в библиотеке на этой позиции почти не стоят — сравнить не с чем. Возможно, это место не для начала раунда.</p>
          )}
          {z.moments.length > 0 && (
            <div className="mt-4 space-y-2">
              <div className="text-[12px] font-bold uppercase tracking-wide text-fg-3">Что было не так</div>
              {z.moments.map((m, i) => {
                const key = `role-${z.side}-${z.zone}-${i}`;
                const x = roleText(m);
                const on = open === key;
                return (
                  <div key={key} className={`rounded-xl border bg-bg/60 ${on ? "border-accent" : "border-warn/40"}`}>
                    <button type="button" onClick={() => setOpen(on ? null : key)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left">
                      <span className="text-[12.5px] font-bold text-fg-3">Раунд {m.round}</span>
                      <span className="min-w-0 flex-1 text-[14.5px] font-semibold">{x.body}</span>
                      <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11.5px] font-bold text-warn">{x.tag}</span>
                      <span className="text-[12.5px] font-semibold text-accent">{on ? "скрыть" : "▶ ты / про"}</span>
                    </button>
                    {on && <div className="px-3 pb-3"><Compare f={f} m={m} me={data.player.name} /></div>}
                  </div>
                );
              })}
            </div>
          )}
          {z.pro && z.moments.length === 0 && <p className="mt-3 text-[14px] text-ok">Явных расхождений с топами на этой позиции не нашли.</p>}
        </section>
      ))}
    </>
  );
}

const TONE = { good: "border-ok/30", warn: "border-warn/40", bad: "border-danger/40" };

/** Граната по шагам: что сделал, чем это отличается от топов и как надо */
function nadeSteps(m: Moment): { ok: boolean; lines: string[] } | null {
  const w = m.why;
  if (!w) return null;
  const name = NADE_ONE[m.type ?? ""] ?? m.type ?? "граната";
  const lines = [`Что сделал: ${name} с ${P(m.from)} в ${P(m.to)}${m.rt != null ? ` на ${t(m.rt)}` : ""}.`];
  if (m.standard) {
    lines.push((w.proRate ?? 0) >= 5 ? `Так же кидают топы — эта граната у них в ${w.proRate}% раундов: место броска и место, куда легла, совпадают.` : "Такой бросок у топов есть, но редкий: место броска и место, куда легла, совпадают с их вариантом.");
    if (w.late != null) { lines.push(`Что не так: поздно. Топы кидают её на ${t(w.proRt ?? undefined)}, ты — на ${w.late} с позже. К этому времени противник уже занял позицию, которую граната должна была закрыть.`); lines.push("Как надо: кидай её сразу, в свой тайминг — справа видно, в какой момент её кидает про."); return { ok: false, lines }; }
    return { ok: true, lines };
  }
  if (w.throwOff != null) {
    if ((w.landOff ?? 0) > 4.4) lines.push(`Что не так: легла в ${w.landOff} м от места, куда её кладут топы. В ${P(m.to)} она попала, но закрывает не тот проход — остаётся щель.${(w.throwOff ?? 0) > 7.6 ? ` Кидал ты тоже с другого места — в ${w.throwOff} м от их точки.` : ""}`);
    else lines.push(`Что не так: легла почти туда же, куда кладут топы, но ты кидал с другого места — в ${w.throwOff} м от их точки${w.proFrom && w.proFrom !== m.from ? ` (они кидают с ${P(w.proFrom)})` : ""}. С чужой точки граната летит дольше или ложится неровно.`);
    if (w.late != null) lines.push(`И поздно: топы кидают её на ${t(w.proRt ?? undefined)}, ты — на ${w.late} с позже.`);
    lines.push("Как надо: справа про кидает эту же гранату — запомни, где он встаёт и куда целится.");
  } else {
    lines.push(`Что не так: топы ${name} в ${P(m.to)} не кидают вообще — в библиотеке такого броска нет.`);
    lines.push(w.alt ? `Как надо: с ${P(m.from)} топы кидают ${name} в ${P(w.alt.to)} (в ${w.alt.rate}% раундов) — справа пример.` : "Проверь, что эта граната что-то закрывает: если после неё никто не вышел и никого не ослепило — она потрачена зря.");
  }
  return { ok: false, lines };
}

/** Любой момент по шагам: что сделал, что в этом не так и как надо. null — для этой темы шагов нет */
function stepsOf(f: Finding, m: Moment): { ok: boolean; lines: string[] } | null {
  const bad = (...lines: string[]) => ({ ok: false, lines });
  switch (f.topic) {
    case "utility":
      return nadeSteps(m);
    case "aim": {
      const first = `Что сделал: ${m.secs != null ? `за ${m.secs} с до смерти ` : ""}выстрелил ${m.shots} раз и ни разу не попал — убил ${m.by ?? "противник"}${m.weapon ? ` (${m.weapon})` : ""}.`;
      if (m.rifleShots == null) return bad(first, "Что не так: вся очередь ушла мимо. Посмотри слева, где стоял прицел перед контактом и двигался ли ты во время стрельбы.", "Как надо: прицел заранее на уровне головы, остановка перед выстрелом, короткие очереди по 2–4 пули.");
      const lines = [first];
      const onMove = m.rifleShots > 0 && (m.moving ?? 0) / m.rifleShots >= 0.5;
      const spray = (m.burst ?? 0) >= 6;
      if (onMove) lines.push(`Что не так: ${m.moving} из ${m.rifleShots} выстрелов сделаны на ходу. Пока ты двигаешься, пули из винтовки летят в сторону от прицела — попасть можно только случайно.`);
      if (spray) lines.push(`${onMove ? "И зажал" : "Что не так: зажал"} очередь из ${m.burst} патронов. После 3–4-й пули отдача уводит ствол вверх и в сторону, без контроля вся остальная очередь идёт над головой противника.`);
      if (!onMove && !spray) lines.push(`Что не так: ${m.rifleShots > 0 ? "стрелял с места и короткими очередями, но прицел" : "ни одна пуля не попала — прицел в момент выстрела"} стоял не на противнике. Значит, ты не ждал его там, откуда он вышел, и доводил прицел уже под огнём.`);
      lines.push(onMove ? "Как надо: сначала остановись — отпусти клавишу движения и коротко нажми противоположную, — и только потом стреляй. На это уходит десятая доля секунды, а первая пуля летит точно в прицел." : spray ? "Как надо: 2–4 пули, пауза, снова 2–4 пули. На дальней дистанции — по одной-две. Зажим работает только вблизи и с контролем отдачи вниз." : "Как надо: держи прицел на уровне головы там, откуда противник появится, ещё до контакта. Тогда останется только нажать, а не тянуть мышь.");
      return bad(...lines);
    }
    case "economy": {
      const end = `Раунд ${m.won ? "выигран, но риск был лишним" : "проигран"}.`;
      if (m.kind === "force_alone") return bad(`Что сделал: купился на $${m.equip}, когда команда копила — у остальных в среднем $${m.teamAvg}.`, `Что не так: один с винтовкой рядом с четырьмя пистолетами раунд не вытащит, а деньги сгорят. В следующем раунде команда купится полностью, а ты останешься без оружия. ${end}`, "Как надо: копи вместе с командой. Если хочется что-то взять — только то, о чём договорились все: например, пистолет и броня.");
      if (m.kind === "save_alone") return bad(`Что сделал: вышел со снаряжением на $${m.equip}, а команда купилась — у остальных в среднем $${m.teamAvg}.`, `Что не так: команда играет раунд закупки по сути вчетвером. Твои деньги остались в кармане и раунду не помогли. ${end}`, "Как надо: покупайся вместе с командой. Не хватает на винтовку — попроси дроп или возьми пистолет-пулемёт с бронёй и гранатами.");
      return bad(`Что сделал: в раунде закупки взял снаряжения на $${m.equip}, а в кармане осталось $${m.money}.`, `Что не так: на эти деньги не куплены броня с каской, гранаты или набор сапёра. Команда закупилась полностью (в среднем $${m.teamAvg}), а ты вышел слабее. ${end}`, "Как надо: в раунде закупки трать всё нужное сразу — броня с каской, полный набор гранат, на защите — набор сапёра. Оставлять стоит только запас на следующую закупку.");
    }
    case "flashes": {
      const what = `Что сделал: флешка с ${P(m.from)} в ${P(m.to)}${m.enemies ? `, ослепила врагов: ${m.enemies}` : ""}.`;
      if (m.team || m.self) return bad(what, `Что не так: она ослепила ${m.team ? `своих (${m.team})` : ""}${m.team && m.self ? " и " : ""}${m.self ? "тебя самого" : ""}. Слепой напарник в этот момент не может ни выйти, ни разменять.`, `Как надо: предупреждай о флешке голосом и кидай так, чтобы она взорвалась за углом или над головой противника, а не перед своими.${m.pro ? " Справа — как эту флешку кидает про." : ""}`);
      return bad(what, "Что не так: она никого не ослепила — взорвалась там, куда противник не смотрел, или слишком рано.", `Как надо: флешка должна взорваться в момент, когда ты или напарник выходите, и в поле зрения противника.${m.pro ? " Справа — как её кидает про." : ""}`);
    }
    case "opening_deaths":
      return bad(`Что сделал: умер первым в раунде на ${P(m.place)}${m.rt != null ? ` на ${t(m.rt)}` : ""} — убил ${m.by ?? "противник"}${m.weapon ? ` (${m.weapon})` : ""}.`, "Что не так: первая смерть оставляет команду вчетвером против пятерых на весь раунд. Чаще всего так умирают, когда выходят на контакт без флешки и без напарника рядом.", `Как надо: на первый контакт — после флешки или вдвоём, чтобы напарник мог сразу разменять.${m.pro ? " Справа — как на этом месте играют топы." : ""}`);
    case "repeeks":
      if (!m.died) return null;
      return bad(`Что сделал: на ${P(m.place)} вышел второй раз через ${m.gap} с после первого выхода и умер.`, `Что не так: противник уже знал, где ты, и держал прицел на этом углу${m.proDied != null ? `. У топов такой повторный выход заканчивается смертью в ${m.proDied}% случаев` : ""}.`, "Как надо: после первого выхода смени место или высоту — выйди с другой стороны, присядь, отойди дальше. Или выходи снова только после флешки.");
    case "clutches":
      if (m.won) return null;
      return bad(`Что сделал: остался один против ${m.vs}, убил ${m.kills ?? 0}${m.route?.length ? `, шёл ${m.route.map(P).join(" → ")}` : ""}.`, `Что не так: раунд проигран${m.proWin != null ? `. Топы выигрывают такую ситуацию в ${m.proWin}% случаев` : ""} — в одиночку его берут не стрельбой, а временем и позицией.`, `Как надо: не давай противникам стрелять в тебя вдвоём — бери их по одному, используй время и бомбу, меняй позицию после каждого убийства.${m.pro ? " Справа — выигранный клатч про в похожей ситуации." : ""}`);
    default:
      return null;
  }
}

function Compare({ f, m, me }: { f: Finding; m: Moment; me: string }) {
  const myEnd = f.topic === "clutches" ? (m.end ?? m.t) + 2 * TR : (m.t1 ?? m.t) + (f.topic === "utility" && m.type === "smoke" ? 5 : 3) * TR;
  const myFrom = f.topic === "clutches" ? m.t - TR : f.topic === "positions" ? m.t - 6 * TR : m.t - 5 * TR;
  const pro = m.pro;
  const proEnd = pro ? (f.topic === "clutches" ? (pro.end ?? pro.t) + 2 * TR : (pro.t1 ?? pro.t) + (f.topic === "utility" && m.type === "smoke" ? 5 : 3) * TR) : 0;
  const steps = stepsOf(f, m);
  return (
    <>
    {steps && (
      <ul className={`mt-3 space-y-1 rounded-control px-3 py-2.5 text-[14px] shadow-[inset_0_0_0_1px_var(--color-line-subtle)] ${steps.ok ? "bg-ok/[0.07]" : "bg-warn/[0.07]"}`}>
        {steps.lines.map((l, i) => <li key={i} className={i === 0 ? "text-fg-2" : "text-fg"}>{l}</li>)}
      </ul>
    )}
    <div className="mt-3 grid gap-3 lg:grid-cols-2">
      <div>
        <div className="mb-1.5 text-[13px] font-bold text-fg">Ты · {me} · раунд {m.round}</div>
        <ClipView analysisId={m.analysis} clip={{ round: m.round, from: myFrom, to: f.topic === "positions" ? m.t + 4 * TR : myEnd }} focusName={me} />
      </div>
      <div>
        {pro ? (
          <>
            <div className="mb-1.5 text-[13px] font-bold text-accent">Про · {pro.who} · раунд {pro.round}{pro.from ? ` · ${P(pro.from)} → ${P(pro.to)}` : ""}{pro.tradeS != null ? ` · ${pro.victim ?? "игрок"} умер — ${pro.by ?? "напарник"} отомстил за ${pro.tradeS} с` : ""}</div>
            <ClipView analysisId={pro.analysis} clip={{ round: pro.round, from: f.topic === "clutches" ? pro.t - TR : pro.t - 5 * TR, to: proEnd }} focusName={pro.who} />
          </>
        ) : (
          <div className="flex h-full min-h-40 items-center justify-center rounded-2xl border border-dashed border-line p-6 text-center text-[14px] text-fg-2">
            {f.topic === "trades"
              ? "Здесь сравнивать не с кем: суть ошибки — ты был один. Держись в 1–2 секундах от напарника, чтобы он мог разменять."
              : f.topic === "aim"
                ? "Посмотри слева, куда смотрел прицел до контакта и как ты стрелял. Топы попадают первой пулей чаще: прицел заранее на уровне головы, стрельба с остановки, короткие очереди вместо зажима."
                : f.topic === "economy"
                  ? "Закупайтесь вместе: если команда копит — копи тоже, если команда покупается — докупи всё (броня, гранаты, оружие). Деньги в кармане в раунде с закупкой — потерянный раунд."
                  : "Для этого момента у топов в библиотеке пока нет похожего примера — станет больше с новыми про-демками."}
          </div>
        )}
      </div>
    </div>
    </>
  );
}

/** Простая разметка ответа тренера: ### заголовки, списки, **жирный** */
function Md({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*)/g).map((x, i) => (x.startsWith("**") && x.endsWith("**") ? <strong key={i} className="text-fg">{x.slice(2, -2)}</strong> : x));
  const out: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => { if (list.length) { out.push(<ul key={`u${out.length}`} className="ml-5 list-disc space-y-1.5">{list}</ul>); list = []; } };
  text.split("\n").forEach((line, i) => {
    const l = line.trim();
    if (!l) { flush(); return; }
    if (l.startsWith("### ")) { flush(); out.push(<h3 key={i} className="mt-4 text-[16px] font-extrabold text-accent first:mt-0">{l.slice(4)}</h3>); return; }
    const li = /^(?:[-•*]|\d+[.)])\s+(.*)$/.exec(l);
    if (li) { list.push(<li key={i}>{inline(li[1])}</li>); return; }
    flush();
    out.push(<p key={i}>{inline(l)}</p>);
  });
  flush();
  return <div className="space-y-2 text-[14.5px] leading-relaxed text-fg">{out}</div>;
}

function CoachText({ analysisId, steamid }: { analysisId: string; steamid: string }) {
  const url = `/api/analysis/coach/${analysisId}/${steamid}/text`;
  const [state, setState] = useState<{ text: string | null; at?: string; error?: string; loading: boolean }>({ text: null, loading: true });
  useEffect(() => {
    fetch(url).then((r) => r.json()).then((d) => setState({ text: d.text ?? null, at: d.at, loading: false })).catch(() => setState({ text: null, loading: false }));
  }, [url]);
  const write = async () => {
    setState((s) => ({ ...s, loading: true, error: undefined }));
    const r = await fetch(url, { method: "POST" });
    const d = await r.json().catch(() => ({}));
    setState(r.ok ? { text: d.text, at: d.at, loading: false } : { text: state.text, loading: false, error: d.error ?? `HTTP ${r.status}` });
  };
  return (
    <div className="ds-card rounded-feature border border-accent/40 bg-surface p-4 text-fg sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="text-[13px] font-bold uppercase tracking-wide text-accent">ИИ-тренер</div>
        {state.at && <span className="text-[12px] text-fg-3">написан {new Date(state.at).toLocaleString("ru-RU")}</span>}
        <button type="button" onClick={write} disabled={state.loading} className="ml-auto rounded-md bg-accent px-3 py-1.5 text-[13px] font-bold text-accent-ink disabled:opacity-50">
          {state.loading ? "Тренер пишет… (до минуты)" : state.text ? "Переписать" : "Написать разбор"}
        </button>
      </div>
      {state.error && <p className="mt-2 text-[13.5px] text-danger">Не получилось: {state.error}</p>}
      {state.text ? <div className="mt-3"><Md text={state.text} /></div> : !state.loading && <p className="mt-2 text-[14px] text-fg-2">Тренер посмотрит все сравнения ниже и напишет, что главное, где ошибки (с раундами и примером про) и что делать в следующей игре.</p>}
    </div>
  );
}

const BAD_TAGS = ["умер первым", "смерть без размена", "упустил размен", "умер после очереди мимо", "флешка по своим", "флешка в никуда", "форс в одного", "сейв в одного", "недокуп", "повторный выход — умер"];

function fightLine(f: Fight) {
  const notes: string[] = [];
  if (f.firstHit === "враг" && f.result === "умер") notes.push("враг попал первым");
  if (f.moving != null && f.rifleShots >= 3 && f.moving / f.rifleShots > 0.5) notes.push(`стрелял на ходу (${f.moving} из ${f.rifleShots})`);
  if (f.shots >= 6 && f.hits === 0) notes.push("ни одного попадания — зажим вместо коротких очередей");
  if (f.ttd != null) notes.push(`от появления врага до попадания ${f.ttd} мс`);
  return { main: `${t(f.at)} · ${f.enemy}${f.place ? ` · ${P(f.place)}` : ""} — ${f.shots} выстр., попал ${f.hits}${f.head ? ` (в голову ${f.head})` : ""}, урон ${f.dmg}, получил ${f.took}`, notes };
}

function RoundsList({ list, me, analysisId }: { list: RoundStory[]; me: string; analysisId: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const [onlyBad, setOnlyBad] = useState(false);
  const shown = onlyBad ? list.filter((r) => r.tags.some((x) => BAD_TAGS.includes(x)) || !r.won) : list;
  return (
    <section className="ds-card rounded-feature border border-line-subtle bg-surface p-4 text-fg sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[18px] font-extrabold">Каждый раунд: что ты делал</h2>
        <button type="button" onClick={() => setOnlyBad((v) => !v)} className="rounded-lg bg-ink/[0.07] px-3 py-1.5 text-[13px] font-bold text-fg hover:bg-ink/[0.11]">
          {onlyBad ? "Показать все раунды" : "Только проигранные и с ошибками"}
        </button>
      </div>
      <p className="mt-1 text-[13.5px] text-fg-2">Путь по карте, гранаты, каждая перестрелка (сколько стрелял и попал, кто попал первым, стрелял ли на ходу), как умер и был ли рядом свой. Нажми на раунд — откроется повтор.</p>
      <div className="mt-3 space-y-2">
        {shown.map((r) => {
          const bad = r.tags.filter((x) => BAD_TAGS.includes(x));
          const good = r.tags.filter((x) => !BAD_TAGS.includes(x));
          return (
            <div key={r.n} className={`ds-coach-round rounded-xl border bg-ink/[0.04] ${bad.length ? "border-danger/35" : "border-line-subtle"}`}>
              <button type="button" onClick={() => setOpen(open === r.n ? null : r.n)} className="flex w-full flex-wrap items-center gap-2 px-3 py-2.5 text-left">
                <span className="text-[15px] font-black">Раунд {r.n}</span>
                <span className="rounded px-1.5 py-0.5 text-[12px] font-bold" style={{ background: SIDE_COLOR[r.side], color: "#0b0d09" }}>{r.side === "T" ? "атака" : "защита"}</span>
                <span className={`rounded px-1.5 py-0.5 text-[12px] font-bold ${r.won ? "bg-ok/20 text-ok" : "bg-danger/20 text-danger"}`}>{r.won ? "выигран" : "проигран"}</span>
                {r.buy && <span className="text-[12.5px] text-fg-3">{r.buy}{r.equip ? ` · $${r.equip}` : ""}</span>}
                {bad.map((x) => <span key={x} className="rounded bg-danger/15 px-1.5 py-0.5 text-[12px] text-danger">{x}</span>)}
                {good.map((x) => <span key={x} className="rounded bg-accent/15 px-1.5 py-0.5 text-[12px] text-accent">{x}</span>)}
                <span className="ml-auto text-[12.5px] text-fg-3">{open === r.n ? "свернуть" : "подробнее"}</span>
              </button>
              {open === r.n && (
                <div className="grid gap-3 border-t border-line-subtle p-3 lg:grid-cols-[1fr_minmax(0,420px)]">
                  <div className="space-y-2 text-[14px] leading-relaxed text-fg">
                    {r.route.length > 0 && (
                      <p><b className="text-fg">Путь:</b> {r.route.map((x) => `${P(x.place)} (${t(x.at)})`).join(" → ")}</p>
                    )}
                    {r.at20 && r.at20Pro != null && (
                      <p className={r.at20Pro < 3 ? "text-warn" : ""}>
                        <b className="text-fg">На 0:20:</b> {P(r.at20)} — {r.at20Pro < 3 ? `топы здесь почти не стоят (${r.at20Pro}%)` : `обычная позиция топов (${r.at20Pro}%)`}
                      </p>
                    )}
                    <p>
                      <b className="text-fg">Гранаты:</b>{" "}
                      {r.nades.length ? r.nades.map((n) => `${n.type} ${P(n.from)} → ${P(n.to)}${n.enemies != null ? ` (ослепил ${n.enemies})` : ""}`).join(", ") : "не бросал"}
                    </p>
                    {r.fights.length > 0 && (
                      <div>
                        <b className="text-fg">Перестрелки:</b>
                        <ul className="mt-1 space-y-1">
                          {r.fights.map((f, k) => {
                            const l = fightLine(f);
                            return (
                              <li key={k} className={`rounded-lg px-2.5 py-1.5 ${f.result === "убил" ? "bg-ok/10" : f.result === "умер" ? "bg-danger/10" : "bg-ink/[0.04]"}`}>
                                <span className="font-bold">{f.result === "убил" ? "✓ убил" : f.result === "умер" ? "✗ умер" : "— разошлись"}</span> · {l.main}
                                {l.notes.length > 0 && <div className="text-[13px] text-fg-2">{l.notes.join(" · ")}</div>}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                    {r.death ? (
                      <p className="text-danger">
                        <b>Смерть:</b> {t(r.death.at)}{r.death.place ? ` на ${P(r.death.place)}` : ""} от {r.death.by ?? "?"}
                        {r.death.nearestMate != null ? (r.death.nearestMate >= 15 ? ` — ближайший свой в ${r.death.nearestMate} м, разменять было некому` : ` — свой был в ${r.death.nearestMate} м`) : ""}
                        {r.death.traded ? ", тебя разменяли" : ", без размена"}
                        {r.death.util ? ` · не использовал гранат на $${r.death.util}` : ""}
                      </p>
                    ) : (
                      <p className="text-ok"><b>Выжил</b>{r.damage ? ` · урон ${r.damage}` : ""}</p>
                    )}
                    {r.bomb && <p><b className="text-fg">Бомба:</b> {r.bomb}</p>}
                  </div>
                  <ClipView analysisId={analysisId} clip={{ round: r.n, from: r.start - 2 * TR, to: r.end }} focusName={me} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const HL_ICON: Record<string, string> = { ace: "💥", "4k": "🔥", "3k": "🔥", clutch: "🧊", entry: "⚡" };

function Highlights({ list, me }: { list: Highlight[]; me: string }) {
  const [cur, setCur] = useState(0);
  const h = list[cur];
  return (
    <div className="ds-card rounded-feature border border-line-subtle bg-surface p-4 text-fg sm:p-5">
      <div className="text-[13px] font-bold uppercase tracking-wide text-accent">Хайлайты</div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {list.map((x, i) => (
          <button key={i} type="button" onClick={() => setCur(i)} className={`rounded-lg px-3 py-1.5 text-[13.5px] font-bold ${i === cur ? "bg-accent text-accent-ink" : "bg-ink/[0.07] text-fg hover:bg-ink/[0.11]"}`}>
            {HL_ICON[x.kind] ?? "★"} {x.title}
          </button>
        ))}
      </div>
      {h && (
        <div className="mt-3 max-w-[760px]">
          <ClipView key={cur} analysisId={h.analysis} clip={{ round: h.round, from: h.t - 4 * TR, to: (h.end ?? h.t) + 3 * TR }} focusName={me} />
          {h.weapons?.length ? <p className="mt-1.5 text-[12.5px] text-fg-3">Оружие: {h.weapons.join(", ")}</p> : null}
        </div>
      )}
    </div>
  );
}

type Dir = "up" | "down";
type Metric = { label: string; pair: Pair; dir: Dir; unit?: string; tip: string };

/** Все показатели «ты / топы» одним списком: из них собираются сильные стороны, зоны роста и общий счёт */
function metricsOf(data: Report): Metric[] {
  const s = data.stats;
  const sk: Partial<Skill> = Object.assign({}, ...data.findings.map((f) => f.skill ?? {}), data.skill ?? {});
  const list: (Metric | null)[] = [
    { label: "Убийств за раунд", pair: s.kpr, dir: "up", tip: "Топы добирают убийства игрой вдвоём: выходят так, чтобы напарник видел того же врага." },
    { label: "Смертей за раунд", pair: s.dpr, dir: "down", tip: "Топы реже умирают зря: после убийства меняют позицию и не выглядывают второй раз в тот же угол." },
    { label: "Урон за раунд", pair: s.adr, dir: "up", unit: "", tip: "Топы набирают урон гранатами до контакта: HE и молотов летят в места, где враг стоит почти всегда." },
    { label: "Убил первым", pair: s.openingKillRate, dir: "up", unit: "%", tip: "Первое убийство топы берут под флешку напарника, а не выходя в одиночку." },
    { label: "Умер первым", pair: s.openingDeathRate, dir: "down", unit: "%", tip: "Топы не открывают раунд в одиночку: первый контакт — всегда с напарником в 1–2 секундах сзади." },
    { label: "Смерти разменяли", pair: s.traded, dir: "up", unit: "%", tip: "Топы ходят парами: если тебя убили, напарник в ту же секунду стреляет в твоего убийцу." },
    sk.accuracy ? { label: "Точность в бою", pair: sk.accuracy, dir: "up", unit: "%", tip: "Топы стреляют короткими очередями по 2–4 пули и останавливаются перед выстрелом." } : null,
    sk.hs ? { label: "В голову", pair: sk.hs, dir: "up", unit: "%", tip: "У топов прицел заранее стоит на уровне головы — довод до врага минимальный." } : null,
    sk.firstBullet ? { label: "Первая пуля", pair: sk.firstBullet, dir: "up", unit: "%", tip: "Первая пуля у топов — с полной остановки: контрстрейф, выстрел, только потом движение." } : null,
    sk.spray ? { label: "Спрей", pair: sk.spray, dir: "up", unit: "%", tip: "Топы контролируют первые 8–10 пуль и не зажимают дальше — переходят на короткие очереди." } : null,
    sk.shotsPerKill ? { label: "Выстрелов на убийство", pair: sk.shotsPerKill, dir: "down", tip: "Меньше пуль на убийство — значит стрельба с остановки и по голове, а не зажим на ходу." } : null,
    sk.ttd ? { label: "Время до урона", pair: sk.ttd, dir: "down", unit: " мс", tip: "Топы попадают быстрее, потому что прицел уже стоит там, откуда выйдет враг." } : null,
    sk.crosshair ? { label: "Довод прицела", pair: sk.crosshair, dir: "down", unit: "°", tip: "Держи прицел на уровне головы и на углу, из-за которого ждёшь врага, — доводить почти не придётся." } : null,
    sk.counterStrafe ? { label: "Контрстрейф", pair: sk.counterStrafe, dir: "up", unit: "%", tip: "Перед выстрелом из винтовки топы гасят скорость встречной клавишей — пуля летит точно." } : null,
    sk.enemiesPerFlash ? { label: "Врагов на флешку", pair: sk.enemiesPerFlash, dir: "up", tip: "Топы кидают флешку так, чтобы она взорвалась в воздухе перед лицом врага, а не за спиной." } : null,
    sk.teamFlashPct ? { label: "Флешки по своим", pair: sk.teamFlashPct, dir: "down", unit: "%", tip: "Топы предупреждают о флешке и кидают её из-за укрытия, когда свои смотрят в другую сторону." } : null,
    sk.flashKillPct ? { label: "Флешка → убийство", pair: sk.flashKillPct, dir: "up", unit: "%", tip: "Флешка работает, когда сразу за ней кто-то выходит: кинул — и выходи сам или зови напарника." } : null,
    sk.heDmg ? { label: "Урон с одной HE", pair: sk.heDmg, dir: "up", tip: "Топы кидают HE в стандартные места сбора врага в первые секунды раунда и на добивание после контакта." } : null,
    sk.mollyDmg ? { label: "Урон с молотова", pair: sk.mollyDmg, dir: "up", tip: "Молотов топы кидают в позицию, из которой враг обязан выйти, — и встречают его на выходе." } : null,
    sk.utilOnDeath ? { label: "Гранат на руках при смерти", pair: sk.utilOnDeath, dir: "down", unit: " $", tip: "Топы тратят гранаты до контакта: умер с полным набором — значит раунд сыгран без них." } : null,
    sk.tradeAttempt ? { label: "Мог разменять — пытался", pair: sk.tradeAttempt, dir: "up", unit: "%", tip: "Напарника убили рядом — топ сразу выходит на убийцу, пока тот перезаряжается или переводит прицел." } : null,
  ];
  return list.filter((m): m is Metric => !!m && m.pair[0] != null && m.pair[1] != null);
}

/** На сколько (в долях от уровня топов) показатель лучше или хуже: плюс — лучше топов */
function gap(m: Metric) {
  const [a, b] = m.pair as [number, number];
  const d = b === 0 ? (a === 0 ? 0 : 1) : (a - b) / Math.abs(b);
  return Math.max(-3, Math.min(3, m.dir === "up" ? d : -d));
}

function StatCard({ m }: { m: Metric }) {
  const [me, pro] = m.pair as [number, number];
  const good = gap(m) >= 0;
  const top = Math.max(me, pro, 0.0001);
  return (
    <div className="ds-coach-stat rounded-surface border border-line-subtle bg-bg/60 p-3">
      <div className="text-[12.5px] text-fg-2">{m.label}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className={`num text-[24px] font-black ${good ? "text-ok" : "text-danger"}`}>{me}{m.unit ?? ""}</span>
        <span className="text-[13px] text-fg-3">топы {pro}{m.unit ?? ""}</span>
      </div>
      {/* две полоски: ты и топы — разницу видно без чтения цифр */}
      <div className="mt-2 space-y-1">
        <div className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]"><div className={`h-full rounded-full ${good ? "bg-ok" : "bg-danger"}`} style={{ width: `${Math.round((100 * me) / top)}%` }} /></div>
        <div className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]"><div className="h-full rounded-full bg-fg-3" style={{ width: `${Math.round((100 * pro) / top)}%` }} /></div>
      </div>
    </div>
  );
}

function Insight({ m, good }: { m: Metric; good: boolean }) {
  const [me, pro] = m.pair as [number, number];
  return (
    <li className={`ds-coach-tip rounded-surface border bg-bg/60 px-3.5 py-3 ${good ? "border-ok/30" : "border-danger/35"}`}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[15px] font-bold text-fg">{m.label}</span>
        <span className={`num text-[15px] font-black ${good ? "text-ok" : "text-danger"}`}>{me}{m.unit ?? ""}</span>
        <span className="text-[13px] text-fg-3">у топов {pro}{m.unit ?? ""}</span>
      </div>
      {!good && <p className="mt-1 text-[13.5px] leading-snug text-fg-2"><span className="font-semibold text-accent">Как играют про:</span> {m.tip}</p>}
    </li>
  );
}

function FindingBlock({ f, data, open, setOpen }: { f: Finding; data: Report; open: string | null; setOpen: (k: string | null) => void }) {
  return (
    <section className="ds-card rounded-feature border border-line-subtle bg-surface p-4 text-fg sm:p-5">
      <h2 className="text-[18px] font-extrabold">{f.title}</h2>
      <p className="mt-1 text-[13.5px] text-fg-2">{ABOUT[f.topic]}</p>
      {f.topic === "aim" && f.skill && (
        <SkillRow
          items={[
            ["Точность в бою", f.skill.accuracy, "up", "%"],
            ["В голову (без AWP)", f.skill.hs, "up", "%"],
            ["Первая пуля", f.skill.firstBullet, "up", "%"],
            ["Спрей (винтовки, от 3 пуль)", f.skill.spray, "up", "%"],
            ["Выстрелов на убийство", f.skill.shotsPerKill, "down"],
            ...(f.skill.ttd ? ([["Время до урона", f.skill.ttd, "down", " мс"]] as const) : []),
            ...(f.skill.crosshair ? ([["Довод прицела", f.skill.crosshair, "down", "°"]] as const) : []),
            ...(f.skill.counterStrafe ? ([["Контрстрейф", f.skill.counterStrafe, "up", "%"]] as const) : []),
          ]}
        />
      )}
      {f.topic === "flashes" && f.skill && (
        <SkillRow items={[["Врагов на флешку", f.skill.enemiesPerFlash, "up"], ["Секунд слепоты врагам", f.skill.blindSecPerFlash, "up", " с"], ["Флешки по своим", f.skill.teamFlashPct, "down", "%"], ["Флешка → убийство", f.skill.flashKillPct, "up", "%"]]} />
      )}
      {f.topic === "utility" && data.skill && (
        <SkillRow
          items={[
            ["Урон с одной HE", data.skill.heDmg, "up"],
            ["Урон с одного молотова", data.skill.mollyDmg, "up"],
            ...(data.skill.utilOnDeath ? ([["Гранат на руках при смерти", data.skill.utilOnDeath, "down", " $"]] as const) : []),
            ...(data.skill.ctSmokeStop ? ([["Смоки защиты, остановившие выход", data.skill.ctSmokeStop, "up", "%"]] as const) : []),
          ]}
        />
      )}
      {f.topic === "trades" && data.skill?.tradeAttempt && (
        <SkillRow
          items={[
            ["Мог разменять — пытался", data.skill.tradeAttempt, "up", "%"],
            ["Мог разменять — разменял", data.skill.tradeSuccess ?? [null, null], "up", "%"],
            ["Тебя пытались разменять", data.skill.tradedAttempt ?? [null, null], "up", "%"],
            ["Тебя разменяли (когда было кому)", data.skill.tradedSuccess ?? [null, null], "up", "%"],
          ]}
        />
      )}
      {f.moments.length === 0 && <p className="mt-3 text-[14px] text-ok">Здесь всё чисто 👍</p>}
      <div className="mt-3 space-y-2">
        {f.moments.map((m, i) => {
          const key = `${f.topic}-${i}`;
          const x = momentText(f, m);
          const on = open === key;
          return (
            <div key={key} className={`ds-coach-moment rounded-xl border bg-bg/60 ${on ? "border-accent" : TONE[x.tone]}`}>
              <button type="button" onClick={() => setOpen(on ? null : key)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left">
                <span className="text-[12.5px] font-bold text-fg-3">{x.head}</span>
                {m.side && <span className="rounded px-1.5 text-[11.5px] font-black text-[#0b0d09]" style={{ background: SIDE_COLOR[m.side] }}>{m.side}</span>}
                <span className="min-w-0 flex-1 text-[14.5px] font-semibold">{x.body}</span>
                {x.tag && <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold ${x.tone === "good" ? "bg-ok/15 text-ok" : "bg-warn/15 text-warn"}`}>{x.tag}</span>}
                <span className="text-[12.5px] font-semibold text-accent">{on ? "скрыть" : m.pro || f.topic !== "positions" ? "▶ ты / про" : "▶ смотреть"}</span>
              </button>
              {on && <div className="px-3 pb-3"><Compare f={f} m={m} me={data.player.name} /></div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const NADE_TOPICS = ["utility", "flashes"];
/** Короткие названия тем для кнопок: заголовок темы — целое предложение с цифрами */
const SHORT: Record<string, string> = { trades: "Размены", opening_deaths: "Первые смерти", aim: "Стрельба", utility: "Раскидки", flashes: "Флешки", repeeks: "Повторные выходы", clutches: "Клатчи", economy: "Экономика", positions: "Позиции" };
type TabKey = "main" | "mistakes" | "nades" | "roles" | "rounds" | "clips";

export function CoachReport({ analysisId, steamid, nick }: { analysisId: string; steamid: string; nick?: string | null }) {
  const { data, error } = useGzJson<Report>(`/api/analysis/coach/${analysisId}/${steamid}`);
  const [open, setOpen] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("main");
  const [topic, setTopic] = useState<string | null>(null);
  if (error) return <p className="text-danger">Разбор игрока не загрузился: {error}</p>;
  if (!data) return <p className="text-fg-3">Загружаем разбор…</p>;
  const s = data.stats;
  const findings = [...data.findings].sort((a, b) => ORDER.indexOf(a.topic) - ORDER.indexOf(b.topic));
  const bad = (f: Finding) => f.moments.filter((m) => momentText(f, m).tone !== "good").length;
  const role = findings.find((f) => f.topic === "role" && f.zones?.length);
  const mistakes = findings.filter((f) => !NADE_TOPICS.includes(f.topic) && f.topic !== "role");
  const nades = findings.filter((f) => NADE_TOPICS.includes(f.topic));
  const metrics = metricsOf(data);
  const ranked = [...metrics].sort((a, b) => gap(a) - gap(b));
  const weak = ranked.filter((m) => gap(m) < -0.08).slice(0, 4);
  const strong = ranked.filter((m) => gap(m) > 0).reverse().slice(0, 3);
  const level = metrics.length ? metrics.filter((m) => gap(m) >= 0).length : 0;
  const rounds = data.rounds ?? [];
  const clips = data.highlights ?? [];
  const tabs: { key: TabKey; label: string; n?: number }[] = [
    { key: "main", label: "Главное" },
    { key: "mistakes", label: "Ошибки и как играют про", n: mistakes.reduce((a, f) => a + bad(f), 0) },
    { key: "nades", label: "Гранаты", n: nades.reduce((a, f) => a + bad(f), 0) },
    ...(role ? [{ key: "roles" as const, label: "Позиции", n: role.moments.length }] : []),
    ...(rounds.length ? [{ key: "rounds" as const, label: "Раунды", n: rounds.length }] : []),
    ...(clips.length ? [{ key: "clips" as const, label: "Хайлайты", n: clips.length }] : []),
  ];
  const shownTopic = mistakes.find((f) => f.topic === topic) ?? mistakes.find((f) => bad(f) > 0) ?? mistakes[0];
  const go = (k: TabKey, tp?: string) => { setTab(k); if (tp) setTopic(tp); setOpen(null); };

  return (
    <div className="ds-coach space-y-5">
      <div className="ds-card ds-coach-head rounded-feature border border-line-subtle bg-surface p-4 text-fg sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[13px] font-bold uppercase tracking-wide text-accent">Разбор игры · сравнение с про</div>
            <div className="mt-1 truncate text-[28px] font-black leading-tight">{nick || data.player.name}</div>
            <div className="mt-0.5 text-[14px] text-fg-2">
              {data.map.replace(/^de_/, "")} · {s.rounds} раундов{nick && nick !== data.player.name ? ` · в игре ${data.player.name}` : ""}
            </div>
          </div>
          <div className="ds-coach-level rounded-surface border border-accent/40 bg-accent/[0.08] px-4 py-2.5 text-right">
            <div className="num text-[26px] font-black leading-none text-accent">{level}<span className="text-[16px] text-fg-3"> / {metrics.length}</span></div>
            <div className="mt-1 text-[12px] text-fg-2">показателей на уровне топов</div>
          </div>
        </div>
        <p className="mt-3 max-w-[820px] text-[13.5px] leading-relaxed text-fg-2">
          Твою игру сравнили с {data.proMaps} картами топ-команд на {data.map.replace(/^de_/, "")}: позиции, первые дуэли, размены, стрельба, смоки, флешки и молотовы. В каждом спорном моменте справа от твоего повтора — как в такой же ситуации сыграл про.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {metrics.slice(0, 6).map((m) => <StatCard key={m.label} m={m} />)}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-fg-2">
          <span className="text-fg-3">Гранат за раунд (ты / топы):</span>
          {Object.entries(s.nadesPerRound).map(([k, [a, b]]) => (
            <span key={k}><span className="mr-1 inline-block size-2 rounded-full shadow-[0_0_0_1px_var(--color-line-strong)]" style={{ background: NADE_COLOR[k] }} />{NADE_ONE[k] ?? k} <b className={a >= b ? "text-ok" : "text-danger"}>{a}</b> / {b}</span>
          ))}
        </div>
      </div>

      <div className="ds-coach-tabs sticky top-[var(--header-h,64px)] z-10 -mx-1 flex gap-1.5 overflow-x-auto rounded-surface border border-line-subtle bg-surface/95 p-1.5 backdrop-blur">
        {tabs.map((x) => (
          <button key={x.key} type="button" aria-pressed={tab === x.key} onClick={() => go(x.key)} className={`flex shrink-0 items-center gap-2 rounded-control px-3.5 py-2 text-[14px] font-bold transition-colors ${tab === x.key ? "bg-accent text-accent-ink" : "text-fg-2 hover:bg-ink/[0.07] hover:text-fg"}`}>
            {x.label}
            {x.n != null && x.n > 0 && <span className={`num rounded-full px-1.5 text-[12px] ${tab === x.key ? "bg-black/20" : "bg-ink/[0.1] text-fg-2"}`}>{x.n}</span>}
          </button>
        ))}
      </div>

      {tab === "main" && (
        <>
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="ds-card rounded-feature border border-line-subtle bg-surface p-4 sm:p-5">
              <h2 className="text-[18px] font-extrabold text-fg">Что подтянуть в первую очередь</h2>
              <p className="mt-1 text-[13.5px] text-fg-2">Показатели, где разрыв с топами самый большой, и что топы делают иначе.</p>
              {weak.length ? <ul className="mt-3 space-y-2">{weak.map((m) => <Insight key={m.label} m={m} good={false} />)}</ul> : <p className="mt-3 text-[14px] text-ok">Заметных провалов нет — все показатели рядом с уровнем топов.</p>}
            </section>
            <section className="ds-card rounded-feature border border-line-subtle bg-surface p-4 sm:p-5">
              <h2 className="text-[18px] font-extrabold text-fg">Что уже получается</h2>
              <p className="mt-1 text-[13.5px] text-fg-2">Здесь ты сыграл не хуже топов — это стоит сохранить.</p>
              {strong.length ? <ul className="mt-3 space-y-2">{strong.map((m) => <Insight key={m.label} m={m} good />)}</ul> : <p className="mt-3 text-[14px] text-fg-2">В этой игре показателей на уровне топов не набралось.</p>}
              <div className="mt-5 text-[12px] font-bold uppercase tracking-wide text-fg-3">Разобрать по моментам</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {[...mistakes, ...nades].filter((f) => bad(f) > 0).slice(0, 5).map((f) => (
                  <button key={f.topic} type="button" onClick={() => go(NADE_TOPICS.includes(f.topic) ? "nades" : "mistakes", f.topic)} className="rounded-full border border-line bg-bg/60 px-3 py-1.5 text-[13px] font-semibold text-fg hover:border-accent hover:text-accent">
                    {SHORT[f.topic] ?? f.title} · {bad(f)}
                  </button>
                ))}
              </div>
            </section>
          </div>
          <CoachText analysisId={analysisId} steamid={steamid} />
        </>
      )}

      {tab === "mistakes" && (
        <>
          <div className="ds-coach-topics flex flex-wrap gap-1.5">
            {mistakes.map((f) => (
              <button key={f.topic} type="button" aria-pressed={shownTopic?.topic === f.topic} onClick={() => { setTopic(f.topic); setOpen(null); }} className={`rounded-full border px-3 py-1.5 text-[13.5px] font-semibold ${shownTopic?.topic === f.topic ? "border-accent bg-accent/[0.12] text-accent" : "border-line bg-surface text-fg-2 hover:text-fg"}`}>
                {SHORT[f.topic] ?? f.title}{bad(f) > 0 ? ` · ${bad(f)}` : ""}
              </button>
            ))}
          </div>
          {shownTopic ? <FindingBlock f={shownTopic} data={data} open={open} setOpen={setOpen} /> : <p className="text-[14px] text-fg-2">Для этой игры разбор ошибок не собран.</p>}
        </>
      )}

      {tab === "nades" && (
        <>
          <p className="text-[13.5px] text-fg-2">Каждый твой смок, флешку и молотов сравнили с раскидками топов на этой карте: откуда брошено и куда упало. Открой момент — справа покажем, как эту гранату кидает про.</p>
          {nades.length ? nades.map((f) => <FindingBlock key={f.topic} f={f} data={data} open={open} setOpen={setOpen} />) : <p className="text-[14px] text-fg-2">В этой игре гранаты для сравнения не найдены.</p>}
        </>
      )}

      {tab === "roles" && role && <Roles f={role} data={data} open={open} setOpen={setOpen} />}

      {tab === "rounds" && rounds.length > 0 && <RoundsList list={rounds} me={data.player.name} analysisId={analysisId} />}

      {tab === "clips" && clips.length > 0 && <Highlights list={clips} me={data.player.name} />}
    </div>
  );
}
