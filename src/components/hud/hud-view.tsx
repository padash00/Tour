"use client";

/* eslint-disable @next/next/no-img-element -- OBS грузит страницу напрямую, без оптимизатора */
import { useEffect, useRef, useState } from "react";
import { cn } from "@/components/ds";
import RADARS from "@/lib/radar-maps.json";
import type { Gsi, GsiPlayer, GsiWeapon, HudMeta } from "@/lib/stream-hud-types";

type Radar = { pos_x: number; pos_y: number; scale: number; size: number; lower?: { image: string; below_z: number | null } };
const radars = RADARS as unknown as Record<string, Radar>;
type Team = "T" | "CT";

const full = (u: string) => u.replace(/_medium\.jpg$/, "_full.jpg");
const mapId = (name?: string) => name?.split("/").pop()?.split("@")[0] ?? "";
const vec = (s?: string) => (s ?? "").split(/[\s,]+/).map(Number);
const sideOf = (t?: string) => (t === "T" ? "hx-t" : "hx-ct");

function Icon({ n, dir = "w/", className }: { n: string; dir?: string; className?: string }) {
  const url = `url(/hud/${dir}${n}.svg)`;
  return <i className={cn("hx-ic", className)} style={{ maskImage: url, WebkitMaskImage: url }} />;
}

const bare = (w: GsiWeapon) => (w.type === "Knife" || /knife|bayonet/.test(w.name) ? "knife" : w.name.replace("weapon_", ""));
const NADES = ["weapon_smokegrenade", "weapon_flashbang", "weapon_hegrenade", "weapon_molotov", "weapon_incgrenade", "weapon_decoy"];
function kit(p?: GsiPlayer) {
  const all = Object.values(p?.weapons ?? {});
  const gun = all.find((w) => /Rifle|Machine|Shotgun/.test(w.type ?? "")) ?? all.find((w) => w.type === "Pistol");
  const nades = all
    .filter((w) => w.type === "Grenade")
    .sort((a, b) => NADES.indexOf(a.name) - NADES.indexOf(b.name))
    .flatMap((w) => (w.name === "weapon_flashbang" && (w.ammo_reserve ?? 1) >= 2 ? [w, w] : [w]));
  return { gun, active: all.find((w) => w.state === "active" || w.state === "reloading"), nades, bomb: all.some((w) => w.type === "C4") };
}

// ───────────────────────── карточка игрока

const KILLS = ["", "", "2 убийства", "3 убийства", "4 убийства", "Эйс"];

