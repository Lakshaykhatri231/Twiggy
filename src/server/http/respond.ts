import { badText, isTwiggyError, TwiggyError } from "../domain/errors";

export function json(data: unknown, init: ResponseInit = {}) {
  return Response.json(data, { ...init, headers: { "Cache-Control": "no-store", ...(init.headers ?? {}) } });
}

/** Uniform JSON error responses for route handlers. */
export function errorResponse(error: unknown, extraHeaders: Record<string, string> = {}) {
  const e = badText(error) ?? error;
  if (isTwiggyError(e)) return json(e.toJSON(), { status: e.status, headers: extraHeaders });
  console.error("[api] unhandled", e);
  return json({ error: { code: "INTERNAL", message: "Unexpected server error." } }, { status: 500, headers: extraHeaders });
}

export async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.length > 20_000) throw new TwiggyError("VALIDATION_ERROR", "Request body too large.");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw new TwiggyError("VALIDATION_ERROR", "Body must be valid JSON.");
  }
}

export function appUrl(req?: Request) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (req) {
    const u = new URL(req.url);
    const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? u.host;
    return `${proto}://${host}`;
  }
  return "http://localhost:3000";
}
