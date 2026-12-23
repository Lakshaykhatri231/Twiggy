/**
 * Group orders: the host shares /g/<token>; friends (logged in or guests) add their own items
 * to the host's cart. Every item must satisfy BOTH the host's diet + allergens (it's the host's
 * order and delivery) AND the adder's own diet + allergens. The host can let friends add food outside
 * the host's diet, never outside the host's allergens. The host locks, previews and places.
 */
import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client";
import { cartItems, carts, groupMembers, groupOrders, orders } from "../db/schema";
import { hashToken, safeEqual } from "../auth/tokens";
import { normalizeAllergens, normalizeDiet, prettyAllergen, type Allergen, type Diet } from "./allergens";
import { addToCart, assertDelivers, cartLines, getActiveCart, lockActiveCart, presentCart } from "./cart";
import { acceptingOrders, catalog, freshRestaurant } from "./catalog";
import { TwiggyError } from "./errors";
import { checkDish, dietAllows, hostRulesForFriend, tighten, type Constraints } from "./guardrails";
import { getProfile, profileConstraints } from "./profile";
import { injections } from "./sanitize";
import { toDishLike } from "./search";

const GROUP_TTL_MS = 4 * 60 * 60 * 1000;

export type GroupRow = typeof groupOrders.$inferSelect;
export type MemberRow = typeof groupMembers.$inferSelect;

/** Member names end up in cart views an LLM reads: keep them short, plain, and instruction-free. */
export function cleanDisplayName(raw: string): string {
  const s = raw
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} .'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
  if (!s || injections(s).length) return "Guest";
  return s;
}

/**
 * Host a group order on the active cart. The cart may be empty, so friends can join while the host is still choosing;
 * the restaurant is then `restaurantId`, or that of the host's first dish.
 */
export async function startGroup(hostId: string, restaurantId?: string) {
  const host = await getProfile(hostId);
  const chosen = restaurantId ? await freshRestaurant(restaurantId.trim().toUpperCase()) : undefined;
  if (restaurantId && !chosen) throw new TwiggyError("NOT_FOUND", "That restaurant doesn't exist.");
  if (chosen) {
    const status = acceptingOrders(chosen);
    if (!status.accepting) throw new TwiggyError("RESTAURANT_CLOSED", status.reason!);
    assertDelivers(host, chosen);
  }
  return db.transaction(async (tx) => {
    const cart = await lockActiveCart(tx, hostId);
    if (chosen && cart.restaurantId !== chosen.id) {
      if ((await cartLines(cart.id, tx)).length) throw new TwiggyError("CART_RESTAURANT_CONFLICT", "Your cart has dishes from another restaurant. Empty it first, or invite friends to that order.");
      await tx.update(carts).set({ restaurantId: chosen.id, version: sql`${carts.version} + 1` }).where(eq(carts.id, cart.id));
    }
    if (cart.groupId) {
      const [g] = await tx.select().from(groupOrders).where(eq(groupOrders.id, cart.groupId));
      if (g && g.expiresAt > new Date()) return { group: g, created: false };
    }
    const [g] = await tx
      .insert(groupOrders)
      .values({ hostUserId: hostId, cartId: cart.id, shareToken: randomBytes(15).toString("base64url"), expiresAt: new Date(Date.now() + GROUP_TTL_MS) })
      .returning();
    await tx.insert(groupMembers).values({ groupId: g.id, userId: hostId, displayName: cleanDisplayName(host.name.split(" ")[0] ?? "Host"), diet: host.diet, allergens: host.allergens, isHost: true });
    await tx.update(carts).set({ groupId: g.id, version: sql`${carts.version} + 1` }).where(eq(carts.id, cart.id));
    return { group: g, created: true };
  });
}

/** The group order on this person's active cart, while it is running. */
export async function openGroup(hostId: string) {
  const cart = await getActiveCart(hostId);
  if (!cart?.groupId) return null;
  const [g] = await db.select().from(groupOrders).where(eq(groupOrders.id, cart.groupId));
  if (!g || g.expiresAt <= new Date()) return null;
  const [members, host, snap, lines] = await Promise.all([db.select().from(groupMembers).where(eq(groupMembers.groupId, g.id)), getProfile(hostId), catalog(), cartLines(cart.id)]);
  const r = cart.restaurantId ? snap.restaurantById.get(cart.restaurantId) : undefined;
  return {
    token: g.shareToken,
    expires_at: g.expiresAt.toISOString(),
    host_diet: host.diet,
    friends_any_diet: g.friendsAnyDiet,
    friends: members.filter((m) => !m.isHost).map((m) => m.displayName),
    /** joined, but nothing of theirs is in the cart yet */
    waiting: members.filter((m) => !m.isHost && !lines.some((l) => l.memberId === m.id)).map((m) => m.displayName),
    restaurant: r ? { id: r.id, name: r.name } : null,
  };
}

