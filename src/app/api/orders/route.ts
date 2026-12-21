import { z } from "zod";
import { TwiggyError } from "@/server/domain/errors";
import { orderHistory, placeOrder } from "@/server/domain/orders";
import { readJson } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

const Place = z.object({ confirmation_id: z.string().max(100), confirm_high_value: z.boolean().optional() });

export const GET = withUser(({ userId }) => orderHistory({ userId }, 20));

/** Manual checkout from the web UI: the user clicked "Place order" on the preview card themselves. */
export const POST = withUser(async ({ userId, req }) => {
  const p = Place.safeParse(await readJson(req));
  if (!p.success) throw new TwiggyError("VALIDATION_ERROR", "confirmation_id is required.");
  return placeOrder({ userId }, p.data, { via: "web" });
});
