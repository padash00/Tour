import { NextResponse } from "next/server";
import { getCurrentPlayer } from "@/lib/auth";
import { quickState } from "@/lib/quick";

/** «Быстрая игра»: состояние для страницы поиска — опрашивается каждые пару секунд */
export const dynamic = "force-dynamic";

export async function GET() {
  const p = await getCurrentPlayer();
  if (!p) return NextResponse.json({ anon: true }, { headers: { "Cache-Control": "no-store" } });
  const state = await quickState(p);
  return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
}
