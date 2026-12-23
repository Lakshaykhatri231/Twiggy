import { describe, expect, it } from "vitest";
import { pickText, placeLine, toBlocks } from "@/components/genie/markdown";
import { extractTurnConstraints } from "@/server/agent/constraints";
import { faithful, plainSpeech } from "@/server/agent/voice";

const REPLY = `Yeh options mile:
**Sweet Corner 85** · ★ 4.6 · 36 min
- **Masala Dosa** · ₹272 · mild
- **Mysore Masala Dosa** · ₹286 · spicy
- **Idli Sambar** · ₹290 · mild
Kaunsa add karoon?`;

describe("reply layout", () => {
  it("finds a list even without blank lines around it", () => {
    expect(toBlocks(REPLY).map((b) => [b.type, b.lines.length])).toEqual([["p", 1], ["place", 1], ["ul", 3], ["p", 1]]);
  });
  it("keeps one list when items have blank lines between them, and separate paragraphs apart", () => {
    expect(toBlocks("a\n\nb\n\n1. x\n\n2. y").map((b) => [b.type, b.lines.length])).toEqual([["p", 1], ["p", 1], ["ol", 2]]);
  });
  it("does not mistake bold text for a bullet", () => expect(toBlocks("**Hi** there")[0].type).toBe("p"));
  it("knows a restaurant line from an ordinary sentence", () => {
    expect(placeLine("**Sweet Corner 85** · ★4.6 · 19 min")).toEqual({ name: "Sweet Corner 85", rating: "4.6", facts: ["19 min"] });
    expect(placeLine("Royal Co 19 · ")).toEqual({ name: "Royal Co 19", rating: null, facts: [] });
    for (const l of ["Kaunsa add karoon?", "Total ₹272 · 19 min · Bengaluru", "Your order is placed.", "Options:"]) expect(placeLine(l)).toBeNull();
  });
  it("a tap names the exact dish without setting a budget", () => {
    const pick = { dish: "Masala Dosa (Combo)", price: "₹286", restaurant: "Chaat Hub 1" };
    const texts = [pickText(pick, REPLY.replace("Yeh options mile", "Dosa ke liye do options hain"), "en"), pickText(pick, "Which one?", "en"), pickText(pick, REPLY, "hi")];
    expect(texts[0]).toBe("Chaat Hub 1 se ek Masala Dosa (Combo) (₹286 wala) add karo");
    expect(texts[1]).toBe("Add one Masala Dosa (Combo) (the ₹286 one) from Chaat Hub 1");
    for (const t of texts) {
      const c = extractTurnConstraints(t);
      expect(c.maxTotal).toBeUndefined();
    }
  });
  it("reads the layout aloud without symbols", () => {
    const said = plainSpeech(REPLY);
    expect(said).not.toMatch(/[·★*]/);
    expect(said).toContain("Masala Dosa, 272 rupees");
    expect(said).toContain("Kaunsa add karoon?");
  });
  it("lets the voice say how many bullets there are, but not another number", () => {
    const dishes = ["Masala Dosa", "Mysore Masala Dosa", "Idli Sambar"];
    expect(faithful("I found three options, which one?", REPLY, dishes)).toBe(true);
    expect(faithful("I found nine options, which one?", REPLY, dishes)).toBe(false);
  });
});
