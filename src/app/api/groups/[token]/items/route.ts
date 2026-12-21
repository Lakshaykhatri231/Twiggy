import { z } from "zod";
import { TwiggyError } from "@/server/domain/errors";
import { groupView, memberAddItem } from "@/server/domain/groups";
import { groupCaller } from "@/server/http/group";
import { errorResponse, json, readJson } from "@/server/http/respond";
import { assertSameOrigin } from "@/server/http/route";

const Body = z.object({ dish_id: z.string().max(10), quantity: z.number().int().min(0).max(20).optional(), mode: z.enum(["add", "set"]).optional() });

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    assertSameOrigin(req);
    const { g, me } = await groupCaller((await params).token);
    if (!me) throw new TwiggyError("UNAUTHORIZED", "Join the group first.");
    const p = Body.safeParse(await readJson(req));
    if (!p.success) throw new TwiggyError("VALIDATION_ERROR", "Invalid item.");
    await memberAddItem(g, me, p.data);
    return json(await groupView(g, me));
  } catch (e) {
    return errorResponse(e);
  }
}