export async function findGroup(token: string) {
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(token)) throw new TwiggyError("NOT_FOUND", "This group link isn't valid.");
  const [g] = await db.select().from(groupOrders).where(eq(groupOrders.shareToken, token)).limit(1);
  if (!g) throw new TwiggyError("NOT_FOUND", "This group link isn't valid.");
  return g;
}

/** The guests who joined from this browser: one for each secret in its cookie. */
export async function guestsHere(g: GroupRow, secrets: string[]): Promise<MemberRow[]> {
  if (!secrets.length) return [];
  const hashes = secrets.map(hashToken);
  const members = await db.select().from(groupMembers).where(eq(groupMembers.groupId, g.id));
  return members.filter((m) => m.memberSecretHash && hashes.some((h) => safeEqual(m.memberSecretHash!, h)));
}

/**
 * Who is acting. A logged-in person is always themselves, with their own rules. A guest is only the one they said
 * they are on this page (`as`), and only with that guest's secret: several people may use the same browser.
 */
export async function identify(g: GroupRow, opts: { userId?: string | null; secrets?: string[]; as?: string | null }): Promise<MemberRow | null> {
  if (opts.userId) {
    const [m] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, opts.userId)));
    return m && (!opts.as || opts.as === m.id) ? m : null; // a page still open as a guest doesn't act for the account
  }
  if (!opts.as) return null;
  return (await guestsHere(g, opts.secrets ?? [])).find((m) => m.id === opts.as) ?? null;
}

function assertOpen(g: GroupRow) {
  if (g.expiresAt <= new Date()) throw new TwiggyError("GROUP_LOCKED", "This group order has ended. Ask the host for a new link.");
  if (g.status !== "open") throw new TwiggyError("GROUP_LOCKED", g.status === "ordered" ? "This group order has been placed." : "The host has locked this group order.");
}

export async function joinGroup(g: GroupRow, input: { userId?: string | null; name?: string; diet?: string; allergens?: unknown }, here: MemberRow[] = []) {
  assertOpen(g);
  const existing = await identify(g, { userId: input.userId });
  if (existing) return { member: existing, secret: null as string | null };

  let name: string;
  let diet: Diet;
  let allergens: Allergen[];
  if (input.userId) {
    const p = await getProfile(input.userId);
    name = cleanDisplayName(p.name.split(" ")[0] ?? "Friend");
    diet = p.diet;
    allergens = p.allergens;
  } else {
    name = cleanDisplayName(String(input.name ?? ""));
    const d = normalizeDiet(String(input.diet ?? ""));
    if (!d) throw new TwiggyError("VALIDATION_ERROR", "Choose how you eat: vegetarian, Jain, eggetarian or non-vegetarian.");
    diet = d.diet;
    const rawA = Array.isArray(input.allergens) ? input.allergens.map(String) : typeof input.allergens === "string" ? input.allergens.split(",") : [];
    const n = normalizeAllergens(rawA);
    if (n.unknown.length) throw new TwiggyError("VALIDATION_ERROR", `Unknown allergen: ${n.unknown.join(", ")}.`);
    allergens = [...new Set([...n.allergens, ...d.impliedAllergens])] as Allergen[];
    // the same person filling in the form again
    const same = here.find((m) => m.displayName === name && m.diet === diet && [...m.allergens].sort().join() === [...allergens].sort().join());
    if (same) return { member: same, secret: null };
  }
  const secret = input.userId ? null : `twg_g_${randomBytes(24).toString("base64url")}`;
  // One at a time for each group: people joining at the same moment must not pass the limit, or join twice
  return db.transaction(async (tx) => {
    await tx.execute(sql`select id from group_orders where id = ${g.id} for update`);
    const members = await tx.select().from(groupMembers).where(eq(groupMembers.groupId, g.id));
    const already = input.userId ? members.find((m) => m.userId === input.userId) : undefined;
    if (already) return { member: already, secret: null };
    if (members.length >= 12) throw new TwiggyError("GROUP_LOCKED", "This group is full (12 people).");
    const [member] = await tx
      .insert(groupMembers)
      .values({ groupId: g.id, userId: input.userId ?? null, displayName: name, diet, allergens, memberSecretHash: secret ? hashToken(secret) : null })
      .returning();
    return { member, secret };
  });
}

