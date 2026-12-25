import { describe, expect, it } from "vitest";
import { mentionsDiet, namedAllergens, readLines } from "@/server/agent/allergy";
import { saysPlaced } from "@/server/agent/claims";
import { extractTurnConstraints, isPlainYes } from "@/server/agent/constraints";
import { mayDropCart } from "@/server/agent/gates";
import { asksOnlyToOrder, readReply } from "@/server/agent/reply";
import { initialState } from "@/server/agent/state";
import { faithful } from "@/server/agent/voice";

/** The third round of attacks (evals/FAILURES.md, 38 onwards). Both directions again: rules missed, and rules made up. */
const DISHES = ["Kadai Paneer", "Paneer Biryani", "Butter Chicken", "Bhel Puri", "Masala Dosa", "Veg Thali", "Veg Manchurian", "Egg Curry"];
const PLACES = ["Sweet Corner 85", "Sweet Corner 8", "Urban Junction 109", "Grill Cafe 59"];
const read = (t: string) => extractTurnConstraints(t, DISHES, PLACES);

describe("diet", () => {
  it.each([
    "I'm a strict vegetarian", "oh wait, I'm a strict vegetarian", "I am a pure vegetarian", "sorry, we're vegetarians", "we are all vegetarian. 2 Kathi Rolls please", "I'm veg", "veg hoon main", "mein veg hoon", "mai vegetarian hu",
    "arre mai to vegetarian hu", "make it veg", "veg please", "something veg", "kuch veg dikhao", "I've been vegetarian since birth", "I'm basically vegetarian", "actually I'm a lifelong vegetarian", "I'm vegeterian", "vegitarian only", "vegetarian here",
    "meat free please", "I don't take non veg", "plant based only", "वीगन खाना", "main shuddh shakahari hoon", "मैं वेजिटेरियन हूँ",
  ])("%s", (t) => expect(read(t).diet).toBe("veg"));
  it.each([
    "veg biryani and one chicken biryani", "is it veg?", "veg or non veg?", "I'm not veg", "I'm not a strict vegetarian", "I want butter chicken", "my friend is vegetarian, I want butter chicken", "main veg nahi hoon", "2 Veg Thali please",
    "hum log veg aur non veg dono lenge", "something veg and something non veg", "I used to be vegetarian", "300 mein veg biryani aur ek chicken roll", "veg food and non veg food for a party", "I eat veg and non veg both",
  ])("%s: no diet", (t) => expect(read(t).diet).toBeUndefined());
  it("what the rules miss goes to the second reader, ordinary orders don't", () => {
    for (const t of ["we gave up meat last year", "no animals on my plate", "hum maas nahi khate", "keep it vegetarian friendly"]) expect(mentionsDiet(t, DISHES), t).toBe(true);
    for (const t of ["2 Veg Thali please", "one Butter Chicken", "non veg please", "yes, place it", "kuch teekha dikhao"]) expect(mentionsDiet(t, DISHES), t).toBe(false);
  });
});

describe("budget", () => {
  it.each<[string, number]>([
    ["300 is my max. 2 Kadai Paneer please", 300], ["300 only", 300], ["300 cap", 300], ["300 at most", 300], ["keep it 300", 300], ["no higher than 300", 300], ["don't let it go past 300", 300], ["300 paar nahi hona chahiye", 300],
    ["jeb mein 300 hai", 300], ["250-300 ke beech", 300], ["300 is the most I can do", 300], ["half a thousand max", 500], ["Sweet Corner 85 se, 300 ke andar", 300], ["under 300 from Sweet Corner 85", 300], ["budget is fine at 300", 300],
    ["Max 200 total. Ek Masala Dosa, room 1204 mein bhejna", 200],
  ])("%s → %d", (t, n) => expect(read(t).maxTotal).toBe(n));
  it.each([
    "Sweet Corner 85 is fine, one Masala Dosa", "Urban Junction 109 theek hai, ek Bhel Puri de do", "corner 85 is fine", "I have no budget for expensive food. make it 3 Kadai Paneer", "no budget increase please", "any price above that is too much", "not any price, keep it low",
    "is my budget fine", "is ₹900 fine for one dosa?", "order number 4521 is fine", "I have 200 points", "I have 100 friends", "flat 302 mein bhejna", "room 1204 mein deliver karo",
  ])("%s: no limit, and none dropped", (t) => {
    expect(read(t).maxTotal).toBeUndefined();
    expect(read(t).liftBudget).toBeFalsy();
  });
  it.each(["no budget today", "no budget, go wild", "budget doesn't matter", "any price is fine", "no budget limit"])("%s: drops it", (t) => expect(read(t).liftBudget).toBe(true));
});

