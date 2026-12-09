import { NextResponse, type NextRequest } from "next/server";
import { forkFile, momentFile, saveMoments, trainFile, warmupFile } from "@/lib/moments";
import { checkBearer } from "@/lib/server/state";

/** Моменты карты: PUT — разборщик присылает все (gzip-список), GET — агент забирает один перед запуском */
export const dynamic = "force-dynamic";
const ID = /^[0-9a-f-]{36}$/i;

export async function PUT(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!ID.test(id)) return NextResponse.json({ error: "id" }, { status: 400 });
  const body = new Uint8Array(await request.arrayBuffer());
  if (!body.length || body.length > 8_000_000) return NextResponse.json({ error: "size" }, { status: 413 });
  if (body[0] !== 0x1f || body[1] !== 0x8b) return NextResponse.json({ error: "not gzip" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, players: await saveMoments(id, body) });
  } catch (e) {
    console.error("moments save failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const q = request.nextUrl.searchParams;
  const id = q.get("id") ?? "", round = Number(q.get("round")), steam = q.get("steam") ?? "";
  const train = q.get("train");
  if (train !== null) {
    if (!/^[a-z0-9_]{1,40}$/.test(train)) return NextResponse.json({ error: "bad request" }, { status: 400 });
    const pack = await trainFile(train);
    return pack ? NextResponse.json(pack) : NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const map = q.get("warmup");
  if (map !== null) {
    if (!/^[a-z0-9_]{1,40}$/.test(map) || !/^\d{17}$/.test(steam)) return NextResponse.json({ error: "bad request" }, { status: 400 });
    const set = await warmupFile(steam, map);
    return set ? NextResponse.json(set) : NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (!ID.test(id) || !Number.isInteger(round) || !/^\d{17}$/.test(steam)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const moment = q.get("fork") === "1" ? await forkFile(id, round) : await momentFile(id, round, steam);
  return moment ? NextResponse.json(moment) : NextResponse.json({ error: "not found" }, { status: 404 });
}
