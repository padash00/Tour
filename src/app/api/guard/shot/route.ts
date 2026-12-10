import { NextResponse, type NextRequest } from "next/server";
import { acceptShot } from "@/lib/guard";

/** F16 Guard присылает снимок окна игры по одноразовому токену из отметки (подпись ключом устройства) */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const device = request.headers.get("x-device") ?? "";
  const token = request.headers.get("x-token") ?? "";
  const sig = request.headers.get("x-sig") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(device) || !/^[\w-]{10,40}$/.test(token) || !sig) return NextResponse.json({ error: "bad" }, { status: 400 });
  // без заявленного размера не принимаем: тело читается целиком в память
  const len = Number(request.headers.get("content-length") ?? NaN);
  if (!Number.isFinite(len) || len > 8_000_000) return NextResponse.json({ error: "size" }, { status: 413 });
  const png = new Uint8Array(await request.arrayBuffer());
  const error = await acceptShot({ device, token, sig, none: request.headers.get("x-none") === "1", png });
  return NextResponse.json(error ? { error } : { ok: true }, { status: error ? 400 : 200 });
}
