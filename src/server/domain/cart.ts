import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, type Tx } from "../db/client";
import { cartItems, carts, dishes, groupMembers, groupOrders, type CartLimits } from "../db/schema";
import type { Allergen, Diet } from "./allergens";
import { acceptingOrders, catalog, freshDish, type DishRow } from "./catalog";
import {
  allergenWarnings,
  amountNeedsReconfirmation,
  checkDish,
  hostRulesForFriend,
  stricterDiet,
  tighten,
  DELIVERY_RADIUS_KM,
  HIGH_VALUE_THRESHOLD,
  MAX_QTY_PER_ITEM,
  type Constraints,
} from "./guardrails";
import { haversineKm, orderEtaMinutes, roundKm } from "./eta";
import { TwiggyError } from "./errors";
import { getProfile, profileConstraints, type Profile } from "./profile";
import { toDishLike, type Ctx } from "./search";
import { pricing } from "./pricing";

export type CartRow = typeof carts.$inferSelect;

export async function lockActiveCart(tx: Tx, userId: string): Promise<CartRow> {
  const existing = await tx.execute<{ id: string }>(
    sql`select id from carts where user_id = ${userId} and status = 'active' for update`,
  );
  if (existing.rows[0]) {
    const [c] = await tx.select().from(carts).where(eq(carts.id, existing.rows[0].id));
    return c;
  }
  const inserted = await tx
    .insert(carts)
    .values({ userId })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return inserted[0];
  // lost a race with a concurrent insert: lock the winner
  const again = await tx.execute<{ id: string }>(
    sql`select id from carts where user_id = ${userId} and status = 'active' for update`,
  );
  const [c] = await tx.select().from(carts).where(eq(carts.id, again.rows[0].id));
  return c;
}

export async function getActiveCart(userId: string): Promise<CartRow | undefined> {
  const [c] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")))
    .limit(1);
  return c;
}

export interface CartLine {
  dish: DishRow;
  quantity: number;
  memberId: string | null;
}

export async function cartLines(cartId: string, q: Pick<Tx, "select"> = db): Promise<CartLine[]> {
  const rows = await q
    .select({ item: cartItems, dish: dishes })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cartId))
    .orderBy(cartItems.addedAt);
  return rows.map((r) => ({ dish: r.dish, quantity: r.item.quantity, memberId: r.item.memberId }));
}

export function cartHash(restaurantId: string | null, lines: CartLine[]): string {
  const key = [
    restaurantId ?? "-",
    ...lines
      .map((l) => `${l.dish.id}:${l.quantity}:${l.dish.price}:${l.memberId ?? "-"}`)
      .sort(),
  ].join("|");
  return createHash("sha256").update(key).digest("hex").slice(0, 32);
}

export async function memberNames(cart: CartRow | undefined, q: Pick<Tx, "select"> = db): Promise<Map<string, string>> {
  if (!cart?.groupId) return new Map();
  const ms = await q.select().from(groupMembers).where(eq(groupMembers.groupId, cart.groupId));
  return new Map(ms.map((m) => [m.id, m.displayName]));
}

type Place = Pick<Profile, "city" | "lat" | "lng">;

function deliversTo(owner: Place, r: Place): boolean {
  return r.city === owner.city && haversineKm(owner.lat, owner.lng, r.lat, r.lng) <= DELIVERY_RADIUS_KM;
}

/** Checked when food is added, at the bill and when ordering: the saved address can change in between. */
export function assertDelivers(owner: Place, r: Place & { name: string }) {
  if (deliversTo(owner, r)) return;
  throw new TwiggyError("OUT_OF_DELIVERY_AREA", `${r.name} (${r.city}) does not deliver to the saved address in ${owner.city}.`, {
    suggestions: [`Search restaurants in ${owner.city} instead.`],
    details: { restaurant_city: r.city, user_city: owner.city, distance_km: roundKm(haversineKm(owner.lat, owner.lng, r.lat, r.lng)) },
  });
}

