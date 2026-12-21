import { z } from "zod";
import { verifyPassword } from "@/server/auth/password";
import { clientIp, rateLimit } from "@/server/auth/rate-limit";
import { startSession } from "@/server/auth/session";
import { findUserByEmail } from "@/server/auth/users";
import { TwiggyError } from "@/server/domain/errors";
import { assertSameOrigin } from "@/server/http/route";
import { errorResponse, json, readJson } from "@/server/http/respond";

const Body = z.object({ email: z.string().max(120), password: z.string().max(200) });

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const parsed = Body.safeParse(await readJson(req));
    if (!parsed.success) throw new TwiggyError("VALIDATION_ERROR", "Email and password are required.");
    await rateLimit(`login:${clientIp(req)}:${parsed.data.email.toLowerCase()}`, 10, 300);
    const user = await findUserByEmail(parsed.data.email);
    // identical message + always run a hash verify to avoid user enumeration via timing
    const ok = await verifyPassword(user?.passwordHash ?? "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$0000000000000000000000000000000000000000000", parsed.data.password);
    if (!user || !ok) throw new TwiggyError("UNAUTHORIZED", "Wrong email or password.");
    await startSession(user.id);
    return json({ ok: true, user: { id: user.id, name: user.name, email: user.email } });
  } catch (e) {
    return errorResponse(e);
  }
}
