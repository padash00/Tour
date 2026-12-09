import { NextResponse, type NextRequest } from "next/server";
import { takePendingCommands } from "@/lib/server/agent-sync";
import { waitWake, wakeCount } from "@/lib/server/agent-wake";
import { checkBearer } from "@/lib/server/state";

/**
 * Агент держит этот запрос открытым до 25 с. Сайт поставил команду в очередь — отвечаем сразу и отдаём её.
 * after — счётчик из прошлого ответа; другой (сайт перезапустился, или команда пришла между запросами) — смотрим очередь сразу.
 * Пока команд нет, к базе не обращаемся вовсе.
 */
export const dynamic = "force-dynamic";
const HOLD_MS = 25_000;

export async function GET(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const after = Number(request.nextUrl.searchParams.get("after"));
  if (!Number.isInteger(after) || after < 0) return NextResponse.json({ n: wakeCount(), commands: [] });
  await waitWake(after, HOLD_MS, request.signal);
  const n = wakeCount();
  if (n === after || request.signal.aborted) return NextResponse.json({ n, commands: [] });
  // только новые (replay=false): уже отправленные, но не подтверждённые повторит обычный обмен
  const commands = await takePendingCommands(request.nextUrl.origin, false);
  return NextResponse.json({ n, commands });
}
