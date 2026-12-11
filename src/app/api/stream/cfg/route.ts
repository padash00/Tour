import { NextResponse } from "next/server";
import { getCurrentPlayer } from "@/lib/auth";
import { SITE_URL } from "@/lib/site";
import { writeKey } from "@/lib/stream-hud";

/** Файл настройки CS2 для худов: кладётся в game\csgo\cfg, у каждого игрока свой ключ */
export const dynamic = "force-dynamic";

export async function GET() {
  const p = await getCurrentPlayer();
  if (!p) return NextResponse.redirect(`${SITE_URL}/login?next=/stream`);
  const on = ["provider", "map", "map_round_wins", "round", "player_id", "player_state", "player_weapons", "player_match_stats", "allplayers_id", "allplayers_state", "allplayers_match_stats", "allplayers_weapons", "allplayers_position", "allgrenades", "bomb", "phase_countdowns", "player_position"];
  const text = `"F16 Arena"
{
  "uri" "${SITE_URL}/api/gsi"
  "timeout" "3.0"
  "buffer" "0.0"
  "throttle" "0.05"
  "heartbeat" "0.5"
  "auth"
  {
    "token" "${writeKey(p.id)}"
  }
  "data"
  {
${on.map((x) => `    "${x}" "1"`).join("\n")}
  }
}
`;
  return new NextResponse(text.replace(/\n/g, "\r\n"), {
    headers: { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="gamestate_integration_f16.cfg"', "Cache-Control": "private, no-store" },
  });
}
