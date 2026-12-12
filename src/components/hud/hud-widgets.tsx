"use client";

/* eslint-disable @next/next/no-img-element -- OBS грузит страницу напрямую, без оптимизатора */
import { useEffect, useState } from "react";
import { cn } from "@/components/ds";
import type { Gsi, GsiPlayer, HudMeta } from "@/lib/stream-hud-types";

/*
 * Плашки стримера, который играет сам (кроме карточки — она в hud-view): мини-полоска, форма, живой счёт матча.
 * Только его собственные данные: CS2 игрока шлёт о других лишь счёт команд — подсмотреть врага плашка не даёт.
 */

/** Пример для предпросмотра */
export const DEMO_FORM: NonNullable<HudMeta["form"]> = { maps: 10, kd: 1.34, adr: 92, hs: 57, last: ["W", "W", "W", "L", "W"] };

const full = (u: string) => u.replace(/_medium\.jpg$/, "_full.jpg");
const MAPS: Record<string, string> = {
  de_mirage: "Mirage", de_inferno: "Inferno", de_nuke: "Nuke", de_ancient: "Ancient", de_anubis: "Anubis", de_dust2: "Dust II",
  de_train: "Train", de_overpass: "Overpass", de_vertigo: "Vertigo", cs_office: "Office", cs_italy: "Italy",
};
const mapName = (n?: string) => {
  const id = n?.split("/").pop()?.split("@")[0] ?? "";
  return MAPS[id] ?? id.replace(/^(de|cs|ar)_/, "").replace(/^\w/, (c) => c.toUpperCase());
};

/** Свои данные из CS2; умер и смотрит за напарником — держим последние свои */
export function useOwn(g: Gsi | null): GsiPlayer | null {
  const own = g?.player && g.player.steamid === g.provider?.steamid ? g.player : null;
  const [kept, setKept] = useState<GsiPlayer | null>(null);
  if (own?.match_stats && own !== kept) setKept(own);
  else if (g && !g.map && kept) setKept(null);
  return own ?? (g?.map ? kept : null);
}

function Avatar({ m, className }: { m: HudMeta; className?: string }) {
  return m.me.avatar ? <img className={className} src={full(m.me.avatar)} alt="" /> : <em className={className}>{m.me.nick.slice(0, 1).toUpperCase()}</em>;
}

/** Щит F16 Guard — только когда античит реально работает у стримера */
export function GuardMark({ on, label = true }: { on?: boolean; label?: boolean }) {
  if (!on) return null;
  return (
    <span className="hx-guard" title="Игра под защитой F16 Guard">
      <svg viewBox="0 0 24 24" aria-hidden>
        <path d="M12 2 3.5 5.2v6.3c0 5.1 3.6 9.3 8.5 10.5 4.9-1.2 8.5-5.4 8.5-10.5V5.2L12 2Z" />
        <path d="m8 12.2 2.8 2.8L16.4 9" fill="none" />
      </svg>
      {label && <span>F16 Guard</span>}
    </span>
  );
}

/** Победы подряд по последним играм (новые первыми) */
const streak = (last: ("W" | "L")[] = []) => {
  let n = 0;
  while (last[n] === "W") n++;
  return n;
};

/** Строка под ником: FP после калибровки, до неё — сколько игр осталось */
export function RatingLine({ m }: { m: HudMeta }) {
  const r = m.rating;
  if (r.calibrated)
    return (
      <>
        <b>{r.fp}</b> F16 Points {r.tier && <i>{r.tier}</i>}
      </>
    );
  const need = r.need ?? 10;
  if (!r.games) return <>F16 Arena</>;
  return (
    <span className="hx-calib">
      Калибровка {Math.min(r.games, need)}/{need}
      <span aria-hidden>
        {Array.from({ length: need }, (_, i) => (
          <i key={i} className={cn(i < r.games && "hx-on")} />
        ))}
      </span>
    </span>
  );
}

// ───────────────────────── мини-полоска

/** Мини: аватар, ник, сегодня, серия побед, Guard. 420×64 */
export function MiniBar({ m }: { m: HudMeta | null }) {
  if (!m) return null;
  const s = streak(m.form?.last);
  return (
    <div className="hx hx-mini">
      <Avatar m={m} className="hx-mini-ava" />
      <div className="hx-mini-name">
        <strong>{m.me.nick}</strong>
        <GuardMark on={m.guard} />
      </div>
      <div className="hx-mini-day hx-day">
        <dd>
          <u>{m.day.w}</u>:<s>{m.day.l}</s>
        </dd>
        <dt>{s >= 2 ? `${s} подряд` : "сегодня"}</dt>
      </div>
    </div>
  );
}

