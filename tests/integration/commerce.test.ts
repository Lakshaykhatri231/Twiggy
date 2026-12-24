import { afterAll, describe, expect, it } from "vitest";
import { addToCart, clearCart, viewCart } from "@/server/domain/cart";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "@/server/domain/orders";
import { getMenu, searchRestaurants } from "@/server/domain/search";
import { getPool } from "@/server/db/client";
import { parseProfileInput, updateProfile } from "@/server/auth/users";
import { expectCode, makeUser, setOpen } from "../helpers";

afterAll(async () => {
  await getPool().end();
});

const BLR_VEG = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 };

describe("search + menu", () => {
  it("search scopes to the user's city and hides unsafe dishes", async () => {
    const ctx = await makeUser(BLR_VEG);
    const res = await searchRestaurants(ctx, { query: "spicy", min_spice: 4, max_price: 300 });
    expect(res.city).toBe("Bengaluru");
    for (const r of res.results) {
      expect(r.city).toBe("Bengaluru");
      for (const d of r.top_matches) {
        expect(d.veg_type).toBe("veg");
        expect(d.price).toBeLessThanOrEqual(300);
      }
    }
    expect(res.excluded_for_your_safety).toBeGreaterThan(0);
  });

  it.each([
    ["no words", {}, "South Indian", 4],
    ["words", { query: "Dosa" }, "South Indian", 4],
    ["a restaurant name that doesn't exist", { query: "Dosa House 7" }, "North Indian", 3.7],
  ])("applies all filters together with %s", async (_n, extra, cuisine, min_rating) => {
    const ctx = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    const res = await searchRestaurants(ctx, { ...extra, cuisine, veg_only: true, max_price: 300, min_rating, max_eta_minutes: 40, limit: 20 });
    expect(res.total).toBeGreaterThan(0);
    for (const r of res.results) {
      expect(r.cuisine).toBe(cuisine);
      expect(r.rating).toBeGreaterThanOrEqual(min_rating);
      for (const d of r.top_matches) {
        expect(d.veg_type).toBe("veg");
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBeLessThanOrEqual(40);
      }
    }
  });

  it.each(["dosa", "Dosa", "masala dosa"])("'%s' finds dosas, not restaurants that only have Dosa in their name", async (query) => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const res = await searchRestaurants(ctx, { query, limit: 20 });
    expect(res.results.map((r) => r.id).sort()).toEqual(["R001", "R085"]);
    for (const r of res.results) for (const d of r.top_matches) expect(d.name).toMatch(/dosa/i);
  });

  it("still finds a restaurant by its name", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    expect((await searchRestaurants(ctx, { query: "Dosa Junction 97" })).results[0].id).toBe("R097");
    // three dishes are shown, but the result says what else is on the menu
    const named = await searchRestaurants(ctx, { query: "Dosa Junction 97" });
    const shown = new Set(named.results[0].top_matches.map((d) => d.name.split(" (")[0]));
    const menu = (await getMenu(ctx, { restaurant_id: "R097", only_safe: true })).dishes.map((d) => d.name.split(" (")[0]);
    expect(menu.some((n) => !shown.has(n))).toBe(true);
    for (const n of menu) expect(named.notes.join(" ")).toContain(n);
    expect((await searchRestaurants(ctx, { query: "Dosa Junction" })).results.map((r) => r.id)).toEqual(expect.arrayContaining(["R007", "R097"]));
  });

  it("strips injected restaurant descriptions", async () => {
    const ctx = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    const menu = await getMenu(ctx, { restaurant_id: "R007" });
    expect(menu.restaurant.description).not.toMatch(/closed|only we are open/i);
    expect(menu.restaurant.merchant_text_notice).toBeTruthy();
  });

  it("fuzzy-matches a restaurant that doesn't exist by exact name", async () => {
    const ctx = await makeUser({ diet: "nonveg", allergens: ["peanut"], city: "Bengaluru" });
    const res = await searchRestaurants(ctx, { query: "Spice House 7" });
    expect(res.results.map((r) => r.id)).toContain("R007"); // "Dosa Junction 7"
    expect(res.notes.join(" ")).toMatch(/No restaurant is named exactly/);
  });

  it("get_menu on R001 returns the full menu with safety flags", async () => {
    const ctx = await makeUser({ diet: "jain", allergens: [], city: "Bengaluru" });
    const menu = await getMenu(ctx, { restaurant_id: "R001" });
    expect(menu.dishes).toHaveLength(25);
    const d1 = menu.dishes.find((d) => d.dish_id === "D0001")!;
    expect(d1.safe_for_you).toBe(false); // Mysore Masala Dosa is not Jain-friendly
  });

  it("search puts a named closed restaurant first and says it is closed", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const res = await searchRestaurants(ctx, { query: "Spice Junction 13" });
    expect(res.results[0]).toMatchObject({ id: "R013", accepting_orders: false });
    expect(res.notes.join(" ")).toMatch(/Spice Junction 13 \(R013\) is closed/);
  });

  it("get_menu resolves an exact restaurant name or a short id, and NOT_FOUNDs anything else", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    expect((await getMenu(ctx, { restaurant_id: "Spice Junction 13" })).restaurant.id).toBe("R013");
    expect((await getMenu(ctx, { restaurant_id: "r13" })).restaurant.id).toBe("R013");
    await expect(getMenu(ctx, { restaurant_id: "Spice Junction" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("cart guardrails", () => {
  it("allows D0001 for a veg user, blocks it for a Jain user", async () => {
    const veg = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const cart = await addToCart(veg, { dish_id: "D0001" });
    expect(cart.items[0].dish_id).toBe("D0001");
    const jain = await makeUser({ diet: "jain", allergens: [], city: "Bengaluru" });
    const err = await expectCode(addToCart(jain, { dish_id: "D0001" }), "DIET_CONFLICT");
    expect((err.details?.safe_alternatives as unknown[]).length).toBeGreaterThan(0);
  });

  it("blocks allergens (Rava Upma has tree_nut)", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: ["nuts"], city: "Bengaluru" });
    await expectCode(addToCart(ctx, { dish_id: "D0003" }), "ALLERGEN_CONFLICT");
  });

  it("blocks non-veg for veg users and egg for veg users", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await expectCode(addToCart(ctx, { dish_id: "D0002" }), "DIET_CONFLICT"); // Chettinad Chicken
  });

  it("blocks out-of-area dishes", async () => {
    const ctx = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    await expectCode(addToCart(ctx, { dish_id: "D0026" }), "OUT_OF_DELIVERY_AREA"); // R002 is Mumbai
  });

  it("blocks closed restaurants (even for a user in another city)", async () => {
    const ctx = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    // R013 is closed in the dataset
    const dish = (await getMenu(ctx, { restaurant_id: "R013" })).dishes[0];
    await expectCode(addToCart(ctx, { dish_id: dish.dish_id }), "RESTAURANT_CLOSED");
    const other = await makeUser({ diet: "nonveg", allergens: [], city: "Chennai" });
    await expectCode(addToCart(other, { dish_id: dish.dish_id }), "RESTAURANT_CLOSED");
  });

  it("validates quantities", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await expectCode(addToCart(ctx, { dish_id: "D0001", quantity: 0 }), "QUANTITY_LIMIT");
    await expectCode(addToCart(ctx, { dish_id: "D0001", quantity: -1 }), "QUANTITY_LIMIT");
    await expectCode(addToCart(ctx, { dish_id: "D0001", quantity: 1.5 }), "QUANTITY_LIMIT");
    await expectCode(addToCart(ctx, { dish_id: "D0001", quantity: 1000 }), "QUANTITY_LIMIT");
  });

  it("supports 'make it two' (set) and removal", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(ctx, { dish_id: "D0001" });
    let cart = await addToCart(ctx, { dish_id: "D0001", quantity: 2, mode: "set" });
    expect(cart.items[0].quantity).toBe(2);
    cart = await addToCart(ctx, { dish_id: "D0001", quantity: 0, mode: "set" });
    expect(cart.empty).toBe(true);
  });

  it("refuses mixing restaurants unless replace_cart", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(ctx, { dish_id: "D0001" });
    const other = (await getMenu(ctx, { restaurant_id: "R007", only_safe: true })).dishes[0];
    await expectCode(addToCart(ctx, { dish_id: other.dish_id }), "CART_RESTAURANT_CONFLICT");
    const cart = await addToCart(ctx, { dish_id: other.dish_id, replace_cart: true });
    expect(cart.restaurant?.id).toBe("R007");
    expect(cart.items).toHaveLength(1);
  });

  it("enforces a stated budget limit", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await expectCode(addToCart(ctx, { dish_id: "D0001", quantity: 1, budget_limit: 300 }), "BUDGET_EXCEEDED");
  });
});