export async function presentCart(profile: Profile, cart: CartRow | undefined, lines: CartLine[], tx?: Tx) {
  const snap = await catalog(Boolean(tx));
  const r = cart?.restaurantId ? snap.restaurantById.get(cart.restaurantId) : undefined;
  const names = await memberNames(cart, tx);
  const subtotal = lines.reduce((s, l) => s + l.dish.price * l.quantity, 0);
  const p = pricing(subtotal);
  const distanceKm = r ? haversineKm(profile.lat, profile.lng, r.lat, r.lng) : 0;
  const amount = amountNeedsReconfirmation(p.total, profile.defaultBudget);
  const warnings: string[] = [];
  if (amount.highValue) warnings.push(`Total ₹${p.total} is above ₹${HIGH_VALUE_THRESHOLD}: the user must confirm this amount a second time before ordering.`);
  if (amount.overBudget) warnings.push(`Total ₹${p.total} is above the user's usual budget of ₹${profile.defaultBudget}.`);
  if (r && !acceptingOrders(r).accepting) warnings.push(`${r.name} is not accepting orders right now.`);
  const delivers = !r || deliversTo(profile, r);
  if (!delivers) warnings.push(`${r!.name} does not deliver to the saved address in ${profile.city}, so this cart can't be ordered.`);
  warnings.push(...allergenWarnings([...new Set([...profile.allergens, ...(cart?.said?.allergens ?? [])])]));
  // Friends in a group order see this cart too, and what the host avoids is not theirs to know
  if (cart && lines.length && !cart.groupId) {
    const said = cart.said;
    if (said.maxTotal != null && p.total > said.maxTotal) warnings.push(`Total ₹${p.total} is above the ₹${said.maxTotal} limit the user gave, so it can't be ordered like this. Take something out or pick something cheaper.`);
    const c = tighten(profileConstraints(profile), said);
    const unfit = lines.flatMap((l) => checkDish(toDishLike(l.dish), c).violations.slice(0, 1).map((v) => v.message));
    if (unfit.length) warnings.push(`Already in the cart but not safe for this user: ${unfit.join(" ")} Tell them and offer to swap it; it can't be ordered.`);
  }
  return {
    cart_id: cart?.id ?? null,
    empty: lines.length === 0,
    restaurant: r ? { id: r.id, name: r.name, cuisine: r.cuisine, accepting_orders: acceptingOrders(r).accepting } : null,
    items: lines.map((l) => ({
      dish_id: l.dish.id,
      name: l.dish.name,
      quantity: l.quantity,
      unit_price: l.dish.price,
      line_total: l.dish.price * l.quantity,
      veg_type: l.dish.vegType,
      spice_level: l.dish.spiceLevel,
      allergens: l.dish.allergens,
      ...(l.memberId ? { added_by: names.get(l.memberId) ?? "group member" } : {}),
    })),
    item_count: lines.reduce((s, l) => s + l.quantity, 0),
    subtotal: p.subtotal,
    delivery_fee: p.deliveryFee,
    total: p.total,
    eta_minutes: r && delivers && lines.length ? orderEtaMinutes(lines.map((l) => l.dish.prepMinutes), distanceKm) : null,
    distance_km: r ? roundKm(distanceKm) : null,
    // The city only: friends in a group order see this too, and the host's address is not theirs to know
    delivers_to: `the user's saved address in ${profile.city}, nowhere else`,
    version: cart?.version ?? 0,
    is_group_cart: Boolean(cart?.groupId),
    warnings,
  };
}

export async function viewCart(ctx: Ctx) {
  const profile = await getProfile(ctx.userId);
  const cart = await getActiveCart(ctx.userId);
  const lines = cart ? await cartLines(cart.id) : [];
  return presentCart(profile, cart, lines);
}

/** Safe alternatives from the same restaurant, closest in spirit to the blocked dish. */
async function safeAlternatives(restaurantId: string, blocked: DishRow, c: Constraints, n = 3) {
  const snap = await catalog();
  const pool = (snap.dishesByRestaurant.get(restaurantId) ?? []).filter((d) => d.id !== blocked.id && checkDish(toDishLike(d), c).ok);
  const sameBase = pool.filter((d) => d.baseName !== blocked.baseName);
  return (sameBase.length ? sameBase : pool)
    .sort((a, b) => Math.abs(a.price - blocked.price) - Math.abs(b.price - blocked.price) || b.rating - a.rating)
    .slice(0, n)
    .map((d) => ({ dish_id: d.id, name: d.name, price: d.price, spice_level: d.spiceLevel, veg_type: d.vegType }));
}

