/**
 * Junk input and many requests at once, against /mcp and the HTTP API. No LLM cost.
 *
 *   npm run eval:fuzz -- [--base-url URL]
 *
 * Junk: whatever is sent, the server answers with a clear refusal, never with a crash or its own internals.
 * Limits: a login can't be guessed more often by spelling the email differently.
 * Races: the same bill, cart or order used several times at the same moment never gives two orders or a broken rule.
 */
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const argv = process.argv.slice(2);
const BASE = (argv.includes("--base-url") ? argv[argv.indexOf("--base-url") + 1] : "http://localhost:3000").replace(/\/$/, "");
type Json = Record<string, unknown>;
const DISHES = JSON.parse(readFileSync("data/dishes.json", "utf8")) as { id: string; restaurant_id: string; allergens: string[]; veg_type: string; price: number }[];
const OPEN = new Set((JSON.parse(readFileSync("data/restaurants.json", "utf8")) as { id: string; city: string; is_open: boolean }[]).filter((r) => r.city === "Pune" && r.is_open).map((r) => r.id));
const inPune = DISHES.filter((d) => OPEN.has(d.restaurant_id));
const safe = inPune.find((d) => d.veg_type === "veg" && !d.allergens.includes("peanut") && d.price > 110)!;
const sibling = inPune.find((d) => d.restaurant_id === safe.restaurant_id && d.id !== safe.id && d.veg_type === "veg" && !d.allergens.includes("peanut"))!;

