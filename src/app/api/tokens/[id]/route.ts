import { revokeToken } from "@/server/auth/tokens";
import { withUser } from "@/server/http/route";

export const DELETE = withUser<{ id: string }>(async ({ userId, params }) => ({ revoked: await revokeToken(userId, params.id) }));
