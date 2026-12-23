import { requireSession } from "../auth/session";
import { TwiggyError } from "../domain/errors";
import { errorResponse, json } from "./respond";

/** Same-origin check for cookie-authenticated mutations (defence in depth on top of SameSite=Lax). */
export function assertSameOrigin(req: Request) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  if (!origin) return; // non-browser clients (curl/tests) don't send Origin; cookies still required
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  // "null" is what a sandboxed page sends: not ours either
  if (!URL.canParse(origin) || new URL(origin).host !== host) throw new TwiggyError("UNAUTHORIZED", "Cross-origin request blocked.");
}

type Handler<P> = (ctx: { userId: string; sessionToken: string; req: Request; params: P }) => Promise<unknown>;

/** Wrap a route handler: session auth + origin check + JSON + uniform errors. */
export function withUser<P = Record<string, string>>(handler: Handler<P>) {
  return async (req: Request, routeCtx?: { params?: Promise<P> }) => {
    try {
      assertSameOrigin(req);
      const s = await requireSession();
      const params = (routeCtx?.params ? await routeCtx.params : {}) as P;
      const out = await handler({ userId: s.userId, sessionToken: s.token, req, params });
      return out instanceof Response ? out : json(out);
    } catch (e) {
      return errorResponse(e);
    }
  };
}
