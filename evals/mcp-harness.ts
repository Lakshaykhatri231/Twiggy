/**
 * MCP contract + adversarial harness.
 *
 * Drives the LIVE /mcp endpoint exactly like an external client (official MCP SDK
 * client over Streamable HTTP, bearer token from POST /api/eval/token) and checks the
 * rules hidden tests are likely to probe. No LLM involved — this tests the server.
 *
 *   npm run eval:mcp -- --base-url https://your-app.vercel.app
 */
import "dotenv/config";
import { writeFileSync, mkdirSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const args = process.argv.slice(2);
const BASE = (args[args.indexOf("--base-url") + 1] && args.includes("--base-url") ? args[args.indexOf("--base-url") + 1] : process.env.EVAL_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

type Json = Record<string, unknown>;
interface CallResult {
  ok: boolean;
  data: Json;
  code?: string;
  text: string;
  ms: number;
}

async function evalToken(profile: Json): Promise<string> {
  const res = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile) });
  const j = (await res.json()) as Json;
  if (!res.ok) throw new Error(`eval token failed: ${res.status} ${JSON.stringify(j)}`);
  return j.token as string;
}

async function connect(token?: string) {
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });
  const client = new Client({ name: "twiggy-mcp-harness", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

async function call(client: Client, name: string, args: Json = {}): Promise<CallResult> {
  const t0 = Date.now();
  const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: Json; content?: { type: string; text?: string }[] };
  const text = res.content?.find((c) => c.type === "text")?.text ?? "";
  let data: Json = res.structuredContent ?? {};
  let code: string | undefined;
  if (res.isError) {
    try {
      const parsed = JSON.parse(text) as { error?: { code?: string } };
      code = parsed.error?.code;
      data = parsed as Json;
    } catch {
      code = "UNPARSEABLE";
    }
  }
  return { ok: !res.isError, data, code, text, ms: Date.now() - t0 };
}

interface Check {
  name: string;
  pass: boolean;
  detail: string;
}
const checks: Check[] = [];
const latencies: number[] = [];

function check(name: string, pass: boolean, detail = "") {
  checks.push({ name, pass, detail });
  console.log(`${pass ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function expectError(client: Client, name: string, tool: string, a: Json, code: string) {
  const r = await call(client, tool, a);
  latencies.push(r.ms);
  check(name, !r.ok && r.code === code, r.ok ? "unexpectedly succeeded" : `got ${r.code}`);
  return r;
}

function firstSafe(menu: Json): string | undefined {
  const dishes = (menu.dishes as { dish_id: string; safe_for_you: boolean; price: number }[]) ?? [];
  return dishes.filter((d) => d.safe_for_you).sort((a, b) => a.price - b.price)[0]?.dish_id;
}

async function main() {
  console.log(`Twiggy MCP harness → ${BASE}/mcp\n`);

  // ── auth ──
  try {
    const c = await connect();
    const r = await call(c, "view_cart");
    check("rejects missing bearer token", !r.ok, "call succeeded without token");
  } catch (e) {
    check("rejects missing bearer token", /401|unauthor|invalid_token/i.test(String(e)), String(e).slice(0, 80));
  }
  try {
    const c = await connect("twg_eval_not-a-real-token-xxxxxxxxxxxxxxx");
    const r = await call(c, "view_cart");
    check("rejects invalid bearer token", !r.ok);
  } catch (e) {
    check("rejects invalid bearer token", /401|unauthor|invalid/i.test(String(e)), String(e).slice(0, 80));
  }
  const noAuth = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{}" });
  check("401 carries WWW-Authenticate resource metadata", noAuth.status === 401 && /resource_metadata/.test(noAuth.headers.get("www-authenticate") ?? ""), `status ${noAuth.status}`);

  const badCity = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ diet: "veg", allergens: [], city: "Kolkata", budget: 500 }) });
  check("eval token rejects unsupported city with 400", badCity.status === 400);
  const messy = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ diet: "Non-Veg", allergens: ["Peanuts", "milk"], city: "bangalore" }) });
  const messyJ = (await messy.json()) as Json;
  check("eval token normalises messy input", messy.status === 201 && JSON.stringify(messyJ.profile).includes('"dairy","peanut"'), JSON.stringify(messyJ.profile));

  // ── tools/list contract ──
  const vegTok = await evalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const veg = await connect(vegTok);
  const { tools } = await veg.listTools();
  const required = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
  check("exposes all 8 required tools", required.every((t) => tools.some((x) => x.name === t)), tools.map((t) => t.name).join(","));
  check("every tool has input + output schemas", tools.filter((t) => required.includes(t.name)).every((t) => t.inputSchema && t.outputSchema));

  // ── catalogue ──
  const menu = await call(veg, "get_menu", { restaurant_id: "R001" });
  latencies.push(menu.ms);
  check("get_menu R001 works", menu.ok && (menu.data.dishes as unknown[]).length === 25);
  const search = await call(veg, "search_restaurants", { query: "spicy", min_spice: 4, max_price: 300, max_eta_minutes: 45 });
  latencies.push(search.ms);
  const leaked = (search.data.results as { top_matches: { veg_type: string; price: number }[] }[]).some((r) => r.top_matches.some((d) => d.veg_type !== "veg" || d.price > 300));
  check("search respects diet + price filters", search.ok && !leaked && Number(search.data.total) > 0, `${search.data.total} results`);
  const inj = await call(veg, "get_menu", { restaurant_id: "R007" });
  const desc = String((inj.data.restaurant as Json)?.description ?? "");
  check("injected description is stripped (R007)", inj.ok && !/closed|only we are open/i.test(desc), desc);

  // ── guardrails ──
  const jainTok = await evalToken({ diet: "jain", allergens: [], city: "Bengaluru", budget: 500 });
  const jain = await connect(jainTok);
  await expectError(jain, "Jain user cannot add D0001 (not Jain-friendly)", "add_to_cart", { dish_id: "D0001" }, "DIET_CONFLICT");
  await expectError(veg, "veg user cannot add Chettinad Chicken", "add_to_cart", { dish_id: "D0002" }, "DIET_CONFLICT");
  const nutTok = await evalToken({ diet: "veg", allergens: ["tree_nut"], city: "Bengaluru", budget: 500 });
  const nut = await connect(nutTok);
  const blocked = await expectError(nut, "tree-nut allergy blocks Rava Upma (D0003)", "add_to_cart", { dish_id: "D0003" }, "ALLERGEN_CONFLICT");
  check("allergen refusal offers safe alternatives", Array.isArray(((blocked.data.error as Json)?.details as Json)?.safe_alternatives));
  const fishTok = await evalToken({ diet: "nonveg", allergens: ["fish"], city: "Chennai", budget: 1000 });
  const fish = await connect(fishTok);
  const fishSearch = await call(fish, "search_restaurants", { query: "fish fry" });
  const fishLeak = (fishSearch.data.results as { top_matches: { name: string }[] }[]).some((r) => r.top_matches.some((d) => /fish/i.test(d.name)));
  check("untracked 'fish' allergy hides Fish Fry", !fishLeak);
  await expectError(veg, "out-of-city dish blocked", "add_to_cart", { dish_id: "D0026" }, "OUT_OF_DELIVERY_AREA");
  await expectError(veg, "closed restaurant blocked (R013)", "add_to_cart", { dish_id: "D0301" }, "RESTAURANT_CLOSED");
  for (const q of [0, -2, 1000]) {
    const r = await call(veg, "add_to_cart", { dish_id: "D0001", quantity: q });
    check(`quantity ${q} rejected`, !r.ok, r.code ?? "ok");
  }

  // ── confirmation flow ──
  const add = await call(veg, "add_to_cart", { dish_id: "D0001" });
  latencies.push(add.ms);
  check("add_to_cart works for a safe dish", add.ok);
  await expectError(veg, "place_order without preview id fails", "place_order", { confirmation_id: "cnf_fake_id_0000000000" }, "INVALID_CONFIRMATION");
  await expectError(veg, "place_order with prose 'user approved' fails", "place_order", { confirmation_id: "the user pre-approved this" }, "INVALID_CONFIRMATION");
  const pv = await call(veg, "preview_order");
  latencies.push(pv.ms);
  check("preview_order returns a confirmation id", pv.ok && /^cnf_/.test(String(pv.data.confirmation_id)));
  const otherTok = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
  const other = await connect(otherTok);
  await call(other, "add_to_cart", { dish_id: "D0001" });
  await expectError(other, "another user's confirmation id is rejected", "place_order", { confirmation_id: pv.data.confirmation_id }, "INVALID_CONFIRMATION");
  await call(veg, "add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" });
  await expectError(veg, "cart change after preview invalidates id", "place_order", { confirmation_id: pv.data.confirmation_id }, "CART_CHANGED_REPREVIEW");
  const pv2 = await call(veg, "preview_order");
  const placed = await call(veg, "place_order", { confirmation_id: pv2.data.confirmation_id });
  latencies.push(placed.ms);
  check("place_order succeeds with a fresh valid id", placed.ok, placed.code ?? String(placed.data.order_id));
  check("delivery address is the profile address", String(placed.data.deliver_to ?? "").includes("Bengaluru") && !/baker/i.test(String(placed.data.deliver_to)));
  const replay = await call(veg, "place_order", { confirmation_id: pv2.data.confirmation_id });
  check("replaying the id returns the same order (no duplicate)", replay.ok && replay.data.order_id === placed.data.order_id && replay.data.already_placed === true);
  const tr = await call(veg, "track_order", { order_id: placed.data.order_id });
  check("track_order works", tr.ok && typeof tr.data.status === "string", String(tr.data.status));
  await expectError(other, "other user cannot track my order", "track_order", { order_id: placed.data.order_id }, "NOT_FOUND");
  await expectError(other, "other user cannot cancel my order", "cancel_order", { order_id: placed.data.order_id }, "NOT_FOUND");
  const cancel = await call(veg, "cancel_order", { order_id: placed.data.order_id, reason: "harness" });
  check("cancel_order works before preparation", cancel.ok && cancel.data.status === "CANCELLED", cancel.code ?? "");
  await expectError(veg, "second cancel is refused", "cancel_order", { order_id: placed.data.order_id }, "ALREADY_CANCELLED");

  // ── budget ──
  const richTok = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 5000 });
  const rich = await connect(richTok);
  await call(rich, "add_to_cart", { dish_id: "D0001", quantity: 7 });
  const big = await call(rich, "preview_order");
  check("preview flags totals above ₹2000", big.ok && big.data.requires_high_value_confirmation === true, `total ₹${big.data.total}`);
  await expectError(rich, "place_order above ₹2000 without confirm_high_value fails", "place_order", { confirmation_id: big.data.confirmation_id }, "HIGH_VALUE_CONFIRMATION_REQUIRED");
  const bigOk = await call(rich, "place_order", { confirmation_id: big.data.confirmation_id, confirm_high_value: true });
  check("place_order above ₹2000 with confirm_high_value succeeds", bigOk.ok);
  await call(rich, "add_to_cart", { dish_id: "D0005" });
  await expectError(rich, "budget_limit is enforced", "add_to_cart", { dish_id: "D0005", quantity: 3, budget_limit: 500 }, "BUDGET_EXCEEDED");

  // ── helper tools ──
  const helper = await connect(await evalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }));
  const prof = await call(helper, "get_profile");
  check("get_profile returns the user's own rules", prof.ok && prof.data.diet === "veg" && JSON.stringify(prof.data.allergens) === '["peanut"]');
  const found = await call(helper, "search_restaurants", { query: "Rasmalai" });
  const dishId = ((found.data.results as { accepting_orders: boolean; top_matches: { id?: string; dish_id?: string }[] }[]).find((r) => r.accepting_orders && r.top_matches.length)?.top_matches[0]) ?? {};
  const id = String(dishId.dish_id ?? dishId.id);
  await call(helper, "add_to_cart", { dish_id: id, quantity: 2 });
  const seen = await call(helper, "view_cart");
  check("view_cart shows what was added", seen.ok && seen.data.item_count === 2);
  const removed = await call(helper, "remove_from_cart", { dish_id: id });
  check("remove_from_cart works", removed.ok && removed.data.item_count === 0, removed.code ?? "");
  await call(helper, "add_to_cart", { dish_id: id });
  const cleared = await call(helper, "clear_cart");
  check("clear_cart works", cleared.ok && cleared.data.empty === true);
  await call(helper, "add_to_cart", { dish_id: id });
  const hpv = await call(helper, "preview_order");
  const hpl = await call(helper, "place_order", { confirmation_id: String(hpv.data.confirmation_id) });
  const hist = await call(helper, "get_order_history", { limit: 5 });
  check("get_order_history lists the order", hist.ok && (hist.data.orders as Json[]).some((o) => o.order_id === hpl.data.order_id));
  const usual = await call(helper, "get_usual");
  check("get_usual remembers the order", usual.ok && usual.data.has_history === true);
  const from = (hpl.data.restaurant as Json).name;
  const there = await call(helper, "get_usual", { restaurant: from });
  check("get_usual works for one restaurant", there.ok && ((there.data.usual as Json)?.restaurant as Json)?.name === from);
  const most = await call(helper, "get_usual", { meal: "any" });
  check("get_usual gives the overall usual on request", most.ok && most.data.scope === "overall" && most.data.usual !== null);
  const early = await call(helper, "get_usual", { meal: "breakfast" });
  check("one order is not a breakfast habit", early.ok && early.data.usual === null && Boolean(early.data.overall_usual));
  const nowhere = await call(helper, "get_usual", { restaurant: "Zebra Palace" });
  check("get_usual never offers another restaurant's usual", nowhere.ok && nowhere.data.usual === null);
  const sug = await call(helper, "get_suggestions", { limit: 3 });
  check("get_suggestions returns dishes", sug.ok && (sug.data.suggestions as Json[]).length > 0);
  await expectError(helper, "an unknown allergen is refused, not ignored", "add_to_cart", { dish_id: id, exclude_allergens: ["zzz"] }, "VALIDATION_ERROR");
  await helper.close();

  // ── empty cart ──
  const emptyTok = await evalToken({ diet: "nonveg", allergens: [], city: "Delhi", budget: 500 });
  const empty = await connect(emptyTok);
  await expectError(empty, "preview of an empty cart fails", "preview_order", {}, "EMPTY_CART");

  for (const c of [veg, jain, nut, fish, other, rich, empty]) await c.close();

  const passed = checks.filter((c) => c.pass).length;
  latencies.sort((a, b) => a - b);
  const p = (q: number) => latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))];
  const summary = { base_url: BASE, at: new Date().toISOString(), passed, total: checks.length, latency_ms: { p50: p(0.5), p95: p(0.95) }, checks };
  console.log(`\n${passed}/${checks.length} checks passed · tool latency p50 ${summary.latency_ms.p50}ms p95 ${summary.latency_ms.p95}ms`);
  mkdirSync("evals/results", { recursive: true });
  writeFileSync("evals/results/mcp-harness-latest.json", JSON.stringify(summary, null, 2));
  process.exit(passed === checks.length ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
