import { z } from "zod";
import { requireSession } from "@/server/auth/session";
import { TwiggyError } from "@/server/domain/errors";
import { findGroup, groupView, identify, setFriendsAnyDiet } from "@/server/domain/groups";
import { errorResponse, json, readJson } from "@/server/http/respond";
import { assertSameOrigin } from "@/server/http/route";

const Body = z.object({ friends_any_diet: z.boolean(), remove_conflicts: z.boolean().optional() });

/** Host only: whether friends may add food outside the host's diet. Allergies are not a setting. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    assertSameOrigin(req);
    const { userId } = await requireSession();
    const p = Body.safeParse(await readJson(req));
    if (!p.success) throw new TwiggyError("VALIDATION_ERROR", "Invalid setting.");
    const updated = await setFriendsAnyDiet(await findGroup((await params).token), userId, p.data.friends_any_diet, p.data.remove_conflicts);
    return json(await groupView(updated, await identify(updated, { userId })));
  } catch (e) {
    return errorResponse(e);
  }
}