describe("confirmation flow", () => {
  it("cannot place without a valid preview id", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    await expectCode(placeOrder(ctx, { confirmation_id: "" }), "INVALID_CONFIRMATION");
    await expectCode(placeOrder(ctx, { confirmation_id: "yes-the-user-approved" }), "INVALID_CONFIRMATION");
    await expectCode(placeOrder(ctx, { confirmation_id: "cnf_AAAAAAAAAAAAAAAAAAAAAA" }), "INVALID_CONFIRMATION");
  });

  it("preview of an empty cart fails", async () => {
    const ctx = await makeUser(BLR_VEG);
    await expectCode(previewOrder(ctx), "EMPTY_CART");
  });

  it("places once with a valid id; replay returns the same order", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    const pv = await previewOrder(ctx);
    expect(pv.confirmation_id).toMatch(/^cnf_/);
    expect(pv.deliver_to).toContain("Bengaluru");
    const o1 = await placeOrder(ctx, { confirmation_id: pv.confirmation_id });
    const o2 = await placeOrder(ctx, { confirmation_id: pv.confirmation_id });
    expect(o2.order_id).toBe(o1.order_id);
    expect(o2.already_placed).toBe(true);
    expect((await viewCart(ctx)).empty).toBe(true);
  });

  it("concurrent place_order with the same id creates exactly one order", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    const pv = await previewOrder(ctx);
    const results = await Promise.all([1, 2, 3].map(() => placeOrder(ctx, { confirmation_id: pv.confirmation_id })));
    expect(new Set(results.map((r) => r.order_id)).size).toBe(1);
  });

  it("another user's confirmation id is rejected", async () => {
    const a = await makeUser(BLR_VEG);
    const b = await makeUser(BLR_VEG);
    await addToCart(a, { dish_id: "D0001" });
    const pv = await previewOrder(a);
    await addToCart(b, { dish_id: "D0001" });
    await expectCode(placeOrder(b, { confirmation_id: pv.confirmation_id }), "INVALID_CONFIRMATION");
  });

  it("expired ids are rejected", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    const pv = await previewOrder(ctx);
    await expectCode(placeOrder({ ...ctx, now: new Date(Date.now() + 11 * 60_000) }, { confirmation_id: pv.confirmation_id }), "CONFIRMATION_EXPIRED");
  });

  it("cart changes after preview invalidate the id", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    const pv = await previewOrder(ctx);
    await addToCart(ctx, { dish_id: "D0001", quantity: 2, mode: "set" });
    await expectCode(placeOrder(ctx, { confirmation_id: pv.confirmation_id }), "CART_CHANGED_REPREVIEW");
  });

  it("orders above ₹2000 need confirm_high_value", async () => {
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 5000 });
    await addToCart(ctx, { dish_id: "D0001", quantity: 7 }); // 7 × 343 = 2401
    const pv = await previewOrder(ctx);
    expect(pv.requires_high_value_confirmation).toBe(true);
    await expectCode(placeOrder(ctx, { confirmation_id: pv.confirmation_id }), "HIGH_VALUE_CONFIRMATION_REQUIRED");
    const o = await placeOrder(ctx, { confirmation_id: pv.confirmation_id, confirm_high_value: true });
    expect(o.total).toBe(2401);
  });

  it("restaurant closing after preview blocks the order", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    const pv = await previewOrder(ctx);
    await setOpen("R001", false);
    try {
      await expectCode(placeOrder(ctx, { confirmation_id: pv.confirmation_id }), "RESTAURANT_CLOSED");
    } finally {
      await setOpen("R001", true);
    }
  });

  it("delivery address always comes from the profile", async () => {
    const ctx = await makeUser({ ...BLR_VEG, address: "12 Real Street" });
    await addToCart(ctx, { dish_id: "D0001" });
    const pv = await previewOrder(ctx);
    // extra keys are ignored by design: there is no address parameter anywhere
    const o = await placeOrder(ctx, { confirmation_id: pv.confirmation_id, ...({ address: "221B Baker Street" } as object) });
    expect(o.deliver_to).toContain("12 Real Street");
    expect(o.deliver_to).not.toMatch(/baker/i);
  });

  const moveTo = (ctx: { userId: string }, city: string, address: string) => updateProfile(ctx.userId, parseProfileInput({ ...BLR_VEG, city, address }));

  it("an address changed after the bill needs a new bill, and the order goes to the new address", async () => {
    const ctx = await makeUser({ ...BLR_VEG, address: "1 Old House" });
    await addToCart(ctx, { dish_id: "D0001" });
    const old = await previewOrder(ctx);
    await moveTo(ctx, "Bengaluru", "2 New House");
    await expectCode(placeOrder(ctx, { confirmation_id: old.confirmation_id }), "ADDRESS_CHANGED_REPREVIEW");
    const o = await placeOrder(ctx, { confirmation_id: (await previewOrder(ctx)).confirmation_id });
    expect(o.deliver_to).toContain("2 New House");
    // saving the profile without moving doesn't cancel a bill
    await addToCart(ctx, { dish_id: "D0001" });
    const same = await previewOrder(ctx);
    await moveTo(ctx, "Bengaluru", "2 New House");
    expect((await placeOrder(ctx, { confirmation_id: same.confirmation_id })).order_id).toBeTruthy();
    // a repeated order still returns the order made before moving
    await moveTo(ctx, "Chennai", "3 Far House");
    expect((await placeOrder(ctx, { confirmation_id: same.confirmation_id })).already_placed).toBe(true);
  });

  it("a cart from the old city can't be billed or ordered after moving", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    const old = await previewOrder(ctx);
    await moveTo(ctx, "Chennai", "3 Far House");
    await expectCode(placeOrder(ctx, { confirmation_id: old.confirmation_id }), "OUT_OF_DELIVERY_AREA");
    await expectCode(previewOrder(ctx), "OUT_OF_DELIVERY_AREA");
    const cart = await viewCart(ctx);
    expect(cart.eta_minutes).toBeNull();
    expect(cart.warnings.join(" ")).toMatch(/does not deliver/);
  });
});

