import type { Metadata } from "next";
import { Suspense } from "react";
import { HudPage } from "@/components/hud/hud-page";
import "./hud.css";

export const metadata: Metadata = { title: "Худ для стрима", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <HudPage />
    </Suspense>
  );
}
