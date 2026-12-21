import { z } from "zod";
import { clientIp, rateLimit } from "@/server/auth/rate-limit";
import { startSession } from "@/server/auth/session";
import { createUser, parseProfileInput } from "@/server/auth/users";
import { TwiggyError } from "@/server/domain/errors";
import { assertSameOrigin } from "@/server/http/route";
import { errorResponse, json, readJson } from "@/server/http/respond";

const Body = z.object({
  name: z.string().min(1).max(60),
  email: z.email().max(120),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
  profile: z.record(z.string(), z.unknown()),
});

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await rateLimit(`signup:${clientIp(req)}`, 10, 60);
    const parsed = Body.safeParse(await readJson(req));
    if (!parsed.success) throw new TwiggyError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid signup.");
    const profile = parseProfileInput(parsed.data.profile);
    const user = await createUser({ email: parsed.data.email, password: parsed.data.password, name: parsed.data.name, profile });
    await startSession(user.id);
    return json({ ok: true, user: { id: user.id, name: user.name, email: user.email } }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
