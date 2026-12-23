/** Live group cart: pushes the group view whenever the cart version or group status changes. */
import { db } from "@/server/db/client";
import { carts, groupOrders } from "@/server/db/schema";
import { groupView } from "@/server/domain/groups";
import { groupCaller } from "@/server/http/group";
import { errorResponse } from "@/server/http/respond";
import { eq } from "drizzle-orm";

export const maxDuration = 300;

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { g, me } = await groupCaller((await params).token, new URL(req.url).searchParams.get("as"));
    const enc = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream({
      async start(controller) {
        let last = "";
        const started = Date.now();
        const tick = async () => {
          if (req.signal.aborted || Date.now() - started > 280_000) {
            clearInterval(timer);
            controller.close();
            return;
          }
          const [[c], [gr]] = await Promise.all([
            db.select({ v: carts.version, s: carts.status }).from(carts).where(eq(carts.id, g.cartId)),
            db.select().from(groupOrders).where(eq(groupOrders.id, g.id)),
          ]);
          const key = `${c?.v}:${c?.s}:${gr?.status}:${gr?.friendsAnyDiet}`;
          if (key === last) return;
          last = key;
          const view = await groupView(gr ?? g, me);
          controller.enqueue(enc.encode(`event: group\ndata: ${JSON.stringify(view)}\n\n`));
          if (view.status === "ordered" || view.status === "expired") {
            clearInterval(timer);
            controller.close();
          }
        };
        await tick();
        timer = setInterval(() => void tick().catch(() => {}), 2000);
      },
      cancel() {
        clearInterval(timer);
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" } });
  } catch (e) {
    return errorResponse(e);
  }
}
