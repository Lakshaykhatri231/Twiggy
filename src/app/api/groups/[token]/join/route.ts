import { cookies } from "next/headers";
import { clientIp, rateLimit } from "@/server/auth/rate-limit";
import { groupView, joinGroup } from "@/server/domain/groups";
import { groupCaller, groupCookieName } from "@/server/http/group";
import { errorResponse, json, readJson } from "@/server/http/respond";
import { assertSameOrigin } from "@/server/http/route";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    assertSameOrigin(req);
    await rateLimit(`group-join:${clientIp(req)}`, 20, 60);
    const { g, me, session, secrets, here } = await groupCaller((await params).token);
    if (me) return json(await groupView(g, me));
    const body = (await readJson(req)) as { name?: string; diet?: string; allergens?: unknown };
    const { member, secret } = await joinGroup(g, { ...body, userId: session?.userId ?? null }, here);
    if (secret) {
      (await cookies()).set(groupCookieName(g), [...secrets, secret].join("."), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        expires: g.expiresAt,
      });
    }
    return json(await groupView(g, member), { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
