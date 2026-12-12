"use client";

import { useSearchParams } from "next/navigation";
import { type CSSProperties, useEffect, useState } from "react";
import { DEMO, DEMO_SELF, useHud } from "./hud-data";
import { HudRadar, ProHud, SelfCard } from "./hud-view";
import { DEMO_FORM, FormCard, GoalBar, MatchBar, MiniBar, PromoStrip, accentOf } from "./hud-widgets";
import { DEMO_SERIES, Scenes, SeriesBar, demoScene, useSeries } from "./hud-scenes";

const DEMO_META = { me: { nick: "barys", avatar: null }, rating: { fp: 1540, games: 24, calibrated: true, tier: "A" }, day: { w: 3, l: 1 }, avatars: {}, guard: true, form: DEMO_FORM, promo: { ref: "barys", news: "Турнир в субботу 19:00 — регистрация открыта", sponsor: { name: "Партнёр", text: "Здесь может быть ваш спонсор" } } };

/** Страница для OBS: view=pro — трансляция матча (1920×1080), view=radar — радар; плашки своей игры: view=mini, form, match, иначе карточка */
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
  // demo=1&phase=warmup|gameover — пример начала и конца матча
  const phase = sp.get("phase");
  const g = demo ? (view === "pro" || view === "radar" ? DEMO : phase ? { ...DEMO_SELF, map: { ...DEMO_SELF.map, phase, ...(phase === "gameover" && { team_t: { score: 13 }, team_ct: { score: 9 } }) } } : DEMO_SELF) : live.g;
  // demo=1&calib=1 — пример до конца калибровки
  const m = demo ? (sp.get("calib") === "1" ? { ...DEMO_META, rating: { fp: 0, games: 3, calibrated: false, tier: null, need: 10 } } : DEMO_META) : live.m;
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
        // плашки своей игры: c — цвет, goal — цель «N побед»; строка «Играй со мной» — всегда, не отключается
        <div className="hx-stack" style={{ position: "fixed", left: 12, top: 12, ...(accentOf(sp.get("c")) && ({ "--hx-acc": accentOf(sp.get("c")) } as CSSProperties)) }}>
          {view === "mini" ? <MiniBar m={m} /> : view === "form" ? <FormCard m={m} /> : view === "match" ? <MatchBar g={g} m={m} /> : <SelfCard g={g} m={m} />}
          {view !== "match" && <GoalBar m={m} goal={Number(sp.get("goal")) || 0} />}
          <PromoStrip m={m} demo={demo} />
        </div>
      )}
    </>
  );
}
