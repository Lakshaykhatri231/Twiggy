import { cookies } from "next/headers";
import { currentSession } from "../auth/session";
import { findGroup, identify, type GroupRow } from "../domain/groups";

export const groupCookieName = (g: GroupRow) => `twg_g_${g.id.slice(0, 8)}`;

/** Resolve the group from its share token and the caller (logged-in member or guest cookie). */
export async function groupCaller(token: string) {
  const g = await findGroup(token);
  const [s, jar] = await Promise.all([currentSession().catch(() => null), cookies()]);
  const me = await identify(g, { userId: s?.userId ?? null, secret: jar.get(groupCookieName(g))?.value ?? null });
  return { g, me, session: s };
}
