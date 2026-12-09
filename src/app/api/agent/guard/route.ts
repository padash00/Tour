import { NextResponse, type NextRequest } from "next/server";
import { guardState } from "@/lib/guard";
import { checkBearer } from "@/lib/server/state";

/** Сервер матча (MatchZy через агента): у этих Steam живой чистый F16 Guard и с каких адресов. ?steam=a,b,c */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const ids = (request.nextUrl.searchParams.get("steam") ?? "").split(",").filter((s) => /^7656\d{13}$/.test(s)).slice(0, 64);
  return NextResponse.json(guardState(ids));
}
