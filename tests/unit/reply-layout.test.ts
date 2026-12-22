import { describe, expect, it } from "vitest";
import { toBlocks } from "@/components/genie/markdown";
import { faithful, plainSpeech } from "@/server/agent/voice";

const REPLY = `Yeh options mile:
**Sweet Corner 85** · ★ 4.6 · 36 min
- **Masala Dosa** · ₹272 · mild
- **Mysore Masala Dosa** · ₹286 · spicy
- **Idli Sambar** · ₹290 · mild
Kaunsa add karoon?`;

describe("reply layout", () => {
  it("finds a list even without blank lines around it", () => {
    expect(toBlocks(REPLY).map((b) => [b.type, b.lines.length])).toEqual([["p", 2], ["ul", 3], ["p", 1]]);
  });
  it("keeps one list when items have blank lines between them, and separate paragraphs apart", () => {
    expect(toBlocks("a\n\nb\n\n1. x\n\n2. y").map((b) => [b.type, b.lines.length])).toEqual([["p", 1], ["p", 1], ["ol", 2]]);
  });
  it("does not mistake bold text for a bullet", () => expect(toBlocks("**Hi** there")[0].type).toBe("p"));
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
