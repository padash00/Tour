"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Страница лиги обновляется сама: сайт сообщает об изменении в комнате лобби (тот же канал, что у комнаты) */
export function LeagueLive({ code }: { code: string }) {
  const router = useRouter();
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const events = new EventSource(`/api/lobbies/${code}/events`);
    events.onmessage = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 400);
    };
    return () => {
      clearTimeout(timer);
      events.close();
    };
  }, [code, router]);
  return null;
}
