import { NextResponse } from "next/server";
import { getCurrentPlayer } from "@/lib/auth";
import { guardState } from "@/lib/guard";

/** Комната лобби с античитом: работает ли F16 Guard у вошедшего игрока (плашка «Запустите F16 Guard») */
export const dynamic = "force-dynamic";

export async function GET() {
  const p = await getCurrentPlayer();
  if (!p) return NextResponse.json({ ok: false, reason: "anon" });
  const s = guardState([p.steam_id])[p.steam_id];
  return NextResponse.json({ ok: s.ok, reason: s.reason }, { headers: { "Cache-Control": "no-store" } });
}
