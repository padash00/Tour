import { gunzipSync } from "node:zlib";
import { NextResponse, type NextRequest } from "next/server";
import { pushLive } from "@/lib/live-radar";
import { checkBearer } from "@/lib/server/state";

/** 2D-стрим: агент присылает пачку сообщений сервера (gzip JSON [{ k, i, m }, …]) */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = new Uint8Array(await request.arrayBuffer());
  if (!body.length || body.length > 2_000_000) return NextResponse.json({ error: "size" }, { status: 413 });
  try {
    const raw = body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body, { maxOutputLength: 20_000_000 }).toString("utf8") : new TextDecoder().decode(body);
    const list = JSON.parse(raw) as { k?: string; i?: string; m?: { t: string } }[];
    if (!Array.isArray(list)) return NextResponse.json({ error: "body" }, { status: 400 });
    // по матчам: в одной пачке могут быть разные серверы
    const by = new Map<string, { inst: string; msgs: { t: string }[] }>();
    for (const x of list) {
      if (!x?.k || !x.m || typeof x.m.t !== "string") continue;
      const g = by.get(x.k) ?? by.set(x.k, { inst: String(x.i ?? ""), msgs: [] }).get(x.k)!;
      g.msgs.push(x.m);
    }
    for (const [key, g] of by) pushLive(key, g.inst, g.msgs);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "body" }, { status: 400 });
  }
}
