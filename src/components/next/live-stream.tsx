"use client";

import { useEffect, useRef, useState } from "react";
import { LiveView, type Analysis } from "@/components/analysis/replay";

type Live = { version: number; live: boolean; data: Analysis };

/** 2D-стрим: раз в 4 секунды спрашиваем, не доигран ли новый раунд (без изменений — 304) */
export function LiveStream({ streamKey }: { streamKey: string }) {
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<string | null>(null);
  const etag = useRef<string | null>(null);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await fetch(`/api/live/${streamKey}`, { cache: "no-store", headers: etag.current ? { "If-None-Match": etag.current } : undefined });
        if (r.status === 304) return;
        if (!r.ok) return setError(r.status === 404 ? "Трансляции нет: матч не идёт или ещё не начался." : `Ошибка ${r.status}`);
        etag.current = r.headers.get("ETag");
        const body = (await r.json()) as Live;
        if (!stop) { setLive(body); setError(null); }
      } catch {
        // сеть моргнула — следующий запрос
      }
    };
    void load();
    const id = setInterval(load, 4000);
    return () => { stop = true; clearInterval(id); };
  }, [streamKey]);
  if (error && !live) return <p className="text-fg-3">{error}</p>;
  if (!live) return <p className="text-fg-3">Подключаемся к трансляции…</p>;
  const d = live.data;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-[20px] font-extrabold">
        {d.teams.A} <span className="text-accent">{d.score.A}:{d.score.B}</span> {d.teams.B}
        <span className="text-[14px] font-semibold text-fg-3">
          {d.map.replace(/^de_/, "")} · {live.live ? "идёт · показываем с задержкой на раунд" : "матч закончился"}
        </span>
      </div>
      <LiveView data={d} />
    </div>
  );
}
