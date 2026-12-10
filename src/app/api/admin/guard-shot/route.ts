import { NextResponse, type NextRequest } from "next/server";
import { getCurrentPlayer } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { ANALYSIS_BUCKET } from "@/lib/analysis";
import { db } from "@/lib/supabase";

/**
 * Снимок окна игры для пульта «Античит». Хранилище закрытое и требует ключ сайта, поэтому снимок отдаёт сам сайт —
 * только администраторам. ?p=guard-shots/<устройство>/<время>.png
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const me = await getCurrentPlayer();
  if (!me || !isAdmin(me)) return new NextResponse("forbidden", { status: 403 });
  const p = request.nextUrl.searchParams.get("p") ?? "";
  if (!/^guard-shots\/[0-9a-f-]{36}\/\d{10,16}\.(png|jpg)$/.test(p)) return new NextResponse("bad", { status: 400 });
  const { data, error } = await db().storage.from(ANALYSIS_BUCKET).download(p);
  if (error || !data) return new NextResponse("not found", { status: 404 });
  return new NextResponse(data, { headers: { "Content-Type": p.endsWith(".jpg") ? "image/jpeg" : "image/png", "Cache-Control": "private, max-age=86400" } });
}