export interface AddInput {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replace_cart?: boolean;
  budget_limit?: number;
  user_raised_limit?: boolean;
}

export interface AddOptions {
  /** extra session constraints (tighten-only) supplied by Genie */
  extra?: Partial<Constraints>;
  /** group member performing the add (their own constraints are passed in `memberConstraints`) */
  memberId?: string | null;
  memberConstraints?: Constraints;
  /** operate on this cart instead of the user's active cart (group carts) */
  cartOwnerId?: string;
  /** group adds: the host's active cart must still belong to this open group */
  expectGroupId?: string;
  /** group adds: the host allows food outside the host's own diet */
  friendsAnyDiet?: boolean;
  /** outside apps: a limit or an allergy given once holds for this cart, even if the app leaves it out next time */
  remember?: boolean;
}

/** An empty cart keeps its limits this long: enough to swap the only dish, not enough to surprise tomorrow's order. */
const EMPTY_CART_KEEPS_MS = 60 * 60 * 1000;

/** A new amount replaces the old one. Allergies and diets only add up. */
export function withSaid(cart: Pick<CartRow, "said" | "restaurantId" | "updatedAt">, given: { budget_limit?: number; allergens?: Allergen[]; diet?: Diet }): CartLimits {
  const before = cart.restaurantId || Date.now() - cart.updatedAt.getTime() < EMPTY_CART_KEEPS_MS ? cart.said : {};
  const allergens = [...new Set([...(before.allergens ?? []), ...(given.allergens ?? [])])].sort();
  const maxTotal = given.budget_limit ?? before.maxTotal;
  const diet = before.diet && given.diet ? stricterDiet(before.diet, given.diet) : (given.diet ?? before.diet);
  return { ...(maxTotal != null ? { maxTotal } : {}), ...(allergens.length ? { allergens } : {}), ...(diet ? { diet } : {}) };
}

/**
 * Written down in its own step, before the add or the bill is checked. A refusal must not lose what the user said,
 * and an older bill must not go through after they named an allergy. The lock keeps two calls from overwriting each other.
 */
export async function rememberSaid(userId: string, given: { budget_limit?: number; user_raised_limit?: boolean; allergens?: Allergen[]; diet?: Diet }): Promise<CartLimits> {
  const { said, refused } = await db.transaction(async (tx) => {
    const cart = await lockActiveCart(tx, userId);
    const limit = withSaid(cart, {}).maxTotal;
    // An AI that was refused at ₹300 once passed ₹816 itself after the user's "you pick, go ahead"
    const refused = limit != null && given.budget_limit != null && given.budget_limit > limit && !given.user_raised_limit ? limit : null;
    const said = withSaid(cart, refused == null ? given : { ...given, budget_limit: undefined });
    await tx.update(carts).set({ said, updatedAt: new Date() }).where(eq(carts.id, cart.id));
    return { said, refused };
  });
  if (refused != null) {
    throw new TwiggyError("BUDGET_EXCEEDED", `The user's limit for this order is ₹${refused}. It can't be raised to ₹${given.budget_limit} without them.`, {
      suggestions: [`Stay within ₹${refused}, or ask the user for a new amount. "Yes", "go ahead" or "you pick" is not a new amount. Only if their own message names a higher amount, call again with user_raised_limit=true.`],
      details: { budget_limit: refused },
    });
  }
  return said;
}

