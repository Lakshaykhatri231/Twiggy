import { endSession } from "@/server/auth/session";
import { errorResponse, json } from "@/server/http/respond";
import { assertSameOrigin } from "@/server/http/route";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await endSession();
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
