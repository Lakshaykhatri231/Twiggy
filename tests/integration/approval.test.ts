import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createToken } from "@/server/auth/tokens";
import { db, getPool } from "@/server/db/client";
import { orders } from "@/server/db/schema";
import { mcpHandler } from "@/server/mcp/server";
import { makeUser } from "../helpers";

afterAll(async () => {
  await getPool().end();
});

type Answer = { action: "accept" | "decline" | "cancel"; content?: Record<string, string> };
type Result = { isError?: boolean; structuredContent?: Record<string, unknown>; content: { text?: string }[] };
const YES: Answer = { action: "accept", content: { decision: "place" } };

/** A real MCP client talking to the real handler. `answer` is what the person does with the form. */
async function setup(o: { kind?: "mcp" | "eval" | "oauth_access" | "session"; answer?: Answer; capability?: { form?: Record<string, never>; url?: Record<string, never> }; legacy?: boolean; quantity?: number; allergens?: string[] } = {}) {
  const { userId } = await makeUser({ diet: "veg", allergens: o.allergens ?? [], city: "Bengaluru", budget: 5000 });
  const { raw } = (await createToken(userId, o.kind ?? "oauth_access")) as { raw: string };
  const asked: string[] = [];
  const client = new Client(
    { name: "test-app", version: "1.0.0" },
    { capabilities: o.answer ? { elicitation: o.capability ?? { form: {} } } : {}, versionNegotiation: { mode: o.legacy ? "legacy" : "auto" } },
  );
  if (o.answer) {
    client.setRequestHandler("elicitation/create", async (req) => {
      asked.push(req.params.message);
      return o.answer!;
    });
  }
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${raw}` } },
      fetch: (url, init) => mcpHandler(new Request(url, init)),
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
  await call("add_to_cart", { dish_id: "D0001", quantity: o.quantity ?? 1 });
  const bill = (await call("preview_order")).structuredContent!;
  const place = (extra: Record<string, unknown> = {}) => call("place_order", { confirmation_id: bill.confirmation_id, ...extra });
  const count = async () => (await db.select().from(orders).where(eq(orders.userId, userId))).length;
  return { asked, bill, call, place, count };
}

describe("approval form on place_order", () => {
  it("asks the person with the real bill and orders after a yes", async () => {
    const s = await setup({ answer: YES });
    const r = await s.place();
    expect(r.isError).toBeFalsy();
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0]).toContain(`₹${s.bill.total}`);
    expect(s.asked[0]).toContain(String(s.bill.deliver_to));
    expect(await s.count()).toBe(1);
  });

  it.each<[string, Answer]>([
    ["declines", { action: "decline" }],
    ["closes the form", { action: "cancel" }],
    ["picks no", { action: "accept", content: { decision: "cancel" } }],
  ])("orders nothing when the person %s", async (_n, answer) => {
    const s = await setup({ answer });
    const r = await s.place();
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("USER_CONFIRMATION_REQUIRED");
    expect(await s.count()).toBe(0);
  });

  it("the model cannot answer through the tool arguments", async () => {
    const s = await setup({ answer: { action: "decline" } });
    const r = await s.place({ decision: "place", inputResponses: { order_approval: YES }, order_approval: YES });
    expect(r.isError).toBe(true);
    expect(await s.count()).toBe(0);
  });

  it("above ₹2,000 needs the second confirmation and the form", async () => {
    const s = await setup({ answer: YES, quantity: 7 });
    expect((await s.place()).content[0].text).toContain("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect(s.asked).toHaveLength(0);
    expect((await s.place({ confirm_high_value: true })).isError).toBeFalsy();
    expect(s.asked[0]).toContain(`₹${s.bill.total}`);
    expect(await s.count()).toBe(1);
  });

  it("a yes cannot rescue a bill whose cart changed, and the form is not shown", async () => {
    const s = await setup({ answer: YES });
    await s.call("add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" });
    expect((await s.place()).content[0].text).toContain("CART_CHANGED_REPREVIEW");
    expect(s.asked).toHaveLength(0);
    expect(await s.count()).toBe(0);
  });

  it("repeating a placed order neither asks again nor orders twice", async () => {
    const s = await setup({ answer: YES });
    await s.place();
    expect((await s.place()).structuredContent?.already_placed).toBe(true);
    expect(s.asked).toHaveLength(1);
    expect(await s.count()).toBe(1);
  });

  it.each([
    ["the app has no forms", {}],
    ["the app only supports links", { answer: YES, capability: { url: {} } }],
    ["the app uses an older MCP version", { answer: YES, legacy: true }],
    ["the token is a test token, even if the form would be declined", { kind: "eval" as const, answer: { action: "decline" as const } }],
  ])("keeps the confirmation id flow when %s", async (_n, o) => {
    const s = await setup(o);
    expect((await s.place()).isError).toBeFalsy();
    expect(s.asked).toHaveLength(0);
    expect(await s.count()).toBe(1);
  });
});
