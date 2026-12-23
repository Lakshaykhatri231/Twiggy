import { clientIp, rateLimit } from "@/server/auth/rate-limit";
import { OAuthError, registerClient } from "@/server/auth/oauth";
import { OAUTH_CORS, oauthFailure, oauthJson } from "@/server/http/oauth-cors";

export async function POST(req: Request) {
  try {
    await rateLimit(`oauth-register:${clientIp(req)}`, 20, 60);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse((await req.text()).slice(0, 20_000)) as Record<string, unknown>;
    } catch {
      throw new OAuthError("invalid_client_metadata", "Body must be JSON.");
    }
    if (!body || typeof body !== "object") throw new OAuthError("invalid_client_metadata", "Body must be a JSON object.");
    return oauthJson(await registerClient(body), 201);
  } catch (e) {
    return oauthFailure(e);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: OAUTH_CORS });
}