// ───────────────────────── форма

/** Форма за последние карты: У/С, урон за раунд, % в голову, последние игры. 460×230 */
export function FormCard({ m }: { m: HudMeta | null }) {
  if (!m) return null;
  const f = m.form;
  const s = streak(f?.last);
  const cells: [string, string | number, boolean?][] = [
    ["У/С", f ? f.kd.toFixed(2) : "—", !!f && f.kd >= 1.2],
    ["Урон/раунд", f ? f.adr : "—", !!f && f.adr >= 90],
    ["В голову", f ? `${f.hs}%` : "—", !!f && f.hs >= 55],
  ];
  return (
    <div className="hx hx-form">
      <div className="hx-form-top">
        <Avatar m={m} />
        <div>
          <strong>{m.me.nick}</strong>
          <p>
            <RatingLine m={m} />
          </p>
        </div>
        <GuardMark on={m.guard} label={false} />
      </div>
      <div className="hx-form-body">
        <h3>
          Форма <span>{f ? `последние ${f.maps} карт` : "ещё нет игр на F16 Arena"}</span>
        </h3>
        <dl>
          {cells.map(([k, v, hot]) => (
            <div key={k} className={cn(hot && "hx-hot")}>
              <dd>{v}</dd>
              <dt>{k}</dt>
            </div>
          ))}
          <div className="hx-day">
            <dd>
              <u>{m.day.w}</u>:<s>{m.day.l}</s>
            </dd>
            <dt>Сегодня</dt>
          </div>
        </dl>
        <div className="hx-form-last">
          {(f?.last.length ? f.last : []).map((r, i) => (
            <span key={i} className={r === "W" ? "hx-w" : "hx-l"}>
              {r === "W" ? "W" : "L"}
            </span>
          ))}
          {!f?.last.length && <em>Последние игры появятся после первого матча</em>}
          {s >= 2 && <b className="hx-streak">{s} победы подряд</b>}
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── живой матч

const LIVE = new Set(["live", "warmup", "intermission", "gameover"]);
const KILLS = ["", "", "2 убийства", "3 убийства", "4 убийства", "Эйс"];

/** Счёт матча и своя игра в нём; вне матча прячется. 640×120 */
export function MatchBar({ g, m }: { g: Gsi | null; m: HudMeta | null }) {
  const own = useOwn(g);
  if (!g?.map || !LIVE.has(g.map.phase ?? "") || !own?.team) return null;
  const mine = own.team;
  const ct = Number(g.map.team_ct?.score ?? 0), t = Number(g.map.team_t?.score ?? 0);
  const us = mine === "CT" ? ct : t, them = mine === "CT" ? t : ct;
  const st = own.match_stats;
  const kills = own.state?.round_kills ?? 0;
  const end = g.map.phase === "gameover";
  const phase = g.map.phase === "warmup" ? "Разминка" : g.map.phase === "intermission" ? "Смена сторон" : g.map.phase === "gameover" ? (us > them ? "Победа" : us < them ? "Поражение" : "Ничья") : `Раунд ${(g.map.round ?? 0) + 1}`;
  return (
    <div className={cn("hx hx-match", mine === "T" ? "hx-t" : "hx-ct")}>
      <div className="hx-pop hx-match-pop">
        {end ? (
          <span className={cn("hx-match-end", us > them && "hx-ace")}>{us > them ? "Победа" : us < them ? "Поражение" : "Ничья"} · {us}:{them}</span>
        ) : (
          kills >= 2 && <span key={kills} className={cn(kills >= 5 && "hx-ace")}>{KILLS[Math.min(kills, 5)]}</span>
        )}
      </div>
      <div className="hx-match-row">
        <div className="hx-match-map">
          <strong>{mapName(g.map.name)}</strong>
          <span>{end ? "Матч окончен" : phase}</span>
        </div>
        {g.map.phase === "warmup" ? (
          <div className="hx-match-score hx-match-soon">
            <strong>Скоро начнём</strong>
            <span>{mine === "CT" ? "за спецназ" : "за террористов"}</span>
          </div>
        ) : (
          <div className={cn("hx-match-score", end && (us > them ? "hx-match-win" : us < them ? "hx-match-loss" : ""))}>
            <b className="hx-us">{us}</b>
            <i>:</i>
            <b>{them}</b>
            <span>{end ? phase : mine === "CT" ? "за спецназ" : "за террористов"}</span>
          </div>
        )}
        <dl className="hx-match-me">
          {m && (
            <div className="hx-match-who">
              <Avatar m={m} />
              <GuardMark on={m.guard} label={false} />
            </div>
          )}
          <div>
            <dd>{st?.kills ?? 0}</dd>
            <dt>У</dt>
          </div>
          <div>
            <dd>{st?.deaths ?? 0}</dd>
            <dt>С</dt>
          </div>
          <div>
            <dd>{st?.assists ?? 0}</dd>
            <dt>А</dt>
          </div>
          <div>
            <dd>{st?.mvps ?? 0}</dd>
            <dt>MVP</dt>
          </div>
        </dl>
      </div>
      <Rounds wins={g.map.round_wins} />
    </div>
  );
}

/** История раундов: кто взял раунд (цвет стороны), черта на смене сторон (12) и в овертаймах (по 3) */
function Rounds({ wins }: { wins?: Record<string, string> }) {
  const list = Object.entries(wins ?? {})
    .map(([r, w]) => [Number(r), w] as const)
    .filter(([r]) => r > 0)
    .sort((a, b) => a[0] - b[0]);
  if (!list.length) return null;
  return (
    <div className="hx-match-rounds" aria-hidden>
      {list.map(([r, w]) => (
        <i key={r} className={cn(w.startsWith("ct") ? "hx-r-ct" : "hx-r-t", (r === 12 || (r > 24 && (r - 24) % 3 === 0)) && "hx-r-half")} />
      ))}
    </div>
  );
}

// ───────────────────────── цвет, цель, реклама

/** Цвета акцента: ?c=… в ссылке OBS */
export const ACCENTS = { orange: "#ff7a1f", blue: "#3f9dff", green: "#2fd37f", purple: "#a66bff", pink: "#ff4f9a", white: "#e8ebf0" } as const;
export const accentOf = (c: string | null) => (c && c in ACCENTS ? ACCENTS[c as keyof typeof ACCENTS] : null);

/** Цель стрима: N побед за сегодня (?goal=N) */
export function GoalBar({ m, goal }: { m: HudMeta | null; goal: number }) {
  if (!m || !(goal > 0)) return null;
  const n = Math.min(m.day.w, goal);
  const done = m.day.w >= goal;
  return (
    <div className={cn("hx hx-goal", done && "hx-done")}>
      <span>{done ? "Цель выполнена" : "Цель стрима"}</span>
      <b>
        {n}/{goal}
      </b>
      <em>{goal === 1 ? "победа" : goal < 5 ? "победы" : "побед"}</em>
      <i aria-hidden>
        <i style={{ width: `${(n / goal) * 100}%` }} />
      </i>
    </div>
  );
}

const PROMO_EVERY = 10 * 60; // секунд: каждая строка выходит раз в 10 минут
const PROMO_FOR = 15;
const SITE = "tournament.f16-arena.kz";

type PromoItem = { tag: string; text: string; kind: "play" | "news" | "sponsor" };
/** Что крутится в строке: «Играй со мной» всегда, объявление и спонсор — если заданы в пульте */
function promoItems(m: HudMeta | null): PromoItem[] {
  const p = m?.promo;
  const ref = p?.ref ?? m?.me.nick;
  const out: PromoItem[] = [{ tag: "F16 Arena", text: `Играй со мной: ${SITE}${ref ? `/?ref=${encodeURIComponent(ref)}` : ""}`, kind: "play" }];
  if (p?.news) out.push({ tag: "Анонс", text: p.news, kind: "news" });
  if (p?.sponsor) out.push({ tag: p.sponsor.name, text: p.sponsor.text || "Партнёр F16 Arena", kind: "sponsor" });
  return out;
}

/** Строка внизу плашки: по очереди «Играй со мной», анонс, спонсор; 15 секунд в окно. Отключить нельзя. demo — крутится каждые 4 с */
export function PromoStrip({ m, demo = false }: { m: HudMeta | null; demo?: boolean }) {
  const items = promoItems(m);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  if (!now) return null;
  let item: PromoItem;
  if (demo) item = items[Math.floor(now / 4) % items.length];
  else {
    // окно раз в PROMO_EVERY / число строк: каждая строка — раз в 10 минут
    const slot = Math.max(60, Math.floor(PROMO_EVERY / items.length));
    if (now % slot >= PROMO_FOR) return null;
    item = items[Math.floor(now / slot) % items.length];
  }
  return (
    <div key={item.kind} className={cn("hx hx-promo", `hx-promo-${item.kind}`)}>
      <b>{item.tag}</b>
      <span>{item.text}</span>
    </div>
  );
}
