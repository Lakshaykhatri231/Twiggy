import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { carts } from "@/server/db/schema";
import { addToCart, clearCart, viewCart } from "@/server/domain/cart";
import { catalog, type DishRow } from "@/server/domain/catalog";
import { cancelOrder, placeOrder, previewOrder } from "@/server/domain/orders";
import { getMenu, searchRestaurants } from "@/server/domain/search";
import { expectCode, makeUser } from "../helpers";

/** What an outside app says once holds for the whole order. */
const app = { remember: true } as const;
let nuts: DishRow, plain: DishRow, meat: DishRow, elsewhere: DishRow, nutsElsewhere: DishRow;

beforeAll(async () => {
  const snap = await catalog();
  const open = snap.restaurants.filter((r) => r.city === "Bengaluru" && r.isOpen).map((r) => snap.dishesByRestaurant.get(r.id)!);
  const isNut = (d: DishRow) => d.allergens.includes("peanut");
  const at = open.find((ds) => ds.some(isNut) && ds.some((d) => d.vegType === "veg" && !d.allergens.length) && ds.some((d) => d.vegType === "nonveg" && !isNut(d)))!;
  nuts = at.find(isNut)!;
  plain = at.find((d) => d.vegType === "veg" && !d.allergens.length)!;
  meat = at.find((d) => d.vegType === "nonveg" && !isNut(d))!;
  const other = open.find((ds) => ds !== at && ds.some(isNut) && ds.some((d) => !d.allergens.length))!;
  nutsElsewhere = other.find(isNut)!;
  elsewhere = other.find((d) => !d.allergens.length)!;
});
const ctxFor = async () => ({ userId: (await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" })).userId });

describe("a limit given once survives every swap", () => {
  it("removing the only dish keeps the allergy, the diet and the budget", async () => {
    const ctx = await ctxFor();
    await addToCart(ctx, { dish_id: plain.id, budget_limit: plain.price + 60 }, { ...app, extra: { allergens: ["peanut"], diet: "veg" } });
    await addToCart(ctx, { dish_id: plain.id, mode: "set", quantity: 0 }, app);
    await expectCode(addToCart(ctx, { dish_id: nuts.id }, app), "ALLERGEN_CONFLICT");
    await expectCode(addToCart(ctx, { dish_id: meat.id }, app), "DIET_CONFLICT");
    await expectCode(addToCart(ctx, { dish_id: plain.id, quantity: 5 }, app), "BUDGET_EXCEEDED");
    await addToCart(ctx, { dish_id: plain.id }, app);
  });
  it("replace_cart keeps them too", async () => {
    const ctx = await ctxFor();
    await addToCart(ctx, { dish_id: plain.id }, { ...app, extra: { allergens: ["peanut"] } });
    await expectCode(addToCart(ctx, { dish_id: nutsElsewhere.id, replace_cart: true }, app), "ALLERGEN_CONFLICT");
    await addToCart(ctx, { dish_id: elsewhere.id, replace_cart: true }, app);
  });
  it("a refused add still remembers what was said with it", async () => {
    const ctx = await ctxFor();
    await expectCode(addToCart(ctx, { dish_id: nuts.id }, { ...app, extra: { allergens: ["peanut"] } }), "ALLERGEN_CONFLICT");
    await expectCode(addToCart(ctx, { dish_id: nuts.id }, app), "ALLERGEN_CONFLICT");
    await expectCode(addToCart(ctx, { dish_id: plain.id, budget_limit: 20 }, app), "BUDGET_EXCEEDED");
    await expectCode(addToCart(ctx, { dish_id: plain.id }, app), "BUDGET_EXCEEDED");
    // the app can't raise it alone, and the old limit stays
    await expectCode(addToCart(ctx, { dish_id: plain.id, budget_limit: 2000 }, app), "BUDGET_EXCEEDED");
    await expectCode(addToCart(ctx, { dish_id: plain.id }, app), "BUDGET_EXCEEDED");
    await addToCart(ctx, { dish_id: plain.id, budget_limit: 2000, user_raised_limit: true }, app);
    await expectCode(previewOrder(ctx, { ...app, budget_limit: 3000 }), "BUDGET_EXCEEDED");
    await previewOrder(ctx, { ...app, budget_limit: 1900 }); // a lower one needs nothing
  });
  it("clear_cart, an order, or an empty cart left for hours starts fresh", async () => {
    const ctx = await ctxFor();
    const said = { ...app, extra: { allergens: ["peanut" as const] } };
    await addToCart(ctx, { dish_id: plain.id }, said);
    await clearCart(ctx);
    await addToCart(ctx, { dish_id: nuts.id }, app);
    await clearCart(ctx);
    await addToCart(ctx, { dish_id: plain.id }, said);
    await placeOrder(ctx, { confirmation_id: (await previewOrder(ctx, app)).confirmation_id }, app);
    await addToCart(ctx, { dish_id: nuts.id }, app);
    await clearCart(ctx);
    await addToCart(ctx, { dish_id: plain.id }, said);
    await addToCart(ctx, { dish_id: plain.id, mode: "set", quantity: 0 }, app);
    await db.update(carts).set({ updatedAt: new Date(Date.now() - 3 * 3600_000) }).where(eq(carts.userId, ctx.userId));
    await addToCart(ctx, { dish_id: nuts.id }, app);
  });
  it("an older bill can't order meat after a veg preview was refused", async () => {
    const ctx = await ctxFor();
    await addToCart(ctx, { dish_id: meat.id }, app);
    const bill = await previewOrder(ctx, app);
    await expectCode(previewOrder(ctx, { ...app, extra: { diet: "veg" } }), "DIET_CONFLICT");
    await expectCode(placeOrder(ctx, { confirmation_id: bill.confirmation_id }, app), "DIET_CONFLICT");
    expect((await viewCart(ctx)).warnings.join(" ")).toContain("not safe for this user");
  });
  it("two bills at once keep both allergies", async () => {
    const ctx = await ctxFor();
    await addToCart(ctx, { dish_id: plain.id }, app);
    await Promise.all([previewOrder(ctx, { ...app, extra: { allergens: ["peanut"] } }), previewOrder(ctx, { ...app, extra: { allergens: ["sesame"] } }), previewOrder(ctx, { ...app, extra: { allergens: ["corn"] } })]);
    const [cart] = await db.select().from(carts).where(eq(carts.userId, ctx.userId));
    expect(cart.said.allergens).toEqual(["corn", "peanut", "sesame"]);
  });
  it("lets an expensive cart shrink towards the limit, and never grow past it", async () => {
    const ctx = await ctxFor();
    await addToCart(ctx, { dish_id: plain.id, quantity: 6 }, app);
    const limit = plain.price + 60;
    const four = await addToCart(ctx, { dish_id: plain.id, mode: "set", quantity: 4, budget_limit: limit }, app);
    expect(four.warnings.join(" ")).toContain(`above the ₹${limit} limit`);
    await expectCode(previewOrder(ctx, app), "BUDGET_EXCEEDED");
    await expectCode(addToCart(ctx, { dish_id: plain.id, mode: "set", quantity: 5 }, app), "BUDGET_EXCEEDED");
    await addToCart(ctx, { dish_id: plain.id, mode: "set", quantity: 1 }, app);
    await previewOrder(ctx, app);
  });
  it("tells every loser of a double cancel that it is cancelled", async () => {
    const ctx = await ctxFor();
    await addToCart(ctx, { dish_id: plain.id }, app);
    const { order_id } = await placeOrder(ctx, { confirmation_id: (await previewOrder(ctx, app)).confirmation_id }, app);
    const all = await Promise.allSettled([1, 2, 3, 4].map(() => cancelOrder(ctx, { order_id })));
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of all) if (r.status === "rejected") expect(r.reason.code).toBe("ALREADY_CANCELLED");
  });
});

describe("a whole sentence in the search box", () => {
  const search = async (query: string, more = {}) => searchRestaurants(await ctxFor(), { query, limit: 20, ...more });
  const found = (s: Awaited<ReturnType<typeof search>>) => s.results.flatMap((r) => r.top_matches);

  it("gluten free finds food without gluten, and doesn't blame other cities", async () => {
    for (const q of ["gluten free", "jain gluten free", "gluten free dessert"]) {
      const s = await search(q);
      expect(found(s).length, q).toBeGreaterThan(0);
      expect(s.applied_constraints.allergens_excluded, q).toContain("gluten");
      expect(s.notes.join(" "), q).not.toContain("only in");
      expect(found(s).some((d) => d.name.startsWith("Fish Fry")), q).toBe(false);
    }
  });
  it("no peanuts, vegetarian and not too spicy narrow the search", async () => {
    expect(found(await search("no peanuts dessert")).some((d) => /peanut/i.test(d.name))).toBe(false);
    expect(found(await search("vegetarian dinner")).every((d) => d.veg_type === "veg")).toBe(true);
    expect(found(await search("something not too spicy")).every((d) => d.spice_level <= 2)).toBe(true);
    expect(found(await search("spicy")).every((d) => d.spice_level >= 3)).toBe(true);
    expect(found(await search("nonveg")).every((d) => d.veg_type === "nonveg")).toBe(true);
  });
  it("a quantity is not a restaurant's number", async () => {
    for (const q of ["masala dosa for 2", "2 masala dosa", "masala dosa 2", "2 plates masala dosa"]) {
      const s = await search(q);
      expect(found(s).length, q).toBeGreaterThan(0);
      expect(found(s).every((d) => /masala dosa/i.test(d.name)), q).toBe(true);
      expect(s.notes.join(" "), q).not.toContain("named exactly");
    }
    expect((await search("Urban Junction 109")).results[0].id).toBe("R109");
    expect((await search("R109")).results[0].id).toBe("R109");
    expect((await search("Junction 109")).results[0].id).toBe("R109");
  });
  it("sort shows the cheapest and the fastest dish of each place", async () => {
    const snap = await catalog();
    const s = await search("", { query: undefined, sort: "price", include_closed: false });
    for (const r of s.results) expect(r.top_matches[0].price).toBe(Math.min(...snap.dishesByRestaurant.get(r.id)!.map((d) => d.price)));
    const e = await search("", { query: undefined, sort: "eta", include_closed: false });
    for (const r of e.results) expect(r.top_matches[0].eta_minutes).toBe(r.eta_minutes);
  });
  it("the menu reads the same words", async () => {
    const m = await getMenu(await ctxFor(), { restaurant_id: "R109", query: "no peanuts", only_safe: true });
    expect(m.dishes.length).toBeGreaterThan(0);
    expect(m.dishes.every((d) => !d.allergens.includes("peanut"))).toBe(true);
  });
});
