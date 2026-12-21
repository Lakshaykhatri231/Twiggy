import { issueCode, OAuthError, validateAuthorize, type AuthorizeParams } from "@/server/auth/oauth";
import { requireSession } from "@/server/auth/session";
import { assertSameOrigin } from "@/server/http/route";
import { errorResponse } from "@/server/http/respond";

const KEYS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const { userId } = await requireSession();
    const form = await req.formData();
    const p: AuthorizeParams = {};
    for (const k of KEYS) {
      const v = form.get(k);
      if (typeof v === "string") p[k] = v.slice(0, 600);
    }
    // Re-validate everything server-side; never trust the hidden fields.
    const v = await validateAuthorize(p);
    if (v.redirectError) return Response.redirect(v.redirectError, 303);
    if (form.get("decision") !== "allow") {
      const u = new URL(v.redirectUri);
      u.searchParams.set("error", "access_denied");
      if (p.state) u.searchParams.set("state", p.state);
      return Response.redirect(u.toString(), 303);
    }
    const to = await issueCode(userId, { ...p, client_id: p.client_id!, code_challenge: p.code_challenge! }, v.redirectUri);
    return Response.redirect(to, 303);
  } catch (e) {
    if (e instanceof OAuthError) return Response.json(e.toJSON(), { status: 400 });
    return errorResponse(e);
  }
}
