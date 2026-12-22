import { describe, expect, it } from "vitest";
import { placeOrderGate, seenDishIds } from "@/server/agent/gates";
import { decideReply } from "@/server/agent/reply";
import { initialState, mergeTurn, type GenieState } from "@/server/agent/state";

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
  ])("question %s, reply %s, place %s: %s", (q, r, p, want) => expect(decideReply(`QUESTION: ${q}\nREPLY: ${r}\nPLACE: ${p}`, "Add a dessert?")).toBe(want));
  it("a message without a question can't be asking about something else", () => {
    expect(decideReply("QUESTION: OTHER\nREPLY: YES\nPLACE: NO", "It's in your cart, tell me when you're ready!")).toBe("affirmative");
  });
  it("anything unexpected is not a yes", () => {
    for (const t of ["", "YES", "REPLY: YES", "Sure! I agree."]) expect(decideReply(t, "Place the order"), t).toBe("other");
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
