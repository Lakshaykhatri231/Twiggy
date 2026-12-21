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

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

export async function POST(req: Request) {
  try {
    await rateLimit(`eval:${clientIp(req)}`, Number(process.env.EVAL_TOKEN_RATE_LIMIT ?? 60), 60);
    const profile = parseProfileInput(await readJson(req));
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
