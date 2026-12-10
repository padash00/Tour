import { NextResponse, type NextRequest } from "next/server";
import { registerDevice } from "@/lib/guard";

/** F16 Guard при первом запуске: открытый ключ устройства, отпечаток железа, версия → id устройства */
export const dynamic = "force-dynamic";

const recent = new Map<string, number[]>();
// адрес ставит прокси (Caddy перезаписывает X-Forwarded-For); X-Real-IP он не ставит — его подделал бы клиент
const clientIp = (r: NextRequest) => r.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";

export async function POST(request: NextRequest) {
  // не больше 10 регистраций в час с одного адреса
  const ip = clientIp(request);
  const now = Date.now();
  const list = (recent.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  // старые адреса не копим
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((t) => now - t < 3_600_000)) recent.delete(k);
  if (list.length >= 10) return NextResponse.json({ error: "rate" }, { status: 429 });
  recent.set(ip, [...list, now]);
  let body: { publicKey?: unknown; fingerprint?: unknown; version?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "body" }, { status: 400 });
  }
  const r = await registerDevice(String(body.publicKey ?? ""), String(body.fingerprint ?? ""), String(body.version ?? ""));
  return NextResponse.json(r, { status: "error" in r ? 400 : 200 });
}
