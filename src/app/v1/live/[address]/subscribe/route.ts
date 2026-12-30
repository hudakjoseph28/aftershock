import { loadLiveToken } from "@/lib/live-token";
import {
  DEFAULT_POLL_INTERVAL_MS,
  MIN_POLL_INTERVAL_MS,
} from "@/lib/live-token/constants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ address: string }> },
) {
  const { address } = await context.params;
  const decoded = decodeURIComponent(address);
  const intervalParam = new URL(request.url).searchParams.get("intervalMs");
  const intervalMs = Math.max(
    MIN_POLL_INTERVAL_MS,
    intervalParam ? Number(intervalParam) : DEFAULT_POLL_INTERVAL_MS,
  );

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = async () => {
        const result = await loadLiveToken({ address: decoded });
        if (!result.ok) {
          controller.enqueue(
            encoder.encode(`event: error\ndata: ${JSON.stringify(result)}\n\n`),
          );
          return false;
        }
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(result.value.snapshot)}\n\n`),
        );
        return true;
      };

      const ok = await send();
      if (!ok) {
        controller.close();
        return;
      }

      const timer = setInterval(() => {
        void send().then((alive) => {
          if (!alive) {
            clearInterval(timer);
            controller.close();
          }
        });
      }, intervalMs);

      request.signal.addEventListener("abort", () => {
        clearInterval(timer);
        controller.close();
      });
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}
