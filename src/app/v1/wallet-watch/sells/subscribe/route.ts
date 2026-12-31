import { jsonResult } from "@/lib/engine/http";
import {
  encodeHeartbeatCursor,
  resumeCursorFromHeaders,
} from "@/lib/wallet-watch/sell-cursor";
import {
  formatSseEvent,
  openSellAlertStream,
  SELL_ALERT_HEARTBEAT_MS,
} from "@/lib/wallet-watch/sells";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function walletsFromQuery(url: URL): string[] {
  const raw = url.searchParams.get("wallets") ?? "";
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const opened = await openSellAlertStream({
    address: url.searchParams.get("address") ?? undefined,
    mint: url.searchParams.get("mint") ?? undefined,
    wallets: walletsFromQuery(url),
    cursor: resumeCursorFromHeaders(
      request.headers.get("last-event-id"),
      url.searchParams.get("cursor"),
    ),
  });
  if (!opened.ok) {
    return jsonResult(opened);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let lastSellCursor = opened.value.ready.cursor;
      let closed = false;
      const send = (chunk: string) => {
        if (closed) {
          return;
        }
        controller.enqueue(encoder.encode(chunk));
      };
      const close = () => {
        if (closed) {
          return;
        }
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // Stream already closed.
        }
      };

      send("retry: 3000\n\n");
      send(formatSseEvent("ready", opened.value.ready.cursor, opened.value.ready));
      for (const sell of opened.value.replay) {
        lastSellCursor = sell.cursor;
        send(formatSseEvent("sell", sell.cursor, sell));
      }

      const unsubscribe = opened.value.subscribe((sell) => {
        lastSellCursor = sell.cursor;
        send(formatSseEvent("sell", sell.cursor, sell));
      });

      const heartbeat = setInterval(() => {
        const now = Math.floor(Date.now() / 1000);
        send(
          formatSseEvent("heartbeat", encodeHeartbeatCursor(now), {
            t: now,
            cursor: lastSellCursor,
          }),
        );
      }, SELL_ALERT_HEARTBEAT_MS);

      request.signal.addEventListener("abort", close);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}