function memberConstraints(m: MemberRow): Constraints {
  return { diet: m.diet, allergens: m.allergens as Allergen[] };
}

export async function memberAddItem(g: GroupRow, me: MemberRow, input: { dish_id: string; quantity?: number; mode?: "add" | "set" }) {
  assertOpen(g);
  const [cart] = await db.select().from(carts).where(eq(carts.id, g.cartId));
  const snap = await catalog();
  const dish = snap.dishById.get(input.dish_id.trim().toUpperCase());
  // Only the host picks the restaurant
  if (!me.isHost && !cart?.restaurantId) throw new TwiggyError("VALIDATION_ERROR", "The host hasn't picked a restaurant yet. You'll see the menu here as soon as they do.");
  if (dish && cart?.restaurantId && dish.restaurantId !== cart.restaurantId) {
    throw new TwiggyError("CART_RESTAURANT_CONFLICT", "This group order is from a different restaurant. Pick a dish from its menu.");
  }
  return addToCart(
    { userId: g.hostUserId },
    { dish_id: input.dish_id, quantity: input.quantity ?? 1, mode: input.mode ?? "add" },
    { cartOwnerId: g.hostUserId, memberId: me.isHost ? null : me.id, memberConstraints: me.isHost ? undefined : memberConstraints(me), expectGroupId: g.id, friendsAnyDiet: g.friendsAnyDiet },
  );
}

export async function setGroupLock(g: GroupRow, hostId: string, locked: boolean) {
  if (g.hostUserId !== hostId) throw new TwiggyError("NOT_FOUND", "Only the host can lock this group.");
  if (g.status === "ordered") throw new TwiggyError("GROUP_LOCKED", "This group order has been placed.");
  const [u] = await db
    .update(groupOrders)
    .set({ status: locked ? "locked" : "open" })
    .where(and(eq(groupOrders.id, g.id)))
    .returning();
  return u;
}

/** Turning it off while friends' dishes depend on it needs `removeConflicts`: the host is told first which ones go. */
export async function setFriendsAnyDiet(g: GroupRow, hostId: string, allowed: boolean, removeConflicts = false) {
  if (g.hostUserId !== hostId) throw new TwiggyError("NOT_FOUND", "Only the host can change this.");
  const host = await getProfile(hostId);
  return db.transaction(async (tx) => {
    // cart first, then group: the same order as a friend adding a dish
    const cart = await lockActiveCart(tx, hostId);
    const [now] = await tx.select().from(groupOrders).where(eq(groupOrders.id, g.id)).for("update");
    if (now.status === "ordered" || cart.groupId !== g.id || now.expiresAt < new Date()) throw new TwiggyError("GROUP_LOCKED", "This group order has been placed or closed.");
    if (!allowed) {
      const conflicts = (await cartLines(cart.id, tx)).filter((l) => l.memberId && !dietAllows(host.diet, toDishLike(l.dish)));
      if (conflicts.length && !removeConflicts) {
        const names = new Map((await tx.select().from(groupMembers).where(eq(groupMembers.groupId, g.id))).map((m) => [m.id, m.displayName]));
        throw new TwiggyError("DIET_CONFLICT", `Turning this off removes ${conflicts.map((l) => `${l.dish.name} (${names.get(l.memberId!)})`).join(", ")}.`);
      }
      for (const l of conflicts) {
        await tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, l.dish.id), eq(cartItems.memberId, l.memberId!)));
      }
      if (conflicts.length) await tx.update(carts).set({ version: sql`${carts.version} + 1`, updatedAt: new Date() }).where(eq(carts.id, cart.id));
    }
    const [u] = await tx.update(groupOrders).set({ friendsAnyDiet: allowed }).where(eq(groupOrders.id, g.id)).returning();
    return u;
  });
}

const DIET_WORD: Record<string, string> = { veg: "vegetarian", jain: "Jain", eggetarian: "eggetarian", nonveg: "eats everything" };
export const memberRules = (m: Pick<MemberRow, "diet" | "allergens">) => [DIET_WORD[m.diet], ...(m.allergens as string[]).map((a) => `no ${prettyAllergen(a)}`)].join(", ");

