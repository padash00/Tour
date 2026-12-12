import { NextResponse, type NextRequest } from "next/server";
import { saveCs2Reference } from "@/lib/guard";
import { checkBearer } from "@/lib/server/state";

/** Агент сервера (server/agent/cs2ref.mjs): эталон файлов клиентской сборки CS2 — суммы, подпись Valve сверена агентом */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { build?: unknown; files?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "body" }, { status: 400 });
  }
  const ok = await saveCs2Reference(String(body.build ?? ""), body.files);
  return NextResponse.json(ok ? { ok: true } : { error: "bad" }, { status: ok ? 200 : 400 });
}
