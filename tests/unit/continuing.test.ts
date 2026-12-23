import { describe, expect, it } from "vitest";
import { asksToClear, cartIsNew, cartMenu, headsUp } from "@/server/agent/continuing";
import { needsClarification } from "@/server/agent/constraints";
import { clearCartGate } from "@/server/agent/gates";
import type { Allergen } from "@/server/domain/allergens";
import type { DishRow } from "@/server/domain/catalog";
import { initialState } from "@/server/agent/state";

const cart = { empty: false, cart_id: "c1", restaurant: { name: "Masala Kitchen 17" }, item_count: 2, total: 1450 };

describe("carrying on with an order made outside the chat", () => {
  it("is announced once per cart, and never for an empty one", () => {
    expect(cartIsNew(initialState(), cart)).toBe(true);
    expect(cartIsNew({ ...initialState(), cartSeen: { id: "c1", version: 1 } }, cart)).toBe(false);
    expect(cartIsNew({ ...initialState(), cartSeen: { id: "older", version: 9 } }, cart)).toBe(true);
    expect(cartIsNew(initialState(), { ...cart, empty: true })).toBe(false);
  });
  it("says the restaurant, count and total in each language", () => {
    expect(headsUp(cart, "act", "en")).toBe("Continuing your Masala Kitchen 17 order (2 items, ₹1,450).");
    expect(headsUp({ ...cart, item_count: 1 }, "look", "en")).toBe("Your Masala Kitchen 17 order (1 item, ₹1,450) is still in your cart.");
    expect(headsUp(cart, "act", "hinglish")).not.toMatch(/[ऀ-ॿ]/);
    for (const l of ["hinglish", "hi"] as const) expect(headsUp(cart, "look", l)).toMatch(/Masala Kitchen 17.*2.*₹1,450/);
  });
  it.each(["start fresh", "start a new one", "Start over please", "clear my cart", "empty the cart", "I want a new order", "naya order", "cart khali kar do", "sab hata do", "कार्ट खाली करो", "नया ऑर्डर"])("%s: asks to clear", (t) => expect(asksToClear(t)).toBe(true));
  it.each(["add one lassi", "place it", "something fresh and light", "fresh lime soda", "ek dosa aur", "remove the raita", "show me biryani places", "new restaurants dikhao", "don't clear my cart", "cart khali mat karo", "if I start over, what happens?"])("%s: doesn't", (t) => expect(asksToClear(t)).toBe(false));
  it("with food in the cart, a first message without a food word is about that order", () => {
    for (const t of ["place it", "who hasn't added food yet?", "start fresh"]) {
      expect(needsClarification(t, { hasHistory: false, cartEmpty: false, hasPastOrders: false })).toBeNull();
    }
    expect(needsClarification("place it", { hasHistory: false, cartEmpty: true, hasPastOrders: false })).not.toBeNull();
  });
});

describe("cartMenu", () => {
  const dish = (id: string, baseName: string, allergens: string[] = [], vegType = "veg") => ({ id, name: `${baseName} (Large)`, baseName, price: 100, allergens, vegType, jainFriendly: false }) as unknown as DishRow;
  const menu = [dish("D1", "Vada Pav", ["peanut"]), dish("D2", "Pani Puri"), dish("D3", "Masala Dosa"), dish("D4", "Mysore Masala Dosa"), dish("D5", "Egg Roll", ["egg"], "egg")];
  const named = (t: string, allergens: Allergen[] = []) => cartMenu(menu, t, { diet: "veg", allergens }).named.map((d) => d.dish_id);
  it("finds the dish the user named, in any script", () => {
    expect(named("add one vada pav")).toEqual(["D1"]);
    expect(named("two pani puris please")).toEqual(["D2"]);
    expect(named("एक पानी पुरी भी डाल दो")).toEqual(["D2"]);
    expect(named("mysore masala dosa")).toEqual(["D4"]);
    expect(named("something sweet")).toEqual([]);
  });
  it("never hands over one that breaks the user's rules", () => {
    expect(named("add one vada pav", ["peanut"])).toEqual([]);
    expect(named("add an egg roll")).toEqual([]);
  });
});

describe("clearCartGate", () => {
  const at = (turn: number, clearAskedTurn?: number) => ({ ...initialState(), turn, clearAskedTurn });
  it("asks before ending a group order, and needs the yes in the next message", () => {
    expect(clearCartGate(at(1), true, true).allow).toBe(false); // "start fresh" is not yet a yes
    expect(clearCartGate(at(2, 1), true, true).allow).toBe(true);
    expect(clearCartGate(at(2, 1), true, false).allow).toBe(false); // "add a lassi"
    expect(clearCartGate(at(4, 1), true, true).allow).toBe(false); // an old question
  });
  it("doesn't ask for the user's own cart", () => expect(clearCartGate(at(1), false, false).allow).toBe(true));
});
