"use client";

import { useEffect, useRef } from "react";
import { refreshViewer } from "@/components/viewer";

/** Ник или аватар сменили в настройках — шапка и меню берут их из общего состояния, обновляем его сразу */
export function ViewerSync({ stamp }: { stamp: string }) {
  const seen = useRef(stamp);
  useEffect(() => {
    if (seen.current === stamp) return;
    seen.current = stamp;
    void refreshViewer();
  }, [stamp]);
  return null;
}
