import type { NextRequest } from "next/server";
import { checkKey, watchHud } from "@/lib/stream-hud";

/** Данные худа для OBS: одно открытое соединение (server-sent events). Живёт до 30 минут, браузер переподключается сам */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const id = checkKey("r", (await ctx.params).key);
  if (!id) return new Response("bad key", { status: 404 });
  const encoder = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      let off = () => {};
      const send = (text: string) => {
        if (!open) return;
        // OBS не успевает читать — пропускаем кадр, а не копим очередь в памяти
        if ((controller.desiredSize ?? 1) < -60) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      send("retry: 1500\n\n");
      off = watchHud(id, (event, data) => send(`event: ${event}\ndata: ${data}\n\n`));
      const ping = setInterval(() => send(": ping\n\n"), 15_000);
      const end = setTimeout(() => close(), 30 * 60_000);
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
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}
