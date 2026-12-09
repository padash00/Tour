import type { NextRequest } from "next/server";
import { getCurrentPlayer } from "@/lib/auth";
import { touchLobbyPresence, watchLobby } from "@/lib/lobby-live";

/**
 * Комната лобби: одно открытое соединение (server-sent events) вместо опроса раз в 1,5 с.
 * Шлём «changed», когда в комнате что-то поменялось, — страница сама забирает своё состояние с /api/lobbies/[code].
 * Раз в 20 с — пустая строка (держит соединение) и отметка «в лобби» для участника.
 * Соединение живёт до 10 минут: браузер переподключается сам, так зависшие соединения не копятся.
 */
export const dynamic = "force-dynamic";
const PING_MS = 20_000;
const LIFETIME_MS = 10 * 60_000;

export async function GET(request: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(code)) return new Response("bad code", { status: 400 });
  const player = await getCurrentPlayer();
  const encoder = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (text: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      const touch = () => {
        if (player) void touchLobbyPresence(code, player.id).catch(() => {});
      };
      send("retry: 2000\n\n");
      touch();
      const off = watchLobby(code, () => send("data: changed\n\n"));
      const ping = setInterval(() => {
        send(": ping\n\n");
        touch();
      }, PING_MS);
      const end = setTimeout(() => close(), LIFETIME_MS);
      close = () => {
        if (!open) return;
        open = false;
        off();
        clearInterval(ping);
        clearTimeout(end);
        try {
          controller.close();
        } catch {
          // уже закрыто
        }
      };
      request.signal.addEventListener("abort", () => close());
    },
    cancel() {
      close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
}