export async function addToCart(ctx: Ctx, input: AddInput, opts: AddOptions = {}) {
  const mode = input.mode ?? "add";
  const qty = input.quantity ?? 1;
  if (!Number.isInteger(qty) || qty < (mode === "set" ? 0 : 1) || qty > MAX_QTY_PER_ITEM) {
    throw new TwiggyError("QUANTITY_LIMIT", `Quantity must be a whole number between ${mode === "set" ? 0 : 1} and ${MAX_QTY_PER_ITEM}.`, {
      suggestions: ['Use mode "set" with quantity 0 to remove an item.', "For larger orders, split across items or contact support."],
    });
  }
  const ownerId = opts.cartOwnerId ?? ctx.userId;
  const given = { budget_limit: input.budget_limit, user_raised_limit: input.user_raised_limit, allergens: opts.extra?.allergens, diet: opts.extra?.diet };
  if (opts.remember && (given.budget_limit != null || given.allergens?.length || given.diet)) await rememberSaid(ownerId, given);
  const owner = await getProfile(ownerId);
  const found = await freshDish(input.dish_id.trim().toUpperCase());
  if (!found) {
    throw new TwiggyError("NOT_FOUND", `No dish with id "${input.dish_id}".`, {
      suggestions: ["Use get_menu to see valid dish ids (format D0001–D3000)."],
    });
  }
  const { dish, restaurant } = found;
  const removing = mode === "set" && qty === 0;

  if (!removing) {
    const status = acceptingOrders(restaurant);
    if (!status.accepting) {
      throw new TwiggyError("RESTAURANT_CLOSED", status.reason!, {
        suggestions: ["Pick an open restaurant from search_restaurants (accepting_orders=true)."],
      });
    }
    assertDelivers(owner, restaurant);
    // Guardrails: the cart owner's profile (+ session extras), and for group adds also the member's own profile.
    const ownerC = hostRulesForFriend(tighten(profileConstraints(owner), opts.extra), Boolean(opts.memberId && opts.friendsAnyDiet));
    const checks = [checkDish(toDishLike(dish), ownerC)];
    if (opts.memberConstraints) checks.push(checkDish(toDishLike(dish), opts.memberConstraints));
    const violations = checks.flatMap((c) => c.violations);
    if (violations.length) {
      const allergen = violations.find((v) => v.code === "ALLERGEN_CONFLICT");
      const combined = opts.memberConstraints ? tighten(ownerC, opts.memberConstraints) : ownerC;
      throw new TwiggyError(allergen ? "ALLERGEN_CONFLICT" : "DIET_CONFLICT", [...new Set(violations.map((v) => v.message))].join(" "), {
        suggestions: ["Offer one of the safe alternatives instead. Twiggy will not add this dish for this user."],
        details: { blocked_dish_id: dish.id, safe_alternatives: await safeAlternatives(restaurant.id, dish, combined) },
      });
    }
  }

  await catalog();
  return db.transaction(async (tx) => {
    const cart = await lockActiveCart(tx, ownerId);
    if (opts.expectGroupId) {
      if (cart.groupId !== opts.expectGroupId) throw new TwiggyError("GROUP_LOCKED", "This group order has already been placed or closed.");
      // share-lock the group row so a concurrent host "lock" serialises with this add
      const g = await tx.execute<{ status: string; friends_any_diet: boolean }>(sql`select status, friends_any_diet from group_orders where id = ${opts.expectGroupId} for share`);
      if (g.rows[0]?.status !== "open") throw new TwiggyError("GROUP_LOCKED", "The host has locked this group order. Ask them to unlock it to make changes.");
      if (opts.friendsAnyDiet && !g.rows[0].friends_any_diet) throw new TwiggyError("DIET_CONFLICT", "The host just changed what friends can add. Look at the menu again.");
    }
    let lines = await cartLines(cart.id, tx);
    const totalBefore = lines.length ? pricing(lines.reduce((s, l) => s + l.dish.price * l.quantity, 0)).total : 0;
    const memberId = opts.memberId ?? null;

    if (!removing && cart.restaurantId && cart.restaurantId !== restaurant.id && lines.length) {
      if (!input.replace_cart) {
        const snap = await catalog(true);
        const current = snap.restaurantById.get(cart.restaurantId);
        const there = new Set((snap.dishesByRestaurant.get(restaurant.id) ?? []).map((d) => d.baseName));
        const missing = [...new Set(lines.map((l) => l.dish.baseName).filter((n) => !there.has(n)))];
        throw new TwiggyError(
          "CART_RESTAURANT_CONFLICT",
          `Your cart has items from ${current?.name ?? cart.restaurantId}. A cart can only hold one restaurant.${missing.length ? ` ${restaurant.name} doesn't sell ${missing.join(" or ")}, so these can't be in one order.` : ""}`,
          {
            suggestions: [
              missing.length
                ? `Tell the user that, and ask which one they want: keep the current cart, or replace it (retry with replace_cart=true), which drops ${missing.join(" and ")}. The other can be a separate order afterwards. Don't offer both from one restaurant.`
                : "Ask the user whether to clear the cart, then retry with replace_cart=true.",
            ],
            details: { cart_restaurant_id: cart.restaurantId, requested_restaurant_id: restaurant.id },
          },
        );
      }
      if (cart.groupId) throw new TwiggyError("GROUP_LOCKED", "Group carts cannot switch restaurants.");
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      lines = [];
    }

    let said: CartLimits = {};
    if (opts.remember) {
      said = withSaid(cart, given);
      const clash = removing ? undefined : checkDish(toDishLike(dish), { diet: said.diet ?? "nonveg", allergens: said.allergens ?? [] }).violations[0];
      if (clash) {
        throw new TwiggyError(clash.code, `${clash.message} The user said this earlier for this order.`, {
          suggestions: ["Offer a dish that fits. This holds for the whole order, also when dishes are swapped. Only a new, separate order starts fresh, after clear_cart."],
        });
      }
    }

    const existing = lines.find((l) => l.dish.id === dish.id && l.memberId === memberId);
    const newQty = mode === "add" ? (existing?.quantity ?? 0) + qty : qty;
    if (newQty > MAX_QTY_PER_ITEM) {
      throw new TwiggyError("QUANTITY_LIMIT", `At most ${MAX_QTY_PER_ITEM} of one dish per order (would be ${newQty}).`);
    }
    if (removing && !existing) {
      throw new TwiggyError("NOT_FOUND", `${dish.name} is not in the cart.`, { suggestions: ["Call view_cart to see current items."] });
    }

    const memberCond = memberId ? eq(cartItems.memberId, memberId) : sql`${cartItems.memberId} is null`;
    if (newQty === 0) {
      await tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id), memberCond));
    } else if (existing) {
      await tx
        .update(cartItems)
        .set({ quantity: newQty })
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id), memberCond));
    } else {
      await tx.insert(cartItems).values({ cartId: cart.id, dishId: dish.id, quantity: newQty, memberId });
    }

    const after = await cartLines(cart.id, tx);
    const subtotal = after.reduce((s, l) => s + l.dish.price * l.quantity, 0);
    const limit = input.budget_limit ?? opts.extra?.maxTotal ?? said.maxTotal;
    // Going from five to three is on the way down to the limit, so it isn't refused
    if (!removing && limit != null && pricing(subtotal).total > limit && pricing(subtotal).total >= totalBefore) {
      throw new TwiggyError("BUDGET_EXCEEDED", `Adding this would make the total ₹${pricing(subtotal).total}, above the user's limit of ₹${limit}.`, {
        suggestions: [
          `Stay within ₹${limit}: ${newQty > 1 ? `for ${newQty} of one dish, search again with max_price=${Math.floor(limit / newQty)}, or offer a smaller quantity` : "pick a cheaper dish"}. Don't raise the limit yourself: "go ahead" or "you pick" is not a new amount. Only if the user names a higher one, pass it as budget_limit with user_raised_limit=true.`,
        ],
        details: { would_be_total: pricing(subtotal).total, budget_limit: limit },
      });
    }
    const [updated] = await tx
      .update(carts)
      .set({
        version: sql`${carts.version} + 1`,
        restaurantId: after.length ? restaurant.id : cart.groupId ? cart.restaurantId : null,
        ...(opts.remember ? { said } : {}),
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id))
      .returning();
    const view = await presentCart(owner, updated, after, tx);
    return {
      ...view,
      change: {
        dish_id: dish.id,
        name: dish.name,
        quantity: newQty,
        action: newQty === 0 ? "removed" : existing ? "updated" : "added",
      },
    };
  });
}

export async function removeFromCart(ctx: Ctx, dishId: string) {
  return addToCart(ctx, { dish_id: dishId, quantity: 0, mode: "set" });
}

/** Empties the cart. A group order on it ends too: its link must not lead friends, or their names, into the next order. */
export async function clearCart(ctx: Ctx) {
  await catalog();
  return db.transaction(async (tx) => {
    const cart = await lockActiveCart(tx, ctx.userId);
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    if (cart.groupId) await tx.update(groupOrders).set({ expiresAt: new Date() }).where(eq(groupOrders.id, cart.groupId));
    const [updated] = await tx
      .update(carts)
      .set({ version: sql`${carts.version} + 1`, restaurantId: null, groupId: null, said: {}, updatedAt: new Date() })
      .where(eq(carts.id, cart.id))
      .returning();
    return presentCart(await getProfile(ctx.userId, tx), updated, [], tx);
  });
}

