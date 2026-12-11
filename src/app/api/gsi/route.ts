import { NextResponse, type NextRequest } from "next/server";
import { checkKey, pushGsi } from "@/lib/stream-hud";

/** CS2 стримера присылает состояние игры (Game State Integration). Ключ — в теле, в auth.token */
export const dynamic = "force-dynamic";
const MAX = 200_000;

export async function POST(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX) return new NextResponse(null, { status: 413 });
  const text = await request.text();
  if (text.length > MAX) return new NextResponse(null, { status: 413 });
  let g;
  try {
    g = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const id = checkKey("w", g?.auth?.token);
  if (!id) return new NextResponse(null, { status: 401 });
  pushGsi(id, g);
  return new NextResponse(null, { status: 200 });
}
