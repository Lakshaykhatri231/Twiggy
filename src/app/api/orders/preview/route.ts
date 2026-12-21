import { previewOrder } from "@/server/domain/orders";
import { withUser } from "@/server/http/route";

export const POST = withUser(({ userId }) => previewOrder({ userId }));
