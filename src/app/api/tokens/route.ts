import { z } from "zod";
import { createToken, listTokens } from "@/server/auth/tokens";
import { readJson } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

const NINETY_DAYS = 90 * 24 * 60 * 60 * 1000;

export const GET = withUser(async ({ userId }) => ({ tokens: await listTokens(userId) }));

export const POST = withUser(async ({ userId, req }) => {
  const body = z.object({ label: z.string().max(60).optional() }).safeParse(await readJson(req));
  const t = await createToken(userId, "mcp", { label: (body.success && body.data.label) || "MCP client", ttlMs: NINETY_DAYS, scopes: ["mcp"] });
  return { token: t.raw, id: t.id, expires_at: t.expiresAt };
});
