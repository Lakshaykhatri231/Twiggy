import { cookies } from "next/headers";
import { currentSession } from "../auth/session";
import { findGroup, guestsHere, identify, type GroupRow } from "../domain/groups";

/** Holds one secret for each guest who joined this group from this browser, joined by dots. */
export const groupCookieName = (g: GroupRow) => `twg_g_${g.id.slice(0, 8)}`;

/** Resolve the group from its share token and the caller. `as` is the guest this page is open for. */
export async function groupCaller(token: string, as?: string | null) {
  const g = await findGroup(token);
  const [session, jar] = await Promise.all([currentSession().catch(() => null), cookies()]);
  const secrets = (jar.get(groupCookieName(g))?.value ?? "").split(".").filter(Boolean).slice(0, 12);
  const [me, here] = await Promise.all([identify(g, { userId: session?.userId ?? null, secrets, as }), session ? [] : guestsHere(g, secrets)]);
  return { g, me, session, secrets, here };
}
