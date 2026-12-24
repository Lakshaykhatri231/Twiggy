import { describe, expect, it } from "vitest";
import { honestAboutOrders, saysPlaced } from "@/server/agent/claims";

type P = { type: string; id?: string; text?: string };

async function run(chunks: string[], check: () => "fine" | "replace" | "add", language?: "en" | "hinglish" | "hi") {
  const parts: P[] = [{ type: "text-start", id: "1" }, ...chunks.map((text) => ({ type: "text-delta", id: "1", text })), { type: "text-end", id: "1" }];
  const src = new ReadableStream<P>({ start: (c) => (parts.forEach((p) => c.enqueue(p)), c.close()) });
  const types: string[] = [];
  let text = "";
  for await (const p of src.pipeThrough(honestAboutOrders(check, language)({ tools: {}, stopStream: () => {} } as never) as never) as unknown as AsyncIterable<P>) {
    types.push(p.type);
    text += p.text ?? "";
  }
  expect(types.at(-1)).toBe("text-end"); // corrected words must come before the text closes
  return text;
}

describe("saysPlaced", () => {
  it.each(["Order place kar diya hai!", "Order ho gaya!", "Your order has been placed.", "Order placed for 1× Dabeli.", "I've placed your order.", "It is confirmed!", "ऑर्डर हो गया!"])("claim: %s", (t) => expect(saysPlaced(t)).toBe(true));
  it.each(["Shall I place the order?", "Once your order is placed, you can track it.", "Your order hasn't been placed yet.", "Order abhi place nahi hua hai.", "Order confirm kar dijiye.", "Kya main order place kar doon?", "I'm placing your order now.", "Order place ho jayega."])("no claim: %s", (t) => expect(saysPlaced(t)).toBe(false));
});

describe("honestAboutOrders", () => {
  it("replaces a claim about an order that doesn't exist, and what follows it", async () => {
    expect(await run(["Order pl", "ace kar diya hai! Gulab Jamun 52 min", "ute mein aa jayega. Aur kuch?"], () => "replace", "hinglish")).toBe("Order abhi place nahi hua hai. Kya main place kar doon?");
  });
  it("leaves a real order, lists and prices as they are", async () => {
    const t = ["Order placed! Masala Kitchen 17 · ★4", ".7\n- Butter Chicken · ₹286\n", "Enjoy"];
    expect(await run(t, () => "fine")).toBe(t.join(""));
    const list = ["★4", ".7 place\nShall I place the order?"];
    expect(await run(list, () => "replace")).toBe(list.join(""));
  });
  it("keeps words about an earlier order and adds the truth about this one", async () => {
    expect(await run(["Your order was placed at 8 pm."], () => "add", "en")).toBe("Your order was placed at 8 pm. The food in your cart hasn’t been ordered yet. Shall I place the order? ");
  });
  it("says it again normally once the order really goes through in the same turn", async () => {
    let n = 0;
    expect(await run(["Order placed. ", "Order placed. "], () => (n++ ? "fine" : "replace"), "en")).toContain("Order placed.");
  });
});
