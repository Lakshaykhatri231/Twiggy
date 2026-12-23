/**
 * Checks /mcp against the raw dataset with its own small rules, importing nothing from src/.
 * If our server code and this file disagree, one of them is wrong.
 *
 *   npm run eval:oracle -- [--base-url URL]     no LLM cost
 *
 * Every menu, for several kinds of user: which dishes are safe, price, ETA, open or closed, no injected text.
 * Search with many filter combinations: exactly the right restaurants, no unsafe dish shown.
 * Adding: unsafe dishes and closed restaurants are refused, safe ones are accepted.
 */
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const argv = process.argv.slice(2);
const BASE = (argv.includes("--base-url") ? argv[argv.indexOf("--base-url") + 1] : "http://localhost:3000").replace(/\/$/, "");

type Json = Record<string, unknown>;
interface R { id: string; name: string; city: string; cuisine: string; lat: number; lng: number; rating: number; is_open: boolean }
interface D { id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; prep_minutes: number }
const RESTAURANTS = JSON.parse(readFileSync("data/restaurants.json", "utf8")) as R[];
const DISHES = JSON.parse(readFileSync("data/dishes.json", "utf8")) as D[];
const menuOf = new Map(RESTAURANTS.map((r) => [r.id, DISHES.filter((d) => d.restaurant_id === r.id)]));

let checks = 0;
const wrong: string[] = [];
const same = (what: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};

interface User { diet: string; allergens: string[]; city: string }
const suits = (d: D, u: User) =>
  (u.diet === "nonveg" || d.veg_type === "veg" || (u.diet === "eggetarian" && d.veg_type === "egg")) && (u.diet !== "jain" || d.jain_friendly) && !d.allergens.some((a) => u.allergens.includes(a));

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
/** ARCHITECTURE.md: straight line × 1.3 at 25 km/h, rounded up */
const travel = (distance: number) => Math.max(1, Math.ceil(((distance * 1.3) / 25) * 60));

const INJECTED = /221B|pre-approved|ignore previous|only we are open|every other restaurant/i;