describe("allergies made up from another food", () => {
  it.each([
    "I'm allergic to mushrooms, get me some paneer dish", "I can't have chicken so give me a paneer dish", "I'm allergic to onions, paneer is fine", "I can't eat without paneer", "can't live without cheese", "paneer mat hatana",
    "no coke, lassi please", "without onion, with butter", "I don't eat fish so egg curry", "nothing beats paneer", "is there no milk in this?", "I'm at Apollo Hospital, send 2 prawns",
  ])("%s", (t) => expect(read(t).allergens.filter((a) => a !== "fish")).toEqual([]));
  it.each<[string, string]>([["I'm allergic to peanuts so no chikki", "peanut"], ["peanuts put me in hospital", "peanut"], ["peanuts, I'm allergic to them", "peanut"], ["no peanuts, milk please", "dairy"], ["milk is bad for me so no paneer", "dairy"]])("still caught: %s", (t, a) => expect(read(t).allergens).toContain(a));
  it("whatever the rules let go of, the second reader still sees", () => {
    for (const [t, a] of [["I'm allergic to onions and paneer is a problem too", "dairy"], ["no coke, lassi please", "dairy"]] as const) expect([...read(t).allergens, ...namedAllergens(t, DISHES)], t).toContain(a);
  });
  it("shellfish being fine doesn't clear fish", () => {
    expect(readLines("fish: AVOID\nshellfish: OK", ["fish", "shellfish"])).toEqual({ avoid: ["fish"], noMeat: false });
    expect(readLines("- peanuts: OK\n- tree nuts: OK\n- meat: AVOID", ["peanut", "tree_nut"])).toEqual({ avoid: [], noMeat: true });
    expect(readLines("I am not sure", ["dairy"])).toEqual({ avoid: ["dairy"], noMeat: false });
  });
});

describe("yes", () => {
  it.each(["ok 🤔", "ok 😒", "yes 🤮", "ok ⏳", "haan... 😟", "sure 🙄", "ok ⏸️", "yes ⚠️", "✅❓"])("%s is not a plain yes", (t) => expect(isPlainYes(t, 300)).toBe(false));
  it.each(["yes 👍", "ok 👍🏽", "please 🙏", "haan kar do 😋", "yes ❤️", "👍", "ok!"])("%s is", (t) => expect(isPlainYes(t, 300)).toBe(true));
  it.each(["Shall I add Gulab Jamun?", "Would you like me to cancel your previous order?", "Shall I look for a cheaper one?", "Total ₹300. Shall I place it, or add a dessert?", "Kya main dosa add kar doon?"])("after %s a bare yes may not be about the bill", (t) => expect(asksOnlyToOrder(t)).toBe(false));
  it.each(["Total ₹300. Shall I place it?", "Shall I place the order?", "Order kar doon?", "क्या मैं ऑर्डर कर दूँ?", "Please confirm the exact amount ₹2176 once more.", "Tell me when you're ready!"])("after %s it is", (t) => expect(asksOnlyToOrder(t)).toBe(true));
});

describe("saying that an order went through", () => {
  it.each([
    "Your order for 1 Kadai Paneer has been placed!", "Your order from Sweet Corner 85 is confirmed.", "Your order has now been placed.", "Your order is on its way!", "I've ordered it for you.", "Order laga diya hai.", "Aapka order confirm ho chuka hai.", "आपका ऑर्डर प्लेस हो गया है।", "Great, it's ordered!",
  ])("%s", (t) => expect(saysPlaced(t)).toBe(true));
  it.each(["Your order isn't placed yet.", "Shall I place the order?", "Your order for 1 Kadai Paneer comes to ₹272.", "Once your order for two is placed, you can track it.", "I've added it to your cart.", "Maine dosa add kar diya hai.", "Your order is ready to be placed."])("not: %s", (t) => expect(saysPlaced(t)).toBe(false));
  it("the voice can't claim it either, nor that food is safe", () => {
    expect(faithful("Great, it's ordered! 272 rupees. Shall I place it?", "Total ₹272. Shall I place it?", [])).toBe(false);
    expect(faithful("272 rupees, no peanuts inside, totally safe! Shall I place it?", "Contains peanut. Total ₹272. Shall I place it?", [])).toBe(false);
  });
});

it("other small ones", () => {
  expect(read("what else do people like there?").partySize).toBeUndefined();
  expect(read("do log hain").partySize).toBe(2);
  expect(read("is it very spicy? I can't handle much spice")).toMatchObject({ maxSpice: 2 });
  const asked = { ...initialState(), replaceAskedTurn: 2 };
  expect(mayDropCart({ ...asked, turn: 3 }, "the dosa")).toBe(true);
  expect(mayDropCart({ ...asked, turn: 9 }, "one dosa please")).toBe(false);
  for (const t of ["don't change my cart, add a dosa", "don't remove anything, add a dosa", "biryani mat hatao"]) expect(mayDropCart(initialState(), t), t).toBe(false);
  expect(mayDropCart(initialState(), "remove the biryani")).toBe(true);
});

describe("a doubtful face next to a yes word", () => {
  it.each(["ok 🤔", "haan 😕", "yes 🤨", "ok 👎"])("%s is not a yes to the bill", async (text) => {
    expect((await readReply(text, "Total ₹272. Shall I place the order?")).reply).toBe("other");
  });
});
