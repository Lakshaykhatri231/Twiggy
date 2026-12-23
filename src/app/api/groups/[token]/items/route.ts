import { z } from "zod";
import { TwiggyError } from "@/server/domain/errors";
import { groupView, memberAddItem } from "@/server/domain/groups";
import { groupCaller } from "@/server/http/group";
import { errorResponse, json, readJson } from "@/server/http/respond";
import { assertSameOrigin } from "@/server/http/route";

const Body = z.object({ dish_id: z.string().max(10), quantity: z.number().int().min(0).max(20).optional(), mode: z.enum(["add", "set"]).optional(), as: z.string().max(40).optional() });

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    assertSameOrigin(req);
    const p = Body.safeParse(await readJson(req));
    if (!p.success) throw new TwiggyError("VALIDATION_ERROR", "Invalid item.");
    const { g, me } = await groupCaller((await params).token, p.data.as);
    if (!me) throw new TwiggyError("UNAUTHORIZED", "Open the group link again and say who you are first.");
    await memberAddItem(g, me, p.data);
    return json(await groupView(g, me));
  } catch (e) {
    return errorResponse(e);
  }
}
