import { NextResponse, type NextRequest } from "next/server";
import { beat } from "@/lib/guard";

/** Отметка F16 Guard: подписанный ответ на одноразовый вызов. Ответ — следующий вызов и состояние */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "body" }, { status: 400 });
  }
  const ip = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const r = await beat(body, ip);
  return NextResponse.json(r, { status: r.error === "device" ? 404 : 200 });
}
