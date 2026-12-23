import { z } from "zod";
import { TwiggyError } from "@/server/domain/errors";
import { openGroup, startGroup } from "@/server/domain/groups";
import { appUrl, readJson } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

const Body = z.object({ restaurant_id: z.string().max(10).optional() });

const present = (g: NonNullable<Awaited<ReturnType<typeof openGroup>>>, req: Request) => ({ ...g, share_url: `${appUrl(req)}/g/${g.token}` });

/** The group order this person is hosting now, or null. */
export const GET = withUser(async ({ userId, req }) => {
  const g = await openGroup(userId);
  return { group: g ? present(g, req) : null };
});

/** Host a group order on the active cart. The cart may be empty: the host's first dish, or `restaurant_id`, picks the restaurant. */
export const POST = withUser(async ({ userId, req }) => {
  const p = Body.safeParse(await readJson(req));
  if (!p.success) throw new TwiggyError("VALIDATION_ERROR", "Invalid restaurant.");
  const { created } = await startGroup(userId, p.data.restaurant_id);
  return { ...present((await openGroup(userId))!, req), created };
});
