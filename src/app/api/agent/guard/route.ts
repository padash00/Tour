import { NextResponse, type NextRequest } from "next/server";
import { guardAlert, guardEvent, guardState, guardWarming, refreshAllow } from "@/lib/guard";
import { db } from "@/lib/supabase";
import { checkBearer } from "@/lib/server/state";

/** Сервер матча (MatchZy через агента): у этих Steam живой чистый F16 Guard и с каких адресов. ?steam=a,b,c */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const ids = (request.nextUrl.searchParams.get("steam") ?? "").split(",").filter((s) => /^7656\d{13}$/.test(s)).slice(0, 64);
  // сайт только что перезапущен (выкладка) — Guard игроков ещё не отметились: «не знаю» (сервер никого не трогает)
  if (guardWarming()) return NextResponse.json({ error: "warming" }, { status: 503 });
  await refreshAllow();
  // strict=1 — строгий античит матча (лобби или турнир): ещё и защита Windows
  // game — игрок уже на сервере: CS2 должна быть запущена на ПК с этим Guard
  return NextResponse.json(guardState(ids, { strict: request.nextUrl.searchParams.get("strict") === "1", game: true }));
}

/** Сервер матча отключил игрока без Guard — запись в журнал античита игрока (пульт → «Античит») */
export async function POST(request: NextRequest) {
  if (!checkBearer(request, "AGENT_TOKEN")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { steam?: unknown; reason?: unknown; server?: unknown; match?: unknown; kind?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "body" }, { status: 400 });
  }
  const steam = String(body.steam ?? "");
  if (!/^7656\d{13}$/.test(steam)) return NextResponse.json({ error: "steam" }, { status: 400 });
  const { data: p } = await db().from("players").select("id").eq("steam_id", steam).maybeSingle();
  const { data: d } = p ? await db().from("guard_devices").select("id").eq("player_id", p.id).order("last_seen_at", { ascending: false }).limit(1).maybeSingle() : { data: null };
  // сайт не отвечал, сервер пустил игрока без проверки Guard (агент дослал после) — в журнал, без Telegram
  if (body.kind === "unchecked") {
    await guardEvent({ device: d?.id ?? null, player: p?.id ?? null, steam, kind: "unchecked", detail: { reason: String(body.reason ?? "").slice(0, 200) } });
    return NextResponse.json({ ok: true });
  }
  void guardAlert(p?.id ?? null, steam, "kick", `Сервер ${String(body.server ?? "")} отключил из матча: ${String(body.reason ?? "").slice(0, 200)}`);
  await guardEvent({ device: d?.id ?? null, player: p?.id ?? null, steam, kind: "kick", detail: { reason: String(body.reason ?? "").slice(0, 200), server: String(body.server ?? "").slice(0, 20), match: String(body.match ?? "").slice(0, 20) } });
  return NextResponse.json({ ok: true });
}