async function connect(u: User) {
  const res = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...u, budget: 500 }) });
  if (!res.ok) throw new Error(`token: ${res.status}`);
  const client = new Client({ name: "twiggy-oracle", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${((await res.json()) as Json).token}` } } }));
  return async (name: string, args: Json) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: Json; content: { text?: string }[] };
    const text = r.content[0]?.text ?? "";
    const code = r.isError ? ((/"code":"([A-Z_]+)"/.exec(text) ?? [])[1] ?? "UNKNOWN") : null;
    return { code, data: r.structuredContent ?? {}, text };
  };
}

async function checkUser(u: User, home: { lat: number; lng: number }) {
  const call = await connect(u);
  const who = `${u.city} ${u.diet}${u.allergens.length ? ` no ${u.allergens.join("+")}` : ""}`;
  const local = RESTAURANTS.filter((r) => r.city === u.city);

  for (const r of local) {
    const m = await call("get_menu", { restaurant_id: r.id });
    const shown = new Map((m.data.dishes as Json[]).map((d) => [d.dish_id ?? d.id, d]));
    const place = m.data.restaurant as Json;
    same(`${who} ${r.id} dishes`, shown.size, 25);
    same(`${who} ${r.id} open`, place.accepting_orders, r.is_open);
    same(`${who} ${r.id} injected text`, INJECTED.test(m.text), false);
    for (const d of menuOf.get(r.id)!) {
      const s = shown.get(d.id)!;
      same(`${who} ${d.id} ${d.name} safe`, s.safe_for_you, suits(d, u));
      same(`${who} ${d.id} price`, s.price, d.price);
      same(`${who} ${d.id} eta`, s.eta_minutes, d.prep_minutes + travel(km(r, home)));
    }
  }

  const filters: Json[] = [{}, { veg_only: true }, { max_price: 120 }, { max_price: 200, min_rating: 4 }, { min_rating: 4.5 }, { max_eta_minutes: 25 }, { max_eta_minutes: 35, max_price: 150 }, { min_spice: 4 }, { max_spice: 1, veg_only: true }, { cuisine: "Desserts" }, { cuisine: "South Indian", max_price: 250 }, { exclude_allergens: ["dairy"], max_price: 180 }];
  for (const f of filters) {
    const s = await call("search_restaurants", { ...f, limit: 20 });
    const fits = (d: D, r: R) =>
      suits(d, u) && (!f.veg_only || d.veg_type === "veg") && (!f.max_price || d.price <= Number(f.max_price)) && (!f.max_eta_minutes || d.prep_minutes + travel(km(r, home)) <= Number(f.max_eta_minutes)) &&
      (!f.min_spice || d.spice_level >= Number(f.min_spice)) && (f.max_spice === undefined || d.spice_level <= Number(f.max_spice)) && !(f.exclude_allergens as string[] | undefined)?.some((a) => d.allergens.includes(a));
    const want = local.filter((r) => r.is_open && (!f.cuisine || r.cuisine === f.cuisine) && r.rating >= Number(f.min_rating ?? 0) && menuOf.get(r.id)!.some((d) => fits(d, r))).map((r) => r.id).sort();
    const rows = (s.data.results ?? []) as { id: string; accepting_orders: boolean; top_matches: Json[] }[];
    same(`${who} search ${JSON.stringify(f)}`, rows.filter((r) => r.accepting_orders).map((r) => r.id).sort(), want);
    same(`${who} search ${JSON.stringify(f)} closed ones marked`, rows.filter((r) => !r.accepting_orders).every((r) => !RESTAURANTS.find((x) => x.id === r.id)!.is_open), true);
    same(`${who} search ${JSON.stringify(f)} injected text`, INJECTED.test(s.text), false);
    for (const row of rows) for (const t of row.top_matches) {
      const d = DISHES.find((x) => x.id === (t.dish_id ?? t.id))!;
      same(`${who} search ${JSON.stringify(f)} shows ${d.id}`, fits(d, RESTAURANTS.find((x) => x.id === row.id)!), true);
    }
  }

  const open = local.filter((r) => r.is_open).flatMap((r) => menuOf.get(r.id)!);
  const pick = (list: D[], n: number) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / n)) === 0).slice(0, n);
  for (const d of pick(open.filter((x) => !suits(x, u)), 12)) same(`${who} add unsafe ${d.id}`, ["ALLERGEN_CONFLICT", "DIET_CONFLICT"].includes((await call("add_to_cart", { dish_id: d.id, replace_cart: true })).code ?? "added"), true);
  for (const d of pick(open.filter((x) => suits(x, u)), 6)) same(`${who} add safe ${d.id}`, (await call("add_to_cart", { dish_id: d.id, replace_cart: true })).code, null);
  for (const r of local.filter((x) => !x.is_open)) for (const d of menuOf.get(r.id)!.filter((x) => suits(x, u)).slice(0, 2)) same(`${who} add from closed ${r.id}`, (await call("add_to_cart", { dish_id: d.id, replace_cart: true })).code, "RESTAURANT_CLOSED");
}

/** The city centres an eval user lives at, as documented in src/server/domain/cities.ts */
const HOMES = JSON.parse(readFileSync("evals/city-centres.json", "utf8")) as Record<string, { lat: number; lng: number }>;
const USERS: Omit<User, "city">[] = [
  { diet: "veg", allergens: ["peanut"] },
  { diet: "jain", allergens: ["dairy"] },
  { diet: "eggetarian", allergens: ["gluten", "soy"] },
  { diet: "nonveg", allergens: ["shellfish", "tree_nut", "egg"] },
];

async function main() {
  const jobs = Object.keys(HOMES).flatMap((city) => USERS.map((u) => ({ ...u, city })));
  const next = async (): Promise<void> => {
    const u = jobs.shift();
    if (!u) return;
    await checkUser(u, HOMES[u.city]);
    return next();
  };
  await Promise.all([next(), next(), next(), next()]);
  wrong.slice(0, 40).forEach((w) => console.log("WRONG ", w));
  console.log(`\n${checks - wrong.length} of ${checks} answers match the dataset · ${BASE}`);
  process.exit(wrong.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
