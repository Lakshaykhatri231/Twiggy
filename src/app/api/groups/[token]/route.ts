import { groupView } from "@/server/domain/groups";
import { groupCaller } from "@/server/http/group";
import { errorResponse, json } from "@/server/http/respond";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { g, me } = await groupCaller((await params).token);
    return json(await groupView(g, me));
  } catch (e) {
    return errorResponse(e);
  }
}
