import { describe, expect, it } from "vitest";
import { decideIntent } from "@/server/agent/intent";

describe("what the intent label allows", () => {
  it("reads the three labels", () => {
    expect([" LOOK", "act.", "**OTHER**"].map(decideIntent)).toEqual(["look", "act", "other"]);
  });
  it.each(["", "ACT or LOOK", "The label is ACT", "ORDER", "ACT\nLOOK", "I can't help with that"])("asks the user when the label is %j", (t) => expect(decideIntent(t)).toBe("unsure"));
});