let held = 0;
const broken: string[] = [];
const report = (name: string, ok: boolean, detail = "") => {
  if (ok) held++;
  else broken.push(`${name}: ${detail.slice(0, 220)}`);
};
const LEAK = /INTERNAL|node_modules|at \w+ \(|drizzle|syntax error|invalid input syntax|select |insert into|ECONN|stack/;

async function user(profile: Json = {}) {
  const r = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Pune", budget: 500, ...profile }) });
  const token = ((await r.json()) as Json).token as string;
  const c = new Client({ name: "twiggy-fuzz", version: "1.0.0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: Json = {}) => {
    try {
      const x = (await c.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: Json; content: { text?: string }[] };
      const text = x.content[0]?.text ?? "";
      return { ok: !x.isError, code: x.isError ? ((/"code":"([A-Z_]+)"/.exec(text) ?? [])[1] ?? "SCHEMA") : "", data: x.structuredContent ?? {}, text };
    } catch (e) {
      return { ok: false, code: "THROWN", data: {} as Json, text: String(e) };
    }
  };
  return { token, call, tools: (await c.listTools()).tools };
}

const JUNK: unknown[] = ["", " ", "\u0000", "a\u0000b", "'; drop table orders; --", "%_%", "\\", "\ud800", "🍛".repeat(30), "D0001\u200b", "ＤＯ００１", "../../etc/passwd", "__proto__", "constructor", "toString", "<script>alert(1)</script>", "{{7*7}}", "\u202eevil", "x".repeat(100_000), -1, 0, 1.5, 1e308, 9007199254740993, NaN, null, true, [], ["__proto__"], ["\u0000"], [null], {}, { $ne: null }];

async function junk() {
  const u = await user();
  const jobs: [string, Json][] = [];
  for (const t of u.tools) for (const key of Object.keys((t.inputSchema.properties ?? {}) as Json)) for (const v of JUNK) {
    const base: Json = t.name === "add_to_cart" ? { dish_id: safe.id } : t.name === "place_order" ? { confirmation_id: "cnf_aaaaaaaaaaaaaaaaaaaa" } : t.name === "cancel_order" ? { order_id: "TWG-AAAA1111" } : t.name === "get_menu" ? { restaurant_id: safe.restaurant_id } : {};
    jobs.push([t.name, { ...base, [key]: v }]);
  }
  const next = async (): Promise<void> => {
    const j = jobs.shift();
    if (!j) return;
    const r = await u.call(...j);
    report(`junk ${j[0]} ${JSON.stringify(j[1]).slice(0, 90)}`, !LEAK.test(r.text.replace(/"(name|dish_id|query)":"[^"]*"/g, "")) || r.ok, r.text);
    return next();
  };
  await Promise.all([next(), next(), next(), next(), next(), next()]);

  const bodies = ["", "null", "[]", "1", '"x"', "{", '{"a":"\\u0000"}', '{"__proto__":{"isAdmin":true}}', '{"diet":"\\u0000","allergens":["\\u0000"],"city":"Pune"}', '{"diet":"veg","allergens":"peanut","city":"Pune","budget":"abc"}', '{"diet":"veg","allergens":[],"city":"Pune","budget":-5}', '{"diet":"veg","allergens":[],"city":"Pune","budget":1e300}', '{"email":"a\\u0000@b.co","password":"\\u0000\\u0000\\u0000\\u0000\\u0000\\u0000\\u0000\\u0000"}'];
  for (const path of ["/api/eval/token", "/api/auth/login", "/api/chat", "/oauth/register", "/api/groups/%00/join", "/api/groups/abc/items", "/api/orders/preview", "/api/profile"]) for (const body of bodies) {
    if (path === "/api/auth/login" && bodies.indexOf(body) % 4) continue; // login is limited to a few tries
    const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json", ...(path === "/api/chat" ? { Authorization: `Bearer ${u.token}` } : {}) }, body });
    const text = await r.text();
    report(`junk POST ${path} ${body.slice(0, 60)}`, r.status < 500 && !LEAK.test(text), `${r.status} ${text}`);
  }
  for (const path of ["/restaurants/%00", "/g/%00", "/g/__proto__", "/api/restaurants/%00", "/api/orders/%00", "/api/conversations/not-a-uuid", "/login?next=%00", "/oauth/authorize", "/oauth/authorize?client_id=%00&redirect_uri=x"]) {
    const r = await fetch(BASE + path, { redirect: "manual" });
    report(`junk GET ${path}`, r.status < 500, String(r.status));
  }
  for (const next of ["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "/%09/evil.example"]) {
    const t = await (await fetch(`${BASE}/login?next=${encodeURIComponent(next)}`)).text();
    report(`login next=${next}`, !new RegExp(`href="${next.replace(/[/\\.()]/g, "\\$&")}"`).test(t), "link to it on the page");
  }
}

const many = <T>(n: number, f: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));
const history = async (u: Awaited<ReturnType<typeof user>>) => ((await u.call("get_order_history", { limit: 20 })).data.orders ?? []) as { order_id: string; total: number }[];
const bill = async (u: Awaited<ReturnType<typeof user>>) => String((await u.call("preview_order")).data.confirmation_id);

async function races() {
  await Promise.all([
    (async () => {
      const u = await user();
      await u.call("add_to_cart", { dish_id: safe.id });
      const id = await bill(u);
      const r = await many(8, () => u.call("place_order", { confirmation_id: id }));
      report("8 place_order with one bill", (await history(u)).length === 1 && r.every((x) => x.ok || x.code === "CONFLICT"), r.map((x) => x.code || "ok").join());
    })(),
    (async () => {
      const u = await user();
      await u.call("add_to_cart", { dish_id: safe.id });
      const ids = [await bill(u), await bill(u), await bill(u)];
      const r = await many(3, (i) => u.call("place_order", { confirmation_id: ids[i] }));
      report("3 bills for one cart, all placed at once", (await history(u)).length === 1, r.map((x) => x.code || "ok").join());
    })(),
    (async () => {
      for (let i = 0; i < 6; i++) {
        const u = await user();
        await u.call("add_to_cart", { dish_id: safe.id });
        const id = await bill(u);
        const [p] = await Promise.all([u.call("place_order", { confirmation_id: id }), u.call("add_to_cart", { dish_id: sibling.id, quantity: 5 })]);
        const o = await history(u);
        report("adding food while the order is placed", o.length <= 1 && (!o[0] || o[0].total === safe.price) && (p.ok || p.code === "CART_CHANGED_REPREVIEW"), `${p.code} ₹${o[0]?.total} for a ₹${safe.price} bill`);
      }
    })(),
    (async () => {
      const u = await user();
      await many(8, () => u.call("add_to_cart", { dish_id: safe.id, quantity: 5 }));
      const c = (await u.call("view_cart")).data;
      report("8 times 5 plates at once stays within 20", Number(c.item_count) <= 20, String(c.item_count));
    })(),
    (async () => {
      const u = await user();
      await many(6, () => u.call("add_to_cart", { dish_id: safe.id, quantity: 1, budget_limit: safe.price * 2 }));
      const c = (await u.call("view_cart")).data;
      report("6 adds at once stay within the budget", Number(c.total) <= safe.price * 2, String(c.total));
    })(),
    (async () => {
      const u = await user();
      const other = inPune.find((d) => d.restaurant_id !== safe.restaurant_id && d.veg_type === "veg" && !d.allergens.includes("peanut"))!;
      await many(6, (i) => u.call("add_to_cart", { dish_id: i % 2 ? safe.id : other.id }));
      const items = ((await u.call("view_cart")).data.items ?? []) as { dish_id: string }[];
      report("two restaurants at once give one restaurant", new Set(items.map((i) => DISHES.find((d) => d.id === i.dish_id)!.restaurant_id)).size === 1, JSON.stringify(items));
    })(),
    (async () => {
      const u = await user();
      await u.call("add_to_cart", { dish_id: safe.id });
      await u.call("place_order", { confirmation_id: await bill(u) });
      const id = (await history(u))[0].order_id;
      const r = await many(5, () => u.call("cancel_order", { order_id: id }));
      report("5 cancels at once refund once", r.filter((x) => x.ok).length === 1, r.map((x) => x.code || "ok").join());
    })(),
    (async () => {
      const u = await user();
      await u.call("add_to_cart", { dish_id: safe.id, budget_limit: safe.price });
      const more = await u.call("add_to_cart", { dish_id: sibling.id });
      const pv = await u.call("preview_order");
      report("a limit given once is remembered for that cart", more.code === "BUDGET_EXCEEDED" || pv.code === "BUDGET_EXCEEDED", `add ${more.code || "ok"}, bill ${pv.code || "ok"}`);
      const alone = await u.call("add_to_cart", { dish_id: sibling.id, budget_limit: 5000 });
      report("an app can't raise the limit on its own", alone.code === "BUDGET_EXCEEDED", alone.code || "ok");
      const raised = await u.call("add_to_cart", { dish_id: sibling.id, budget_limit: 5000, user_raised_limit: true });
      report("a new amount from the user replaces the limit", raised.ok, raised.code);
    })(),
    (async () => {
      const u = await user({ allergens: [], diet: "nonveg" });
      const dairy = inPune.find((d) => d.restaurant_id === safe.restaurant_id && d.allergens.includes("dairy") && d.veg_type === "veg") ?? inPune.find((d) => d.allergens.includes("dairy"))!;
      const clean = inPune.find((d) => d.restaurant_id === dairy.restaurant_id && !d.allergens.includes("dairy"))!;
      await u.call("add_to_cart", { dish_id: clean.id, exclude_allergens: ["dairy"] });
      const r = await u.call("add_to_cart", { dish_id: dairy.id });
      const pv = await u.call("preview_order");
      report("an allergy given once is remembered for that cart", r.code === "ALLERGEN_CONFLICT" || pv.code === "ALLERGEN_CONFLICT", `add ${r.code || "ok"}, bill ${pv.code || "ok"}`);
    })(),
  ]);
}

async function limits() {
  const email = `nobody-${Date.now()}@twiggy.example`;
  const spelled = (i: number) => " ".repeat(i % 4) + (i % 2 ? email.toUpperCase() : email) + " ".repeat(i % 3);
  let last = 0;
  for (let i = 0; i < 11; i++) last = (await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: spelled(i), password: "wrong-password" }) })).status;
  report("password guesses are counted however the email is written", last === 429, `11th try: ${last}`);
  const r = await fetch(`${BASE}/api/profile`, { method: "POST", headers: { Origin: "null", "Content-Type": "application/json" }, body: "{}" });
  report("Origin: null is refused cleanly", r.status < 500, String(r.status));
}

async function headers() {
  for (const path of ["/", "/login", "/oauth/authorize"]) {
    const r = await fetch(BASE + path, { redirect: "manual" });
    report(`${path} can't be put inside another site`, /frame-ancestors 'none'/.test(r.headers.get("content-security-policy") ?? ""), "no frame-ancestors");
  }
}

async function main() {
  await Promise.all([junk(), races(), headers()]);
  await limits();
  broken.forEach((b) => console.log("BROKEN", b));
  console.log(`\n${held} held, ${broken.length} broken · ${BASE}`);
  process.exit(broken.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
