import { cancelOrder } from "@/server/domain/orders";
import { readJson } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

export const POST = withUser<{ id: string }>(async ({ userId, params, req }) => {
  const body = (await readJson(req)) as { reason?: string };
  return cancelOrder({ userId }, { order_id: params.id, reason: typeof body.reason === "string" ? body.reason : undefined });
});
