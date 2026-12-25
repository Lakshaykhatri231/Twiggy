/**
 * Required test contract: POST /api/eval/token {diet, allergens, city, budget}
 * → creates a fresh user with that profile and returns {"token": "..."} usable as the MCP bearer token.
 */
import { createToken } from "@/server/auth/tokens";
import { clientIp, rateLimit } from "@/server/auth/rate-limit";
import { createEvalUser, parseProfileInput } from "@/server/auth/users";
import { errorResponse, json, readJson } from "@/server/http/respond";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/** The brief's own example sends "city": "". A script that copies it, or sends 0 for "no budget", should still get a token. */
function withDefaults(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  const blank = (v: unknown) => v == null || (typeof v === "string" && !v.trim());
  return { ...b, city: blank(b.city) ? "Bengaluru" : b.city, budget: blank(b.budget) || Number(b.budget) === 0 ? undefined : b.budget };
}

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

export async function POST(req: Request) {
  try {
    await rateLimit(`eval:${clientIp(req)}`, Number(process.env.EVAL_TOKEN_RATE_LIMIT ?? 60), 60);
    const profile = parseProfileInput(withDefaults(await readJson(req)));
    const user = await createEvalUser(profile);
    const token = await createToken(user.id, "eval", { label: "eval token", ttlMs: SEVEN_DAYS, scopes: ["mcp"] });
    return json(
      {
        token: token.raw,
        user_id: user.id,
        expires_at: token.expiresAt?.toISOString(),
        profile: { diet: profile.diet, allergens: profile.allergens, city: profile.city, budget: profile.defaultBudget },
        mcp_url: `${new URL(req.url).origin}/mcp`,
      },
      { status: 201, headers: CORS },
    );
  } catch (e) {
    return errorResponse(e, CORS);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