/** Карточка стримера: ник, F16 Points, У/С/А, счёт за сегодня; за серию убийств — плашка сверху */
export function SelfCard({ g, m }: { g: Gsi | null; m: HudMeta | null }) {
  const own = g?.player && g.player.steamid === g.provider?.steamid ? g.player : null;
  const [kept, setKept] = useState<GsiPlayer | null>(null);
  // умер и смотрит за напарником — CS2 присылает данные напарника: держим свои последние; в меню — чистый лист
  if (own?.match_stats && own !== kept) setKept(own);
  else if (g && !g.map && kept) setKept(null);
  if (!m) return null;
  const s = own?.match_stats ?? (g?.map ? kept?.match_stats : undefined);
  const kills = own?.state?.round_kills ?? 0;
  const cells: [string, string | number][] = [
    ["У", s?.kills ?? 0],
    ["С", s?.deaths ?? 0],
    ["А", s?.assists ?? 0],
    ["У/С", s ? (s.kills / Math.max(1, s.deaths)).toFixed(2) : "0.00"],
  ];
  return (
    <div className="hx hx-self">
      <div className="hx-pop">
        {kills >= 2 && (
          <span key={kills} className={cn(kills >= 5 && "hx-ace")}>
            {KILLS[Math.min(kills, 5)]}
          </span>
        )}
      </div>
      <div className="hx-self-top">
        {m.me.avatar ? <img src={full(m.me.avatar)} alt="" /> : <em>{m.me.nick.slice(0, 1).toUpperCase()}</em>}
        <div>
          <strong>{m.me.nick}</strong>
          <p>
            {m.rating.calibrated ? (
              <>
                <b>{m.rating.fp}</b> F16 Points <i>{m.rating.tier}</i>
              </>
            ) : (
              "F16 Arena"
            )}
          </p>
        </div>
      </div>
      <dl>
        {cells.map(([k, v]) => (
          <div key={k}>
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
    </div>
  );
}

// ───────────────────────── радар

/** Взгляд игрока на радаре: поворот по кратчайшей дуге, чтобы стрелка не крутилась через весь круг на переходе 180° */
const turns = new Map<string, number>();
function heading(sid: string, f: number[]) {
  const a = (Math.atan2(-(f[1] ?? 0), f[0] ?? 1) * 180) / Math.PI;
  const p = turns.get(sid);
  const v = p == null ? a : p + ((((a - p) % 360) + 540) % 360) - 180;
  turns.set(sid, v);
  return v;
}

export function HudRadar({ g, big = false }: { g: Gsi; big?: boolean }) {
  // размер радара в точках: игроков двигаем transform-ом — это делает видеокарта, без пересчёта страницы (OBS не тормозит)
  const box = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(0);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setPx(e.contentRect.width));
    if (box.current) o.observe(box.current);
    return () => o.disconnect();
  }, []);
  const id = mapId(g.map?.name);
  const meta = radars[id];
  if (!meta) return null;
  const focus = g.player?.steamid ? g.allplayers?.[g.player.steamid] : undefined;
  const z = meta.lower?.below_z;
  const isLow = (h: number) => z != null && h < z;
  const low = isLow(vec(focus?.position)[2] ?? 1e9);
  const at = ([x, y]: number[]) => ({ left: `${((x - meta.pos_x) / meta.scale / meta.size) * 100}%`, top: `${((meta.pos_y - y) / meta.scale / meta.size) * 100}%` });
  const move = ([x, y]: number[]) => {
    const fx = (x - meta.pos_x) / meta.scale / meta.size, fy = (meta.pos_y - y) / meta.scale / meta.size;
    return px ? { transform: `translate3d(${fx * px}px, ${fy * px}px, 0) translate(-50%, -50%)` } : { left: `${fx * 100}%`, top: `${fy * 100}%` };
  };
  const size = (u: number) => `${(u / meta.scale / meta.size) * 100}%`;
  const bomb = g.bomb;
  return (
    <div className={cn("hx hx-radar", big && "hx-big")}>
      <div ref={box}>
        <img src={`/analysis/radars/${low && meta.lower ? meta.lower.image : `${id}.png`}`} alt="" />
        {Object.entries(g.grenades ?? {}).flatMap(([k, n]) => {
          if (n.type === "inferno") return Object.entries(n.flames ?? {}).map(([f, p]) => <i key={k + f} className="hx-fire" style={{ ...at(vec(p)), width: size(120), height: size(120) }} />);
          if (!n.position) return [];
          const smoke = n.type === "smoke" && Number(n.effecttime ?? 0) > 0;
          return [<i key={k} className={smoke ? "hx-smoke" : "hx-nade"} style={{ ...at(vec(n.position)), ...(smoke ? { width: size(288), height: size(288) } : {}) }} />];
        })}
        {bomb?.position && bomb.state !== "carried" && <i className={cn("hx-c4", (bomb.state === "planted" || bomb.state === "defusing") && "hx-hot")} style={at(vec(bomb.position))} />}
        {Object.entries(g.allplayers ?? {}).map(([sid, p]) => {
          const pos = vec(p.position);
          if (pos.length < 3) return null;
          const dead = (p.state?.health ?? 0) <= 0;
          const f = vec(p.forward);
          return (
            <span
              key={sid}
              className={cn("hx-dot", sideOf(p.team), dead && "hx-dead", sid === g.player?.steamid && "hx-focus", isLow(pos[2]) !== low && "hx-off", (p.state?.flashed ?? 0) > 80 && "hx-flash")}
              style={move(pos)}
            >
              {!dead && <i style={{ transform: `rotate(${heading(sid, f)}deg)` }} />}
              <b>{dead ? "×" : ((p.observer_slot ?? 0) + 1) % 10}</b>
              {kit(p).bomb && !dead && <u />}
            </span>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────── про-худ: трансляция матча

/** Отсчёт от последнего значения CS2: между посылками тикает сам */
function Clock({ value, at }: { value: number; at: number }) {
  const [now, setNow] = useState(at);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, value - Math.max(0, now - at) / 1000);
  const s = Math.ceil(left);
  return <>{left < 10 ? left.toFixed(1) : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}</>;
}

function Row({ p, focus, avatar, right, buy }: { p: GsiPlayer; focus: boolean; avatar?: string; right: boolean; buy: boolean }) {
  const hp = Math.max(0, p.state?.health ?? 0);
  const armor = p.state?.armor ?? 0;
  const k = kit(p);
  const s = p.match_stats;
  return (
    <li className={cn("hx-row", sideOf(p.team), right && "hx-right", hp <= 0 && "hx-dead", focus && "hx-focus", hp > 0 && hp <= 25 && "hx-lowhp")}>
      <div className="hx-ava">
        {avatar ? <img src={full(avatar)} alt="" /> : <em>{(p.name ?? "?").slice(0, 1).toUpperCase()}</em>}
        <b>{((p.observer_slot ?? 0) + 1) % 10}</b>
      </div>
      <div className="hx-body">
        <div className="hx-hp">
          <i className="hx-hp-lost" style={{ width: `${hp}%` }} />
          <i className="hx-hp-now" style={{ width: `${hp}%` }} />
          <b>{hp}</b>
          <strong>{p.name}</strong>
          {hp > 0 && k.gun && <Icon n={bare(k.gun)} className="hx-gun" />}
        </div>
        <div className="hx-sub">
          {hp > 0 && (
            <span className={cn("hx-arm", !armor && "hx-none")}>
              <Icon dir="" n={p.state?.helmet ? "armor-helmet" : "armor"} />
              {armor}
            </span>
          )}
          {(hp > 0 || buy) && <span className="hx-money">${p.state?.money ?? 0}</span>}
          {hp > 0 && (
            <span className="hx-nades">
              {p.state?.defusekit && <Icon dir="" n="defuse" className="hx-kit" />}
              {k.bomb && <Icon n="c4" className="hx-bomb" />}
              {k.nades.map((w, i) => (
                <Icon key={i} n={bare(w)} />
              ))}
            </span>
          )}
          <span className="hx-kd">
            <b>{s?.kills ?? 0}</b> / {s?.deaths ?? 0}
          </span>
        </div>
      </div>
    </li>
  );
}

export function ProHud({ g, m, at, demo = false }: { g: Gsi; m: HudMeta | null; at: number; demo?: boolean }) {
  const all = Object.entries(g.allplayers ?? {}).filter(([, p]) => (p.team === "T" || p.team === "CT") && p.name);
  // слева та команда, у которой первые места наблюдателя (клавиши 1–5)
  const slot = (t: Team) => Math.min(99, ...all.filter(([, p]) => p.team === t).map(([, p]) => p.observer_slot ?? 99));
  const left: Team = slot("T") < slot("CT") ? "T" : "CT";
  const right: Team = left === "T" ? "CT" : "T";
  const team = (t: Team) => (t === "T" ? g.map?.team_t : g.map?.team_ct);
  const name = (t: Team) => team(t)?.name || (t === "T" ? "Террористы" : "Спецназ");
  const list = (t: Team) =>
    all
      .filter(([, p]) => p.team === t)
      .sort((a, b) => (a[1].observer_slot ?? 0) - (b[1].observer_slot ?? 0))
      .slice(0, 5);

  const ph = g.phase_countdowns?.phase;
  const ends = Number(g.phase_countdowns?.phase_ends_in);
  const buy = ph === "freezetime" || ph === "warmup" || ph === "paused" || !!ph?.startsWith("timeout");
  const defusing = g.bomb?.state === "defusing" || ph === "defuse";
  const planted = g.bomb?.state === "planted" || defusing;
  const over = g.round?.phase === "over";
  const label =
    ph === "warmup" ? "Разминка" : ph === "paused" ? "Пауза" : ph?.startsWith("timeout") ? "Тайм-аут" : defusing ? "Разминирование" : planted ? "Бомба" : `Раунд ${(g.map?.round ?? 0) + (over ? 0 : 1)}`;
  const win = over ? g.round?.win_team : null;
  const wins = Object.entries(g.map?.round_wins ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]));

  const focusId = g.player?.steamid;
  const seen = focusId ? g.allplayers?.[focusId] : undefined;
  const fp = focusId && g.player ? { ...g.player, ...seen } : null;
  const fk = kit(fp ?? undefined);

  const side = (t: Team, r: boolean) => (
    <div className={cn("hx-team", sideOf(t), r && "hx-right")}>
      <div className="hx-name">
        <strong>{name(t)}</strong>
        <span>
          {Array.from({ length: Math.min(3, team(t)?.matches_won_this_series ?? 0) }, (_, i) => (
            <i key={i} />
          ))}
        </span>
      </div>
      <b>{team(t)?.score ?? 0}</b>
    </div>
  );
  const sum = (t: Team, f: "equip_value" | "money") => list(t).reduce((a, [, p]) => a + (p.state?.[f] ?? 0), 0);
  const bar = (t: Team, r: boolean) => (
    <div className={cn("hx-side", sideOf(t), r && "hx-right")}>
      {buy && (
        <p>
          Снаряжение <b>${sum(t, "equip_value")}</b> Деньги <b>${sum(t, "money")}</b>
        </p>
      )}
      <ol>
        {list(t).map(([sid, p]) => (
          <Row key={sid} p={p} focus={sid === focusId} avatar={m?.avatars[sid]} right={r} buy={buy} />
        ))}
      </ol>
    </div>
  );

  return (
    <div className="hx hx-pro">
      <div className="hx-top">
        {side(left, false)}
        <div className={cn("hx-mid", planted && "hx-hot")}>
          <b>{demo ? "1:14" : Number.isFinite(ends) ? <Clock value={ends} at={at} /> : "–"}</b>
          <span>{label}</span>
        </div>
        {side(right, true)}
        <ol className="hx-rounds">
          {Array.from({ length: Math.max(24, wins.length) }, (_, i) => (
            <li key={i} className={cn(i === 12 && "hx-half", wins[i] && (wins[i][1].startsWith("t_") ? "hx-t" : wins[i][1].startsWith("ct_") && "hx-ct"))} />
          ))}
        </ol>
        {win && (
          <div key={win} className={cn("hx-win", sideOf(win))}>
            Раунд за <strong>{name(win)}</strong>
          </div>
        )}
      </div>

      <HudRadar g={g} />
      {bar(left, false)}
      {bar(right, true)}

      {fp?.state && fp.state.health > 0 && fp.activity !== "menu" && (
        <div key={focusId} className={cn("hx-obs", sideOf(fp.team))}>
          <div className="hx-obs-ava">{focusId && m?.avatars[focusId] ? <img src={full(m.avatars[focusId])} alt="" /> : <em>{(fp.name ?? "?").slice(0, 1).toUpperCase()}</em>}</div>
          <div className="hx-obs-main">
            <strong>{fp.name}</strong>
            <div>
              <span>
                <Icon dir="" n="armor" className="hx-cross" />
                <b>{fp.state.health}</b>
                <u>
                  <i style={{ width: `${fp.state.health}%` }} />
                </u>
              </span>
              <span className="hx-armour">
                <Icon dir="" n={fp.state.helmet ? "armor-helmet" : "armor"} />
                <b>{fp.state.armor}</b>
                <u>
                  <i style={{ width: `${fp.state.armor}%` }} />
                </u>
              </span>
            </div>
          </div>
          <dl>
            {([["У", fp.match_stats?.kills], ["С", fp.match_stats?.deaths], ["А", fp.match_stats?.assists]] as const).map(([k, v]) => (
              <div key={k}>
                <dd>{v ?? 0}</dd>
                <dt>{k}</dt>
              </div>
            ))}
          </dl>
          <div className="hx-obs-gun">
            {fk.active && <Icon n={bare(fk.active)} />}
            <p>
              {fk.active?.ammo_clip != null && fk.active.type !== "Grenade" && (
                <>
                  <b>{fk.active.ammo_clip}</b> / {fk.active.ammo_reserve ?? 0}
                </>
              )}
            </p>
            <span>
              {fk.nades.map((w, i) => (
                <Icon key={i} n={bare(w)} />
              ))}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
