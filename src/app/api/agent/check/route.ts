import { noteCheckedMap } from "@/lib/guard-admin";
import { NextResponse, type NextRequest } from "next/server";
import { CHECK_FILE, saveCheck } from "@/lib/checks";
import { checkBearer } from "@/lib/server/state";

/*
 * Программа проверки демок на серверном ПК (server/analyzer/check-watch.mjs) присылает результат проверки карты:
 * PUT ?file=<имя демки>&matchzy=<номер матча>&map=<номер карты>&at=<время записи> — тело gzip-JSON, до 4 МБ.
 */
export const dynamic = "force-dynamic";

const MAX_BYTES = 4_000_000;

export async function PUT(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const q = request.nextUrl.searchParams;
  const file = q.get("file") ?? "";
  const matchzy = Number(q.get("matchzy"));
  const map = Number(q.get("map"));
  const at = q.get("at") ?? "";
  if (!CHECK_FILE.test(file) || !Number.isInteger(matchzy) || !Number.isInteger(map) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(at)) return NextResponse.json({ error: "params" }, { status: 400 });
  const body = new Uint8Array(await request.arrayBuffer());
  if (!body.length || body.length > MAX_BYTES) return NextResponse.json({ error: "size" }, { status: 413 });
  if (body[0] !== 0x1f || body[1] !== 0x8b) return NextResponse.json({ error: "not gzip" }, { status: 400 });
  const problem = await saveCheck({ file, matchzy, map_number: map, at }, body);
  // проверенная карта — признаки игроков против нормы в журнал античита (и очередь разбора), не дожидаясь, пока кто-то откроет пульт
  if (!problem) await noteCheckedMap(file).catch(() => {});
  return problem ? NextResponse.json({ error: problem }, { status: 500 }) : NextResponse.json({ ok: true });
}
