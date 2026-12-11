"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DEMO, DEMO_SELF, useHud } from "./hud-data";
import { HudRadar, ProHud, SelfCard } from "./hud-view";

const DEMO_META = { me: { nick: "barys", avatar: null }, rating: { fp: 1540, games: 24, calibrated: true, tier: "A" }, day: { w: 3, l: 1 }, avatars: {} };

/** Страница для OBS: view=pro — трансляция матча (1920×1080), view=radar — радар, иначе карточка игрока */
export function HudPage() {
  const sp = useSearchParams();
  const demo = sp.get("demo") === "1";
  const live = useHud(demo ? null : sp.get("key"));
  const view = sp.get("view");
  const g = demo ? (view ? DEMO : DEMO_SELF) : live.g;
  const m = demo ? DEMO_META : live.m;
  const [zoom, setZoom] = useState(1);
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
        <div style={{ position: "fixed", left: 0, top: 0, width: 1920, height: 1080, transform: `scale(${zoom})`, transformOrigin: "0 0" }}>{g?.allplayers && <ProHud g={g} m={m} at={live.at} demo={demo} />}</div>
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
