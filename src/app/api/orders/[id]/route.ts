import { trackOrder } from "@/server/domain/orders";
import { withUser } from "@/server/http/route";

export const GET = withUser<{ id: string }>(({ userId, params }) => trackOrder({ userId }, { order_id: params.id }));
