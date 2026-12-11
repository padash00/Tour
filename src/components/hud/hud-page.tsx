"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DEMO, DEMO_SELF, useHud } from "./hud-data";
import { HudRadar, ProHud, SelfCard } from "./hud-view";
import { DEMO_SERIES, Scenes, SeriesBar, useSeries } from "./hud-scenes";

const DEMO_META = { me: { nick: "barys", avatar: null }, rating: { fp: 1540, games: 24, calibrated: true, tier: "A" }, day: { w: 3, l: 1 }, avatars: {} };

/** Предпросмотр сцен: ?demo=1&view=pro&scene=gameover|warmup|paused|timeout|veto */
function demoScene(k: string) {
  if (k === "veto") return null;
  const phase = k === "gameover" || k === "warmup" ? k : "live";
  const pc = k === "paused" ? { phase: "paused" } : k === "timeout" ? { phase: "timeout_ct", phase_ends_in: "28.0" } : DEMO.phase_countdowns;
  return { ...DEMO, map: { ...DEMO.map, phase }, phase_countdowns: pc };
}

/** Страница для OBS: view=pro — трансляция матча (1920×1080), view=radar — радар, иначе карточка игрока */
export function HudPage() {
  const sp = useSearchParams();
  const demo = sp.get("demo") === "1";
  const live = useHud(demo ? null : sp.get("key"));
  const view = sp.get("view");
  // матч на сервере по данным сайта: вето, серия, турнир (?server=CS2-01); &scenes=0 — без сцен перерыва
  const server = sp.get("server");
  const live2 = useSeries(view === "pro" && !demo && server && /^CS2-\d{2}$/i.test(server) ? server : null);
  const series = demo ? DEMO_SERIES : live2;
  const scenes = sp.get("scenes") !== "0";
  const g = demo ? (view ? DEMO : DEMO_SELF) : live.g;
  const m = demo ? DEMO_META : live.m;
  const [zoom, setZoom] = useState(1);
  const [t0] = useState(() => Date.now());
  // источник в OBS не 1920×1080 — худ растягивается под него
  useEffect(() => {
    const fit = () => setZoom(Math.min(innerWidth / 1920, innerHeight / 1080));
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, []);
  return (
    <>
      <style>{`html,body{background:${sp.get("bg") === "1" ? "linear-gradient(150deg,#7b8794,#39424d 60%,#20262d)" : "transparent"}!important;overflow:hidden!important}#main-content{animation:none!important}`}</style>
      {view === "pro" ? (
        <div style={{ position: "fixed", left: 0, top: 0, width: 1920, height: 1080, transform: `scale(${zoom})`, transformOrigin: "0 0" }}>
          {g?.allplayers && <ProHud g={g} m={m} at={live.at} demo={demo} />}
          {series && g?.allplayers && <SeriesBar s={series} />}
          {scenes && <Scenes g={demo && sp.get("scene") ? demoScene(sp.get("scene")!) : g} m={m} s={demo && sp.get("scene") === "veto" ? { ...series!, status: "veto" } : series} at={demo ? t0 : live.at} />}
        </div>
      ) : view === "radar" ? (
        g?.allplayers && <HudRadar g={g} big />
      ) : (
        <div style={{ position: "fixed", left: 12, top: 12 }}>
          <SelfCard g={g} m={m} />
        </div>
      )}
    </>
  );
}