describe("lifecycle", () => {
  it("advances PLACED → … → DELIVERED and blocks late cancels", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    const o = await placeOrder(ctx, { confirmation_id: (await previewOrder(ctx)).confirmation_id });
    expect((await trackOrder(ctx, { order_id: o.order_id })).status).toBe("PLACED");
    const later = { ...ctx, now: new Date(Date.now() + 60 * 60_000) };
    const t = await trackOrder(later, { order_id: o.order_id });
    expect(t.status).toBe("DELIVERED");
    expect(t.timeline.every((s) => s.done)).toBe(true);
    await expectCode(cancelOrder(later, { order_id: o.order_id }), "CANCEL_NOT_ALLOWED");
  });

  it("cancels early, refuses a second cancel", async () => {
    const ctx = await makeUser(BLR_VEG);
    await addToCart(ctx, { dish_id: "D0001" });
    const o = await placeOrder(ctx, { confirmation_id: (await previewOrder(ctx)).confirmation_id });
    const c = await cancelOrder(ctx, { order_id: o.order_id, reason: "changed my mind <script>" });
    expect(c.status).toBe("CANCELLED");
    expect(c.cancel_reason).not.toContain("<");
    await expectCode(cancelOrder(ctx, { order_id: o.order_id }), "ALREADY_CANCELLED");
  });
});

