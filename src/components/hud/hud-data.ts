"use client";

import { useEffect, useRef, useState } from "react";
import type { Gsi, GsiPlayer, HudMeta } from "@/lib/stream-hud-types";

/** Данные худа: соединение с сайтом, браузер переподключается сам. Нет данных 20 с — игра закрыта, худ прячется */
export function useHud(key: string | null): { g: Gsi | null; m: HudMeta | null; at: number } {
  const [g, setG] = useState<{ g: Gsi; at: number } | null>(null);
  const [m, setM] = useState<HudMeta | null>(null);
  const last = useRef(0);
  useEffect(() => {
    if (!key) return;
    const es = new EventSource(`/api/hud/${encodeURIComponent(key)}`);
    es.addEventListener("g", (e) => {
      last.current = Date.now();
      setG({ g: JSON.parse((e as MessageEvent).data), at: last.current });
    });
    es.addEventListener("m", (e) => setM(JSON.parse((e as MessageEvent).data)));
    const id = setInterval(() => {
      if (last.current && Date.now() - last.current > 20_000) setG(null);
    }, 2000);
    return () => {
      es.close();
      clearInterval(id);
    };
  }, [key]);
  return { g: g?.g ?? null, m, at: g?.at ?? 0 };
}

type Extra = Partial<{ armor: number; money: number; bomb: boolean; kit: boolean; nades: string[] }>;
const P = (name: string, slot: number, team: "T" | "CT", hp: number, k: number, d: number, a: number, w: string, pos: string, fwd: string, o: Extra = {}): GsiPlayer => ({
  name,
  observer_slot: slot,
  team,
  state: { health: hp, armor: o.armor ?? 100, helmet: true, defusekit: o.kit, money: o.money ?? 2350, equip_value: 4700 },
  match_stats: { kills: k, deaths: d, assists: a, mvps: 2, score: 30 },
  weapons: Object.fromEntries([
    ["weapon_0", { name: `weapon_${w}`, type: w === "awp" ? "SniperRifle" : "Rifle", state: "active", ammo_clip: w === "awp" ? 4 : 24, ammo_reserve: 90 }],
    ...(o.nades ?? ["smokegrenade", "flashbang"]).map((n, i) => [`weapon_${i + 2}`, { name: `weapon_${n}`, type: "Grenade", state: "holstered", ammo_reserve: 1 }]),
    ...(o.bomb ? [["weapon_9", { name: "weapon_c4", type: "C4", state: "holstered" }]] : []),
  ]),
  position: pos,
  forward: fwd,
});

/** Пример для предпросмотра */
export const DEMO: Gsi = {
  map: {
    name: "de_mirage",
    mode: "competitive",
    phase: "live",
    round: 17,
    team_ct: { name: "Astana Wolves", score: 9, matches_won_this_series: 1 },
    team_t: { name: "Qazaq Reapers", score: 8 },
    round_wins: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [String(i + 1), [0, 1, 4, 5, 6, 9, 11, 14, 16].includes(i) ? "ct_win_elimination" : "t_win_bomb"])),
  },
  round: { phase: "live" },
  phase_countdowns: { phase: "live", phase_ends_in: "74.0" },
  player: { steamid: "7", name: "barys", team: "T", observer_slot: 6, activity: "playing" },
  allplayers: {
    "1": P("nomad", 0, "CT", 100, 17, 11, 4, "m4a1_silencer", "-600, -2100, -100", "0, 1, 0", { kit: true }),
    "2": P("tulpar", 1, "CT", 82, 14, 12, 6, "awp", "-1100, -700, -160", "1, -0.5, 0", { armor: 70 }),
    "3": P("qyran", 2, "CT", 22, 12, 13, 3, "m4a1", "-400, -1500, -100", "1, 0.4, 0", { armor: 12, kit: true }),
    "4": P("samruk", 3, "CT", 0, 11, 14, 5, "famas", "-900, -1300, -100", "0, 1, 0"),
    "5": P("alatau", 4, "CT", 100, 9, 13, 8, "m4a1", "-2000, 500, -100", "1, 0, 0"),
    "6": P("sunqar", 5, "T", 100, 16, 12, 3, "ak47", "500, -1500, -100", "-1, 0.1, 0", { nades: ["smokegrenade", "flashbang", "flashbang", "molotov"] }),
    "7": P("barys", 6, "T", 64, 21, 10, 4, "ak47", "250, -1850, -100", "-1, -0.2, 0", { armor: 88, money: 1200, nades: ["hegrenade", "flashbang"] }),
    "8": P("qasqyr", 7, "T", 91, 13, 13, 7, "galilar", "400, -700, -100", "-1, 0.3, 0", { bomb: true }),
    "9": P("jalyn", 8, "T", 0, 8, 15, 5, "ak47", "100, -300, -100", "0, 1, 0"),
    "10": P("dala", 9, "T", 47, 10, 13, 6, "awp", "-500, 300, -100", "-0.6, -1, 0", { armor: 0 }),
  },
  grenades: {
    a: { type: "smoke", position: "-700, -1200, -100", effecttime: "3" },
    b: { type: "inferno", flames: { x: "-250, -2100, -100", y: "-150, -2000, -100", z: "-320, -1980, -100" } },
  },
  bomb: { state: "carried", position: "400, -700, -100" },
};
const ME = DEMO.allplayers!["7"];
export const DEMO_SELF: Gsi = { provider: { steamid: "7" }, map: DEMO.map, round: DEMO.round, player: { ...ME, steamid: "7", activity: "playing", state: { ...ME.state!, round_kills: 3 } } };
