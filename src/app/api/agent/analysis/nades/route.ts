import { NextResponse, type NextRequest } from "next/server";
import { saveNades } from "@/lib/moments";
import { checkBearer } from "@/lib/server/state";

/** Раскидки профи по карте для «Тренировки»: сборщик (server/analyzer/nades.mjs --upload) присылает gzip-пакет */
export const dynamic = "force-dynamic";

export async function PUT(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const map = request.nextUrl.searchParams.get("map") ?? "";
  if (!/^[a-z0-9_]{1,40}$/.test(map)) return NextResponse.json({ error: "map" }, { status: 400 });
  const body = new Uint8Array(await request.arrayBuffer());
  if (!body.length || body.length > 4_000_000 || body[0] !== 0x1f || body[1] !== 0x8b) return NextResponse.json({ error: "body" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, nades: await saveNades(map, body) });
  } catch (e) {
    console.error("nades save failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