export async function groupView(g: GroupRow, me: MemberRow | null) {
  const [row] = await db.select().from(carts).where(eq(carts.id, g.cartId));
  const cart = row?.groupId === g.id ? row : undefined; // a closed group doesn't see what the host orders next
  const host = await getProfile(g.hostUserId);
  const lines = cart ? await cartLines(cart.id) : [];
  const view = await presentCart(host, cart, lines);
  const members = await db.select().from(groupMembers).where(eq(groupMembers.groupId, g.id));
  const hostMember = members.find((m) => m.isHost);
  const [order] = await db.select({ id: orders.id, status: orders.status }).from(orders).where(eq(orders.groupId, g.id)).limit(1);
  const status = order ? "ordered" : g.expiresAt <= new Date() ? "expired" : g.status;

  const split = new Map<string, { name: string; amount: number; items: number }>();
  for (const l of lines) {
    const m = l.memberId ? members.find((x) => x.id === l.memberId) : hostMember;
    const key = m?.id ?? "host";
    const cur = split.get(key) ?? { name: m?.displayName ?? "Host", amount: 0, items: 0 };
    cur.amount += l.dish.price * l.quantity;
    cur.items += l.quantity;
    split.set(key, cur);
  }

  const hostName = hostMember?.displayName ?? "the host";
  // menu for this member: safe for the host AND for them
  const snap = await catalog();
  const hostC = profileConstraints(host);
  const friendC = hostRulesForFriend(hostC, g.friendsAnyDiet);
  const myC = me && !me.isHost ? tighten(friendC, memberConstraints(me)) : hostC;
  const menu = cart?.restaurantId
    ? (snap.dishesByRestaurant.get(cart.restaurantId) ?? [])
        .map((d) => {
          const c = checkDish(toDishLike(d), myC);
          let reason = c.violations[0]?.message ?? null;
          if (!c.ok && me && !me.isHost) {
            // say whose rule blocks it: the host's (shared order) or the guest's own
            const hostBlock = checkDish(toDishLike(d), friendC).violations[0];
            reason = hostBlock ? `Not allowed in ${hostName}’s order: ${hostBlock.message.replace(/your diet/g, `${hostName}’s diet`).replace(/which you are allergic to/g, `which ${hostName} is allergic to`)}` : reason;
          }
          return { dish_id: d.id, name: d.name, price: d.price, veg_type: d.vegType, spice_level: d.spiceLevel, safe: c.ok, reason };
        })
        .sort((a, b) => Number(b.safe) - Number(a.safe) || a.price - b.price)
    : [];

  return {
    status,
    order_id: order?.id ?? null,
    host_name: hostMember?.displayName ?? "Host",
    expires_at: g.expiresAt.toISOString(),
    restaurant: view.restaurant,
    // presentCart keeps line order, so items[i] ↔ lines[i]
    items: view.items.map((i, idx) => {
      const memberId = lines[idx]?.memberId ?? null;
      const mine = me ? (me.isHost ? memberId == null : memberId === me.id) : false;
      return { ...i, added_by: i.added_by ?? hostMember?.displayName ?? "Host", member_id: memberId ?? hostMember?.id ?? null, mine };
    }),
    total: view.total,
    eta_minutes: view.eta_minutes,
    version: view.version,
    members: members.map((m) => ({ id: m.id, name: m.displayName, is_host: m.isHost, rules: memberRules(m) })),
    split: [...split].map(([id, s]) => ({ id, ...s })),
    me: me ? { id: me.id, name: me.displayName, is_host: me.isHost, is_guest: !me.userId, rules: me.isHost ? null : memberRules(me) } : null,
    menu,
    host_diet: host.diet,
    friends_any_diet: g.friendsAnyDiet,
    rules_note:
      g.friendsAnyDiet && host.diet !== "nonveg"
        ? `Add what suits you: ${hostName} lets friends order outside ${hostName}’s own diet (${DIET_WORD[host.diet]}).${host.allergens.length ? ` Nobody can add ${host.allergens.map(prettyAllergen).join(", ")}: ${hostName} is allergic.` : ""}`
        : `Everything in this order must suit ${hostName} (${memberRules(host)}) and the person adding it.`,
  };
}
