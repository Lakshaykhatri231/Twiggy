import { cookies } from "next/headers";
import { createToken, revokeByRaw, verifyToken } from "./tokens";
import { TwiggyError } from "../domain/errors";

export const SESSION_COOKIE = "twg_session";
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

export async function startSession(userId: string) {
  const t = await createToken(userId, "session", { label: "web session", ttlMs: THIRTY_DAYS, scopes: ["web", "mcp"] });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, t.raw, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: THIRTY_DAYS / 1000,
  });
  return t.raw;
}

export async function endSession() {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (raw) await revokeByRaw(raw);
  jar.delete(SESSION_COOKIE);
}

/** Current user from the session cookie (null when signed out). */
export async function currentSession(): Promise<{ userId: string; token: string } | null> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const t = await verifyToken(raw, ["session"]);
  return t ? { userId: t.userId, token: raw } : null;
}

export async function requireSession() {
  const s = await currentSession();
  if (!s) throw new TwiggyError("UNAUTHORIZED", "Please sign in.");
  return s;
}
