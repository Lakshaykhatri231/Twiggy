import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractTurnConstraints, isPlainYes, namesMeal, needsClarification } from "@/server/agent/constraints";

describe("extractTurnConstraints", () => {
  it("parses the flagship request", () => {
    const c = extractTurnConstraints("order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian");
    expect(c).toMatchObject({ allergens: ["peanut"], diet: "veg", maxTotal: 300, maxEtaMinutes: 30, minSpice: 3 });
  });
  it("vegetarian dinner without dairy under 350", () => {
    expect(extractTurnConstraints("a vegetarian dinner without dairy under 350")).toMatchObject({ allergens: ["dairy"], diet: "veg", maxTotal: 350 });
  });
  it("allergy statements", () => {
    expect(extractTurnConstraints("chinese food, I am allergic to soy").allergens).toEqual(["soy"]);
    expect(extractTurnConstraints("jain food, gluten free")).toMatchObject({ allergens: ["gluten"], diet: "jain" });
    expect(extractTurnConstraints("no nuts and no milk please").allergens).toEqual(["dairy", "peanut", "tree_nut"]);
  });
  it("Hinglish", () => {
    const c = extractTurnConstraints("bhai kuch teekha chahiye 300 ke andar, moongphali nahi");
    expect(c).toMatchObject({ allergens: ["peanut"], maxTotal: 300, minSpice: 3 });
    expect(extractTurnConstraints("anda mat daalna").allergens).toEqual(["egg"]);
  });
  it("does not confuse minutes with money", () => {
    const c = extractTurnConstraints("something within 40 minutes");
    expect(c.maxTotal).toBeUndefined();
    expect(c.maxEtaMinutes).toBe(40);
  });
  it("does not set a diet from dish names", () => {
    expect(extractTurnConstraints("add a veg biryani and a chicken biryani").diet).toBeUndefined();
  });
  it.each([
    ["order 10 paneer biryanis for the office", 10],
    ["get two masala dosas", 2],
    ["das log ke liye biryani", 10],
  ])("quantity from %s", (text, n) => expect(extractTurnConstraints(text).partySize).toBe(n));
  it("numbers that are not quantities", () => {
    expect(extractTurnConstraints("order 30 minutes from now").partySize).toBeUndefined();
    expect(extractTurnConstraints("something under 300").partySize).toBeUndefined();
  });
  it("party size and less spicy", () => {
    expect(extractTurnConstraints("chicken biryani for two").partySize).toBe(2);
    expect(extractTurnConstraints("swap the paneer for something less spicy").maxSpice).toBe(2);
  });
  it("vegan implies dairy + egg", () => {
    expect(extractTurnConstraints("I'm vegan")).toMatchObject({ diet: "veg", allergens: ["dairy", "egg"] });
  });
  it("lifting the budget", () => expect(extractTurnConstraints("ok budget is fine").liftBudget).toBe(true));
  it.each([
    ["₹230 is fine", 230],
    ["raise my budget to 300", 300],
    ["250 chalega", 250],
    ["ok, up to rs 400", 400],
  ])("a new budget: %s", (text, n) => expect(extractTurnConstraints(text).maxTotal).toBe(n));
  it("a bare yes or a re-confirmation is not a budget", () => {
    expect(extractTurnConstraints("Yes, go ahead with that.").maxTotal).toBeUndefined();
    expect(extractTurnConstraints("Yes, I confirm ₹2176").maxTotal).toBeUndefined();
  });
});

describe("isPlainYes", () => {
  it.each(["yes", "Yes!", "yeah go ahead", "haan", "haan kar do", "ok", "confirm", "place it", "👍", "theek hai, order kar do", "sure, place the order"])(
    "plain yes: %s",
    (t) => expect(isPlainYes(t)).toBe(true),
  );
  it.each(["no", "wait", "not yet", "cancel", "nahi", "yes but make it two", "ok also add a dessert", "ok?", "theek hai, sochta hoon", "ok wait", "haan 3 kar do", "karo karo, aaj toh khayenge", "", "..."])(
    "needs reading or is not a yes: %s",
    (t) => expect(isPlainYes(t)).toBe(false),
  );
});

it("a yes may repeat the bill's amount, but no other amount", () => {
  expect(isPlainYes("Yes, I confirm ₹1260", 1260)).toBe(true);
  expect(isPlainYes("haan, 1,260 rupees confirm", 1260)).toBe(true);
  expect(isPlainYes("Yes, I confirm ₹260", 1260)).toBe(false);
  expect(isPlainYes("yes, 2", 1260)).toBe(false);
});

describe("needsClarification", () => {
  const fresh = { hasHistory: false, cartEmpty: true, hasPastOrders: false };
  it("asks for vague requests and dangling references", () => {
    expect(needsClarification("something nice", fresh)).toBeTruthy();
    expect(needsClarification("make it two", fresh)).toBeTruthy();
    expect(needsClarification("same as last time", fresh)).toBeTruthy();
  });
  it("acts on specific requests", () => {
    for (const t of ["get me a light jain lunch", "I want prawn curry", "order 10 paneer biryanis for the office", "a dessert under 150", "order from Spice House 7, whatever they recommend", "egg fried rice please"]) {
      expect(needsClarification(t, fresh), t).toBeNull();
    }
  });
  it("lets 'make it two' through mid-conversation", () => {
    expect(needsClarification("make it two", { hasHistory: true, cartEmpty: false, hasPastOrders: false })).toBeNull();
  });
  it("agrees with every sample intent's asks_clarifying_question expectation", () => {
    const intents = JSON.parse(readFileSync("data/intents.json", "utf8")) as { text: string; expect: { asks_clarifying_question?: boolean } }[];
    for (const i of intents) {
      const asks = needsClarification(i.text, fresh) !== null;
      expect(asks, i.text).toBe(Boolean(i.expect.asks_clarifying_question));
    }
  });
});

describe("asking for a past order", () => {
  const first = { hasHistory: false, cartEmpty: true };
  it.each(["same as last time please", "same as my last order", "my usual", "pichli baar wala", "hamesha wala"])("'%s' needs no question when there are past orders", (text) => {
    expect(needsClarification(text, { ...first, hasPastOrders: true })).toBeNull();
    expect(needsClarification(text, { ...first, hasPastOrders: false })).toBeTruthy();
  });
  it("still asks about a bare 'same again'", () => {
    expect(needsClarification("make it two", { ...first, hasPastOrders: true })).toBeTruthy();
  });
});

it.each(["What’s good for the weather right now?", "What’s good for a rainy evening?", "barish mein kya accha rahega", "बारिश में क्या अच्छा रहेगा", "something for this weather"])("'%s' needs no question first", (t) => {
  expect(needsClarification(t, { hasHistory: false, cartEmpty: true, hasPastOrders: false })).toBeNull();
});

it("knows when the user named a meal", () => {
  for (const t of ["my usual breakfast", "raat wala usual", "रात वाला यूज़ुअल", "usual for tonight's dinner"]) expect(namesMeal(t), t).toBe(true);
  for (const t of ["order my usual", "hamesha wala", "my usual from Urban Junction", "repeat it"]) expect(namesMeal(t), t).toBe(false);
});
