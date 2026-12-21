import { requireSession } from "@/server/auth/session";
import { groupView, identify, setGroupLock } from "@/server/domain/groups";
import { findGroup } from "@/server/domain/groups";
import { errorResponse, json, readJson } from "@/server/http/respond";
import { assertSameOrigin } from "@/server/http/route";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    assertSameOrigin(req);
    const { userId } = await requireSession();
    const g = await findGroup((await params).token);
    const body = (await readJson(req)) as { locked?: boolean };
    const updated = await setGroupLock(g, userId, body.locked !== false);
    return json(await groupView(updated, await identify(updated, { userId })));
  } catch (e) {
    return errorResponse(e);
  }
}
