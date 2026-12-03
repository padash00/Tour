import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { onAllstarWebhook } from "@/lib/allstar";
import { getSetting } from "@/lib/settings";
import { logSiteError } from "@/lib/site-errors";

export const maxDuration = 30;

/**
 * Allstar сообщает сюда о каждом клипе: принят, готов, ждёт нажатия игрока, ошибка. В заголовке Authorization —
 * строка, которую мы сами задали в кабинете Allstar (она же в «Настройках» сайта, ALLSTAR_WEBHOOK_AUTH).
 * Не 2xx сервис повторяет каждые 15 минут, до 8 раз.
 */
export async function POST(request: NextRequest) {
  const expected = (await getSetting("ALLSTAR_WEBHOOK_AUTH")) ?? "";
  const got = request.headers.get("authorization") ?? "";
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 100_000) return NextResponse.json({ error: "too large" }, { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  try {
    const known = await onAllstarWebhook(body);
    // непонятное событие (например, монтаж) принимаем, чтобы сервис не слал его повторно
    return NextResponse.json({ ok: true, known });
  } catch (e) {
    console.error("allstar webhook failed", e);
    await logSiteError({ source: "server", message: "Allstar: уведомление о клипе не обработано", path: "/api/allstar/webhook", kind: "background_job" }).catch(() => {});
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
