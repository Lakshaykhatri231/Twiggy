import { getMenu } from "@/server/domain/search";
import { withUser } from "@/server/http/route";

export const GET = withUser<{ id: string }>(({ userId, params }) => getMenu({ userId }, { restaurant_id: params.id }));
