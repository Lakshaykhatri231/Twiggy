import { describe, expect, it } from "vitest";
import type { TextStreamPart, ToolSet } from "ai";
import { latinOnly } from "@/server/agent/latin-stream";
import { faithful, plainSpeech, shorten, ssml, withoutPlaceNumbers } from "@/server/agent/voice";

const DISHES = ["Kadai Paneer", "Chilli Paneer", "Dabeli"];
const reply = "I found 1× Kadai Paneer from Tadka Cafe 73. Total ₹272, ETA about 28 minutes. Shall I place it?";

describe("faithful: the spoken version can't change facts", () => {
  it("accepts fillers and feeling", () => {
    expect(faithful("Ooh, so... umm, Kadai Paneer! <chuckle> Just 272 rupees, 28 minutes. Shall I place it?", reply, DISHES)).toBe(true);
  });
  it("rejects a wrong price, a missing price, a different dish or a dropped question", () => {
    expect(faithful("Kadai Paneer for 227 rupees. Shall I place it?", reply, DISHES)).toBe(false);
    expect(faithful("Kadai Paneer! Shall I place it?", reply, DISHES)).toBe(false);
    expect(faithful("Chilli Paneer for 272 rupees. Shall I place it?", reply, DISHES)).toBe(false);
    expect(faithful("Kadai Paneer for 272 rupees, placing it now!", reply, DISHES)).toBe(false);
  });
  it("checks numbers said as words", () => {
    expect(faithful("Two Dabeli for 180 rupees, on the way!", "Order placed: 2× Dabeli, ₹180.", DISHES)).toBe(true);
    expect(faithful("Three Dabeli for 180 rupees, on the way!", "Order placed: 2× Dabeli, ₹180.", DISHES)).toBe(false);
  });
  it("handles thousands separators", () => {
    expect(faithful("That's 2176 rupees, okay?", "Total ₹2,176. Confirm?", DISHES)).toBe(true);
  });
});

describe("things that would mislead someone who only listens", () => {
  const placed = "Aapka order place ho gaya! 1× Dabeli Sweet Corner 85 se, total ₹272.";
  it("a restaurant's number is not a price", () => {
    expect(faithful("Order place ho gaya! 1 Dabeli Sweet Corner se 85 rupees mein. Total 272 rupees.", placed, DISHES)).toBe(false);
    expect(faithful("Order place ho gaya! 1 Dabeli Sweet Corner 85 se. Total 272 rupees.", placed, DISHES)).toBe(true);
    expect(withoutPlaceNumbers(placed, ["Sweet Corner 85", "Sweet Corner 8"])).toContain("Sweet Corner se");
    const two = "Dosa Junction 7 or Dosa Junction 97?";
    expect(withoutPlaceNumbers(two, ["Dosa Junction 7", "Dosa Junction 97"])).toBe(two);
  });
  it("a bill is not an order yet", () => {
    for (const said of ["I'm placing your order for Kadai Paneer, 272 rupees. Sounds good?", "Kadai Paneer, 272 rupees, आपका order place हो गया! Theek hai?"]) expect(faithful(said, reply, DISHES), said).toBe(false);
    expect(faithful("Kadai Paneer for 272 rupees. Shall I place the order now?", reply, DISHES)).toBe(true);
  });
});

describe("lists", () => {
  const list = "Options:\n1. Kadai Paneer, ₹272\n2. Chilli Paneer, ₹240\n3. Dabeli, ₹90\nWhich one?";
  it("may be cut short, but each dish keeps its own price", () => {
    expect(faithful("Ooh, Kadai Paneer for 272 rupees, or umm, Chilli Paneer for 240 rupees. Which one?", list, DISHES)).toBe(true);
    expect(faithful("Kadai Paneer for 240 rupees, or Chilli Paneer for 272 rupees. Which one?", list, DISHES)).toBe(false);
  });
  it("plain speech reads only the first two items", () => {
    expect(plainSpeech(list)).toBe("Options: Kadai Paneer, 272 rupees. Chilli Paneer, 240 rupees. Which one?");
  });
  it("several dishes can share one price", () => {
    expect(faithful("Kadai Paneer, Chilli Paneer, or Dabeli for just 90 rupees! Which one?", list, DISHES)).toBe(true);
  });
  it("shorten keeps the question", () => {
    const s = shorten(`Here are some options. ${"Another dish for you. ".repeat(40)}Which one?`);
    expect(s.length).toBeLessThan(350);
    expect(s.endsWith("Which one?")).toBe(true);
  });
});

it("ssml escapes text and only sends emotions to voices that support them", () => {
  const s = { text: "Ooh <chuckle> Salt & Pepper", style: "warm", mood: "excited" as const };
  expect(ssml(s, "en-IN-Meera:DragonHDLatestNeural")).toContain(">Ooh Salt &#38; Pepper</voice>");
  expect(ssml(s, "hi-IN-Priya:MAI-Voice-2.1")).toContain('style="excited"');
});

it("plainSpeech removes formatting", () => {
  expect(plainSpeech("**2× Dabeli**, ₹1,240")).toBe("2 Dabeli, 1240 rupees");
});

it("latinOnly rewrites Hindi script even when a word is split across chunks", async () => {
  type P = TextStreamPart<ToolSet>;
  const parts = ["Yeh lo, मूंग", "फली", " नहीं hai. ठी", "क"].map((text) => ({ type: "text-delta", id: "1", text }) as P);
  const src = new ReadableStream<P>({ start: (c) => { parts.forEach((p) => c.enqueue(p)); c.enqueue({ type: "text-end", id: "1" } as P); c.close(); } });
  let out = "";
  const types: string[] = [];
  for await (const p of src.pipeThrough(latinOnly()({ tools: {}, stopStream: () => {} })) as unknown as AsyncIterable<P>) {
    types.push(p.type);
    if (p.type === "text-delta") out += p.text;
  }
  expect(out).toBe("Yeh lo, moongphali nahi hai. theek");
  expect(types.at(-1)).toBe("text-end");
});
