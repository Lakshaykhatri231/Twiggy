import { afterAll, describe, expect, it } from "vitest";
import { addToCart } from "@/server/domain/cart";
import { catalog } from "@/server/domain/catalog";
import { getUsual } from "@/server/domain/memory";
import { cancelOrder, placeOrder, previewOrder } from "@/server/domain/orders";
import { eq } from "drizzle-orm";
import { db, getPool } from "@/server/db/client";
import { orders } from "@/server/db/schema";
import { makeUser, setOpen } from "../helpers";

afterAll(async () => {
  await getPool().end();
});

const BLR = { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 };
type Ctx = { userId: string };

/** One order from a restaurant, with these dishes and quantities. */
async function order(ctx: Ctx, rid: string, dishes: [string, number][]) {
  const menu = (await catalog()).dishesByRestaurant.get(rid)!;
  for (const [name, quantity] of dishes) await addToCart(ctx, { dish_id: menu.find((d) => d.name.startsWith(name))!.id, quantity, replace_cart: true });
  const bill = await previewOrder(ctx);
  return placeOrder(ctx, { confirmation_id: bill.confirmation_id });
}

async function names(ctx: Ctx, restaurant?: string) {
  const u = await getUsual(ctx, { restaurant });
  return { at: u.usual?.restaurant.id ?? null, dishes: u.usual?.dishes.map((d) => d.name.split(" (")[0]) ?? [], u };
}

