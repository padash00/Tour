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
  // адрес ставит прокси (Caddy перезаписывает X-Forwarded-For); X-Real-IP прокси не ставит — его мог бы подделать клиент
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null;
  const r = await beat(body, ip);
  return NextResponse.json(r, { status: r.error === "device" ? 404 : 200 });
}
