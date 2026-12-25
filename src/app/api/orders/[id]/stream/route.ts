/**
 * G3 live tracking: Server-Sent Events. Polls + advances the simulator every 2s and
 * pushes a `status` event whenever the order changes; closes after DELIVERED/CANCELLED.
 */
import { requireSession } from "@/server/auth/session";
import { verifyToken } from "@/server/auth/tokens";
import { trackOrder } from "@/server/domain/orders";
import { errorResponse } from "@/server/http/respond";

export const maxDuration = 300;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { userId, token } = await requireSession();
    const { id } = await params;
    const first = await trackOrder({ userId }, { order_id: id }); // 404s early for other users' orders
    const enc = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream({
      start(controller) {
        let last = "";
        const send = (event: string, data: unknown) => controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        const push = (o: Awaited<ReturnType<typeof trackOrder>>) => {
          const key = `${o.status}:${o.minutes_remaining}`;
          if (key !== last) {
            last = key;
            send("status", o);
          }
          if (o.status === "DELIVERED" || o.status === "CANCELLED") {
            clearInterval(timer);
            send("end", { order_id: o.order_id, status: o.status });
            controller.close();
            return true;
          }
          return false;
        };
        if (push(first)) return;
        const started = Date.now();
        timer = setInterval(async () => {
          try {
            // logging out ends it too
            if (req.signal.aborted || Date.now() - started > 280_000 || !(await verifyToken(token, ["session"]))) {
              clearInterval(timer);
              controller.close();
              return;
            }
            push(await trackOrder({ userId }, { order_id: id }));
          } catch {
            clearInterval(timer);
            try {
              controller.close();
            } catch {}
          }
        }, 2000);
      },
      cancel() {
        clearInterval(timer);
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
