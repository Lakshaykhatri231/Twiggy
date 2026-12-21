import { OAuthError } from "../auth/oauth";
import { isTwiggyError } from "../domain/errors";

export const OAUTH_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, mcp-protocol-version",
};

export function oauthJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { ...OAUTH_CORS, "Cache-Control": "no-store", Pragma: "no-cache" } });
}

export function oauthFailure(e: unknown) {
  if (e instanceof OAuthError) return oauthJson(e.toJSON(), e.status);
  if (isTwiggyError(e) && e.code === "RATE_LIMITED") return oauthJson({ error: "slow_down", error_description: e.message }, 429);
  console.error("[oauth]", e);
  return oauthJson({ error: "server_error", error_description: "Unexpected error." }, 500);
}

/** Token endpoint bodies are form-encoded per spec; accept JSON too. */
export async function readForm(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get("content-type") ?? "";
  const text = (await req.text()).slice(0, 10_000);
  if (type.includes("application/json")) {
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      return new URLSearchParams(Object.entries(j).map(([k, v]) => [k, String(v)]));
    } catch {
      return new URLSearchParams();
    }
  }
  return new URLSearchParams(text);
}
