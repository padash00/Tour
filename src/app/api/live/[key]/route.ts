import { NextResponse, type NextRequest } from "next/server";
import { getCurrentPlayer, isAdmin } from "@/lib/auth";
import { liveAnalysis } from "@/lib/live-radar";

/**
 * 2D-стрим матча: доигранные раунды (задержка на раунд). Пока на проверке — только администратору.
 * ETag — номер версии: раунд не добавился — 304 без тела.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  if (!isAdmin(await getCurrentPlayer())) return NextResponse.json({ error: "not found" }, { status: 404 });
  const live = liveAnalysis(key);
  if (!live) return NextResponse.json({ error: "not found" }, { status: 404 });
  const etag = `"${live.version}-${live.live ? 1 : 0}"`;
  const headers = { "Cache-Control": "private, no-store", ETag: etag };
  if (request.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers });
  return NextResponse.json({ version: live.version, live: live.live, data: live.data }, { headers });
}
