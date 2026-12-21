import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentSession } from "../auth/session";

/** For server-rendered pages: the logged-in user, or a redirect to login that comes back here. */
export async function requirePageSession(next: string) {
  const s = await currentSession();
  if (!s) redirect(`/login?next=${encodeURIComponent(next)}`);
  return s;
}

/** Public base URL of this deployment (APP_URL wins; else the request host). */
export async function baseUrlFromHeaders() {
  const h = await headers();
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