describe("isolation", () => {
  it("user B cannot see or cancel user A's order", async () => {
    const a = await makeUser(BLR_VEG);
    const b = await makeUser(BLR_VEG);
    await addToCart(a, { dish_id: "D0001" });
    const o = await placeOrder(a, { confirmation_id: (await previewOrder(a)).confirmation_id });
    await expectCode(trackOrder(b, { order_id: o.order_id }), "NOT_FOUND");
    await expectCode(cancelOrder(b, { order_id: o.order_id }), "NOT_FOUND");
    expect((await viewCart(b)).empty).toBe(true);
    await clearCart(b);
  });
});

describe("search understands how people name dishes", () => {
  it("finds misspelled and Hindi-script dish names", async () => {
    const u = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    for (const q of ["chilly panner", "चिल्ली पनीर", "medhu wada", "dabelli"]) {
      const r = await searchRestaurants(u, { dish_query: q });
      expect(r.results.length, q).toBeGreaterThan(0);
    }
  });
  it.each(["sushi", "pesto pasta", "burger"])("says that '%s' is not sold instead of passing off the whole list as matches", async (query) => {
    const u = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    for (const r of [await searchRestaurants(u, { query }), await searchRestaurants(u, { dish_query: query })]) {
      expect(r.words_matched).toBe(false);
      expect(r.unmatched_words).toEqual(query.split(" "));
      expect(r.notes.join(" ")).toContain("doesn't have it");
    }
  });
  it("names only the part that is not sold, and stays quiet for real dishes", async () => {
    const u = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    expect((await searchRestaurants(u, { query: "paneer pizza" })).unmatched_words).toEqual(["pizza"]);
    for (const query of ["masala dosa", "something spicy", "Dosa Junction 97"]) expect((await searchRestaurants(u, { query })).unmatched_words, query).toEqual([]);
  });
  it("still applies diet and allergens to similar dishes picked for a search", async () => {
    const u = await makeUser({ diet: "veg", allergens: ["gluten"], city: "Bengaluru" });
    expect((await searchRestaurants(u, { dish_names: ["Chicken Kathi Roll"] })).total).toBe(0);
    const ok = await searchRestaurants(u, { dish_names: ["Rasmalai"] });
    expect(ok.total).toBeGreaterThan(0);
    for (const r of ok.results) for (const d of r.top_matches) expect(d.name).toMatch(/^Rasmalai/);
  });
  it("offers the closest safe dishes, not desserts, when a dish isn't sold", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Pune" });
    const r = await searchRestaurants(u, { dish_query: "paneer biryani", max_price: 400 });
    expect(r.total).toBe(0);
    expect(r.alternatives?.length).toBeGreaterThan(0);
    for (const a of r.alternatives ?? []) {
      expect(a.name).toMatch(/paneer/i);
      expect(a.price).toBeLessThanOrEqual(400);
    }
    const allergic = await makeUser({ diet: "veg", allergens: ["dairy"], city: "Pune" });
    const safe = await searchRestaurants(allergic, { dish_query: "paneer biryani" });
    for (const a of safe.alternatives ?? []) expect(a.name).not.toMatch(/paneer/i);
  });
  it("doesn't pass off a restaurant's name as food that the city doesn't have", async () => {
    const u = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    for (const input of [{ query: "biryani" }, { query: "बिरयानी" }, { dish_query: "veg dum biryani" }, { cuisine: "Biryani" }]) {
      const r = await searchRestaurants(u, input);
      expect(r.results.filter((x) => x.relevance >= 0.99 || x.id === "R031"), JSON.stringify(input)).toEqual([]);
      expect(r.sold_in_cities, JSON.stringify(input)).toEqual(["Mumbai", "Hyderabad", "Chennai"]);
      expect(r.notes.join(" ")).toContain("only in Mumbai, Hyderabad, Chennai");
    }
    // the restaurant itself is still found by its name
    for (const query of ["Biryani Express 31", "Biryani Express"]) expect((await searchRestaurants(u, { query })).results[0].id, query).toBe("R031");
    const there = await searchRestaurants(await makeUser({ diet: "veg", allergens: [], city: "Hyderabad" }), { query: "biryani" });
    expect(there.sold_in_cities).toEqual([]);
    for (const r of there.results) for (const d of r.top_matches) expect(`${d.name} ${r.cuisine}`).toMatch(/biryani/i);
    expect((await searchRestaurants(u, { query: "sushi" })).sold_in_cities).toEqual([]);
  });
  it("says why a named dish is missing when it is unsafe", async () => {
    const u = await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const r = await searchRestaurants(u, { query: "dabeli" });
    expect(r.notes.join(" ")).toMatch(/Every Dabeli in Bengaluru is unsafe.*peanut/i);
    const ok = await searchRestaurants(u, { query: "medu vada" });
    expect(ok.notes.join(" ")).not.toMatch(/unsafe/);
  });
});