// R085 Sweet Corner 85 (South Indian), R109 Urban Junction 109 (street food)
describe("overall and restaurant usual", () => {
  it("overall usual comes from all orders, a restaurant's usual only from orders there", async () => {
    const ctx = await makeUser(BLR);
    await order(ctx, "R109", [["Pav Bhaji", 2]]);
    for (let i = 0; i < 3; i++) await order(ctx, "R085", [["Masala Dosa", 1]]);

    expect(await names(ctx)).toMatchObject({ at: "R085", dishes: ["Masala Dosa"] });
    for (const said of ["Urban Junction", "urban junction 109", "R109", "Urban Juction", "अर्बन जंक्शन"]) {
      const there = await names(ctx, said);
      expect(there, said).toMatchObject({ at: "R109", dishes: ["Pav Bhaji"] });
      expect(there.u.usual!.dishes[0].usual_quantity).toBe(2);
      expect(there.u.last_order!.restaurant.id).toBe("R109");
    }
  });

  it("never passes off another restaurant's usual", async () => {
    const ctx = await makeUser(BLR);
    await order(ctx, "R109", [["Pav Bhaji", 1]]);
    const never = await names(ctx, "Sweet Corner 85");
    expect(never.at).toBeNull();
    expect(never.u.suggestion).toMatch(/never ordered from Sweet Corner 85/);
    expect((await names(ctx, "Urban Junction 7")).at).toBeNull(); // the wrong number is another place
    const unknown = await names(ctx, "Urbn Junction"); // too short a word to guess at: Genie gets the real names and asks
    expect(unknown.at).toBeNull();
    expect(unknown.u.suggestion).toMatch(/ordered from: Urban Junction 109/);
    expect((await names(await makeUser(BLR), "Urban Junction")).u.has_history).toBe(false);
  });

  it("asks when the name fits two places they ordered from", async () => {
    const ctx = await makeUser({ ...BLR, diet: "nonveg" });
    const snap = await catalog();
    const two = ["R007", "R097"];
    for (const id of two) {
      await setOpen(id, true);
      await order(ctx, id, [[snap.dishesByRestaurant.get(id)![0].name, 1]]);
    }
    const u = await getUsual(ctx, { restaurant: "Dosa Junction" });
    expect(u.usual).toBeNull();
    expect("choices" in u && u.choices?.map((c) => c.id).sort()).toEqual(two);
    expect((await names(ctx, "Dosa Junction 97")).at).toBe("R097");
  });

  it("leaves out a one-time extra and cancelled orders", async () => {
    const ctx = await makeUser(BLR);
    for (let i = 0; i < 3; i++) await order(ctx, "R109", [["Pav Bhaji", 1]]);
    const other = (await catalog()).dishesByRestaurant.get("R109")!.find((d) => d.vegType === "veg" && !d.name.startsWith("Pav Bhaji"))!;
    await order(ctx, "R109", [["Pav Bhaji", 1], [other.name, 1]]);
    for (let i = 0; i < 5; i++) await cancelOrder(ctx, { order_id: (await order(ctx, "R085", [["Masala Dosa", 1]])).order_id });
    expect(await names(ctx)).toMatchObject({ at: "R109", dishes: ["Pav Bhaji"] });
  });

  it("checks today's allergens and whether the place is open", async () => {
    const ctx = await makeUser(BLR);
    await order(ctx, "R109", [["Pav Bhaji", 1]]);
    const allergens = (await catalog()).dishesByRestaurant.get("R109")!.find((d) => d.name.startsWith("Pav Bhaji"))!.allergens;
    const strict = await getUsual(ctx, { restaurant: "Urban Junction", extra: { allergens: allergens as never } });
    expect(strict.usual!.dishes[0].safe_for_you).toBe(false);
    expect(strict.suggestion).toMatch(/no longer fits/);
    await setOpen("R109", false);
    try {
      expect((await getUsual(ctx, { restaurant: "Urban Junction" })).suggestion).toMatch(/isn't taking orders/);
    } finally {
      await setOpen("R109", true);
    }
  });
});

describe("usual by time of day", () => {
  const at = (hour: number) => new Date(`2026-12-20T${String(hour).padStart(2, "0")}:00:00+05:30`);
  /** n orders placed at this hour (IST) on earlier days */
  async function habit(ctx: Ctx, n: number, hour: number, rid: string, dish: string) {
    for (let i = 0; i < n; i++) {
      const { order_id } = await order(ctx, rid, [[dish, 1]]);
      await db.update(orders).set({ placedAt: new Date(at(hour).getTime() - (i + 1) * 86_400_000) }).where(eq(orders.id, order_id));
    }
  }
  const pick = (u: Awaited<ReturnType<typeof getUsual>>) => [u.scope, u.usual?.restaurant.id ?? null];

  it("uses the habit at this time of day, and the overall usual when there is none", async () => {
    const ctx = await makeUser(BLR);
    await habit(ctx, 5, 9, "R085", "Masala Dosa");
    await habit(ctx, 3, 20, "R109", "Pav Bhaji");
    await habit(ctx, 1, 13, "R109", "Pav Bhaji");

    expect(pick(await getUsual({ ...ctx, now: at(9) }))).toEqual(["meal", "R085"]);
    const dinner = await getUsual({ ...ctx, now: at(21) });
    expect(pick(dinner)).toEqual(["meal", "R109"]);
    expect(dinner.suggestion).toMatch(/^Your usual dinner from Urban Junction 109: Pav Bhaji.*Counting all your orders, you get Masala Dosa.* from Sweet Corner 85 most/);
    const lunch = await getUsual({ ...ctx, now: at(13) }); // a single lunch is not a habit
    expect(pick(lunch)).toEqual(["overall", "R085"]);
    expect(lunch.suggestion).toMatch(/^Your overall usual from Sweet Corner 85/);
  });

  it("takes the meal the user named, whatever the time is now", async () => {
    const ctx = await makeUser(BLR);
    await habit(ctx, 5, 9, "R085", "Masala Dosa");
    await habit(ctx, 3, 20, "R109", "Pav Bhaji");
    await habit(ctx, 2, 13, "R109", "Pav Bhaji");
    const now = at(9);

    expect(pick(await getUsual({ ...ctx, now }, { meal: "dinner" }))).toEqual(["meal", "R109"]);
    expect(pick(await getUsual({ ...ctx, now: at(21) }, { meal: "any" }))[0]).toBe("overall");
    const latest = await order(ctx, "R085", [["Masala Dosa", 2]]); // the last order stays the last one, whichever meal is asked for
    expect((await getUsual({ ...ctx, now }, { meal: "dinner" })).last_order!.order_id).toBe(latest.order_id);
    const lunch = await getUsual({ ...ctx, now }, { meal: "lunch" });
    expect(lunch.usual).toBeNull(); // nothing to add by mistake: Genie says so and offers the overall one
    expect(lunch.overall_usual).toBeTruthy();
    expect(lunch.suggestion).toMatch(/^No usual lunch yet/);
  });

  it("combines a restaurant and a meal, and a restaurant alone counts every hour", async () => {
    const ctx = await makeUser(BLR);
    await habit(ctx, 3, 9, "R085", "Masala Dosa");
    await habit(ctx, 1, 20, "R109", "Pav Bhaji");
    const now = at(20);
    expect(pick(await getUsual({ ...ctx, now }, { restaurant: "Sweet Corner" }))).toEqual(["restaurant", "R085"]);
    expect(pick(await getUsual({ ...ctx, now }, { restaurant: "Sweet Corner", meal: "breakfast" }))).toEqual(["restaurant", "R085"]);
    const none = await getUsual({ ...ctx, now }, { restaurant: "Sweet Corner", meal: "dinner" });
    expect(none.usual).toBeNull();
    expect(none.overall_usual!.restaurant.id).toBe("R085"); // never another place's
  });

  it("does not let the time of day hide a closed place or an allergy", async () => {
    const ctx = await makeUser(BLR);
    await habit(ctx, 3, 20, "R109", "Pav Bhaji");
    await setOpen("R109", false);
    try {
      expect((await getUsual({ ...ctx, now: at(20) })).suggestion).toMatch(/usual dinner is from Urban Junction 109, which isn't taking orders/);
    } finally {
      await setOpen("R109", true);
    }
    const strict = await getUsual({ ...ctx, now: at(20) }, { extra: { diet: "jain", allergens: ["dairy"] } });
    expect(strict.usual!.dishes[0].safe_for_you).toBe(false);
    expect(strict.suggestion).toMatch(/no longer fits/);
  });
});
