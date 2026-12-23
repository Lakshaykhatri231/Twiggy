import { expect, it } from "vitest";
import { addToCart, clearCart } from "@/server/domain/cart";
import { catalog } from "@/server/domain/catalog";
import { joinGroup, memberAddItem, startGroup } from "@/server/domain/groups";
import { placeOrder, previewOrder } from "@/server/domain/orders";
import { makeUser } from "../helpers";

/**
 * A step inside a transaction that asks the pool for a second connection waits for the others to finish, and they
 * wait for it: with 5 connections, 5 people at once all froze for 10 seconds and failed. More people than connections here.
 */
it("12 people can fill a group cart, order and clear a cart at the same moment", async () => {
  const snap = await catalog();
  const dish = snap.dishes.find((d) => d.vegType === "veg" && snap.restaurantById.get(d.restaurantId)!.city === "Bengaluru" && snap.restaurantById.get(d.restaurantId)!.isOpen && d.price < 300)!;
  const people = [];
  for (let i = 0; i < 12; i++) {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(u, { dish_id: dish.id });
    const { group } = await startGroup(u.userId);
    people.push({ u, group, member: (await joinGroup(group, { name: "Kirti", diet: "veg", allergens: [] })).member });
  }
  const t0 = Date.now();
  await Promise.all(people.map((p) => memberAddItem(p.group, p.member, { dish_id: dish.id })));
  const bills = await Promise.all(people.map((p) => previewOrder(p.u)));
  const orders = await Promise.all(people.map((p, i) => placeOrder(p.u, { confirmation_id: bills[i].confirmation_id, confirm_high_value: true })));
  expect(new Set(orders.map((o) => o.order_id)).size).toBe(12);
  await Promise.all(people.map((p) => addToCart(p.u, { dish_id: dish.id })));
  expect((await Promise.all(people.map((p) => clearCart(p.u)))).every((c) => c.empty)).toBe(true);
  expect(Date.now() - t0).toBeLessThan(5_000);
}, 30_000);
