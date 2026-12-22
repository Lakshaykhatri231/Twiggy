import { describe, expect, it } from "vitest";
import { placeOrderGate } from "@/server/agent/gates";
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

describe("mergeTurn", () => {
  it("allergens only accumulate; diet only tightens", () => {
    let s = { ...initialState(), turn: 1 };
    s = mergeTurn(s, { allergens: ["peanut"], diet: "jain" }, "other");
    s = mergeTurn({ ...s, turn: 2 }, { allergens: [], diet: "veg" }, "other");
    expect(s.constraints).toMatchObject({ allergens: ["peanut"], diet: "jain" });
  });
  it("a bare yes never raises a stated budget; a new number or an explicit lift does", () => {
    const s: GenieState = { ...initialState(), turn: 2, constraints: { allergens: [], maxTotal: 150 } };
    expect(mergeTurn(s, { allergens: [] }, "affirmative").constraints.maxTotal).toBe(150);
    expect(mergeTurn(s, { allergens: [], maxTotal: 250 }, "affirmative").constraints.maxTotal).toBe(250);
    expect(mergeTurn(s, { allergens: [], liftBudget: true }, "other").constraints.maxTotal).toBeUndefined();
  });
  it("spice preferences are replaced when restated", () => {
    let s = mergeTurn({ ...initialState(), turn: 1 }, { allergens: [], minSpice: 3 }, "other");
    s = mergeTurn({ ...s, turn: 2 }, { allergens: [], maxSpice: 2 }, "other");
    expect(s.constraints.minSpice).toBeUndefined();
    expect(s.constraints.maxSpice).toBe(2);
  });
});
