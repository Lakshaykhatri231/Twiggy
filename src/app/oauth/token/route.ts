import { clientIp, rateLimit } from "@/server/auth/rate-limit";
import { exchangeCode, OAuthError, refreshTokens } from "@/server/auth/oauth";
import { OAUTH_CORS, oauthFailure, oauthJson, readForm } from "@/server/http/oauth-cors";

export async function POST(req: Request) {
  try {
    await rateLimit(`oauth-token:${clientIp(req)}`, 60, 60);
    const form = await readForm(req);
    const grant = form.get("grant_type");
    if (grant === "authorization_code") return oauthJson(await exchangeCode(form));
    if (grant === "refresh_token") return oauthJson(await refreshTokens(form));
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  } catch (e) {
    return oauthFailure(e);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: OAUTH_CORS });
}
