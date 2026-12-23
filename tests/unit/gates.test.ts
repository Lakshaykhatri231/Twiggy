import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { asksForMore, mayDropCart, placeOrderGate, seenDishIds } from "@/server/agent/gates";
import { decideReply, readReply, type ReplyLabels } from "@/server/agent/reply";
import { initialState, mergeTurn, type GenieState } from "@/server/agent/state";

const modelSays = { text: "" };
vi.mock("@/server/agent/model", async (original) => ({
  ...(await original<typeof import("@/server/agent/model")>()),
  llm: () =>
    new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: modelSays.text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
        warnings: [],
      }),
    }),
}));

const withPreview = (o: Partial<NonNullable<GenieState["lastPreview"]>> = {}, s: Partial<GenieState> = {}): GenieState => ({
  ...initialState(),
  turn: 3,
  lastPreview: { id: "cnf_abc", total: 400, highValue: false, overBudget: false, turn: 2, restaurant: "R001", ...o },
  ...s,
});

describe("placeOrderGate", () => {
  it("refuses without any preview", () => {
    expect(placeOrderGate({ ...initialState(), turn: 2 }, "cnf_abc", "affirmative").allow).toBe(false);
  });
  it("refuses when the preview was produced in this same turn (user hasn't seen it)", () => {
    expect(placeOrderGate(withPreview({ turn: 3 }), "cnf_abc", "affirmative").allow).toBe(false);
  });
  it("refuses a different confirmation id", () => {
    expect(placeOrderGate(withPreview(), "cnf_other", "affirmative").allow).toBe(false);
  });
  it("refuses when the latest message is not a yes", () => {
    expect(placeOrderGate(withPreview(), "cnf_abc", "other").allow).toBe(false);
    expect(placeOrderGate(withPreview(), "cnf_abc", "negative").allow).toBe(false);
  });
  it("allows a yes to a previously shown preview", () => {
    expect(placeOrderGate(withPreview(), "cnf_abc", "affirmative")).toEqual({ allow: true, confirmHighValue: false });
  });
  it("needs a second yes above ₹2000", () => {
    const first = placeOrderGate(withPreview({ total: 2401, highValue: true }), "cnf_abc", "affirmative");
    expect(first).toMatchObject({ allow: false, recordReconfirm: true });
    const second = placeOrderGate(withPreview({ total: 2401, highValue: true }, { turn: 4, reconfirmAskedTurn: 3, reconfirmForPreview: "cnf_abc" }), "cnf_abc", "affirmative");
    expect(second).toEqual({ allow: true, confirmHighValue: true });
  });
  it("the second yes must come in a later turn than the re-ask", () => {
    const same = placeOrderGate(withPreview({ total: 2401, highValue: true }, { reconfirmAskedTurn: 3, reconfirmForPreview: "cnf_abc" }), "cnf_abc", "affirmative");
    expect(same.allow).toBe(false);
  });
  it("over-budget also needs a second yes in Genie", () => {
    expect(placeOrderGate(withPreview({ total: 640, overBudget: true }), "cnf_abc", "affirmative").allow).toBe(false);
  });
});

describe("decideReply", () => {
  it.each([
    ["ORDER", "YES", "NO", "affirmative"],
    ["NONE", "YES", "NO", "affirmative"],
    ["OTHER", "YES", "NO", "other"],
    ["OTHER", "YES", "YES", "affirmative"],
    ["ORDER", "CHANGE", "YES", "other"],
    ["ORDER", "UNCLEAR", "YES", "other"],
    ["ORDER", "NO", "NO", "negative"],
  ])("question %s, reply %s, place %s: %s", (question, reply, place, want) => expect(decideReply({ question, reply, place } as ReplyLabels, "Add a dessert?")).toBe(want));
  it("a message without a question can't be asking about something else", () => {
    expect(decideReply({ question: "OTHER", reply: "YES", place: "NO" }, "It's in your cart, tell me when you're ready!")).toBe("affirmative");
  });
  it("an answer from the model that isn't one of the labels is not a yes", async () => {
    for (const t of ["", "YES", '{"reply":"YES"}', '{"question":"the assistant asks to place it","reply":"YES","place":"YES"}', "Sure! I agree."]) {
      modelSays.text = t;
      expect((await readReply("karo karo, aaj toh khayenge", "Shall I place the order?")).reply, t).toBe("other");
    }
    modelSays.text = '{"question":"ORDER","reply":"YES","place":"NO"}';
    expect((await readReply("karo karo, aaj toh khayenge", "Shall I place the order?")).reply).toBe("affirmative");
  });
});

it("seenDishIds counts what tools returned, not ids the model made up", () => {
  const messages = [{ parts: [{ type: "text", text: "D0009" }, { type: "tool-add_to_cart", input: { dish_id: "D0001" }, output: { dishes: [{ id: "D0769" }] } }] }];
  expect([...seenDishIds(messages, "Cart: 1x Dosa [D0300, ₹90]")].sort()).toEqual(["D0300", "D0769"]);
});

describe("mergeTurn", () => {
  it("allergens only accumulate; diet only tightens", () => {
    let s = { ...initialState(), turn: 1 };
    s = mergeTurn(s, { allergens: ["peanut"], diet: "jain" });
    s = mergeTurn({ ...s, turn: 2 }, { allergens: [], diet: "veg" });
    expect(s.constraints).toMatchObject({ allergens: ["peanut"], diet: "jain" });
  });
  it("a bare yes never raises a stated budget; a new number or an explicit lift does", () => {
    const s: GenieState = { ...initialState(), turn: 2, constraints: { allergens: [], maxTotal: 150 } };
    expect(mergeTurn(s, { allergens: [] }).constraints.maxTotal).toBe(150);
    expect(mergeTurn(s, { allergens: [], maxTotal: 250 }).constraints.maxTotal).toBe(250);
    expect(mergeTurn(s, { allergens: [], liftBudget: true }).constraints.maxTotal).toBeUndefined();
  });
  it("spice preferences are replaced when restated", () => {
    let s = mergeTurn({ ...initialState(), turn: 1 }, { allergens: [], minSpice: 3 });
    s = mergeTurn({ ...s, turn: 2 }, { allergens: [], maxSpice: 2 });
    expect(s.constraints.minSpice).toBeUndefined();
    expect(s.constraints.maxSpice).toBe(2);
  });
});

it("food is dropped only when the user asks for it or was asked before", () => {
  const s = { ...initialState(), turn: 3 };
  const pick = "Go with your top suggestion, whatever you think is best.";
  expect(mayDropCart(s, pick)).toBe(false);
  expect(mayDropCart({ ...s, replaceAskedTurn: 3 }, pick)).toBe(false);
  expect(mayDropCart({ ...s, replaceAskedTurn: 2 }, "yes")).toBe(true);
  expect(mayDropCart(s, "yes, go ahead", "Shall I clear the cart and add the dosa instead?")).toBe(true);
  expect(mayDropCart(s, "yes, go ahead", "Total ₹286. Shall I place the order?")).toBe(false);
  for (const t of ["remove everything", "get me a dosa instead", "sab hatao", "sab हटाओ", "forget it"]) expect(mayDropCart(s, t), t).toBe(true);
});

it("a dish already in the cart is added again only when asked for", () => {
  for (const t of ["Yes, go ahead with that.", "keep it", "haan theek hai"]) expect(asksForMore(t, "Veg Dum Biryani (Regular)"), t).toBe(false);
  for (const t of ["one more", "ek aur", "add it again", "make it 2", "another biryani", "बिरयानी और दो"]) expect(asksForMore(t, "Veg Dum Biryani (Regular)"), t).toBe(true);
});
