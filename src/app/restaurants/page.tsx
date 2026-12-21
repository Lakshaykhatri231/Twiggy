import type { Metadata } from "next";
import Link from "next/link";
import { Spice, VegMark } from "@/components/ui";
import { searchRestaurants } from "@/server/domain/search";
import { requirePageSession } from "@/server/http/page";

export const metadata: Metadata = { title: "Restaurants" };

export default async function RestaurantsPage({ searchParams }: PageProps<"/restaurants">) {
  const s = await requirePageSession("/restaurants");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const sort = (["rating", "eta", "price", "relevance"] as const).find((x) => x === sp.sort) ?? (q ? "relevance" : "eta");
  const res = await searchRestaurants({ userId: s.userId }, { query: q || undefined, sort, limit: 20 });

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8">
      <h1 className="text-3xl font-extrabold tracking-tight">Restaurants in {res.city}</h1>
      <form className="mt-5 flex flex-wrap gap-2" role="search">
        <label htmlFor="q" className="sr-only">
          Search dishes or restaurants
        </label>
        <input
          id="q"
          name="q"
          defaultValue={q}
          placeholder="Dosa, biryani, something spicy…"
          className="min-w-0 flex-1 rounded-full border border-leaf-200 bg-surface px-4 py-2 focus:border-leaf-700 focus:outline-none"
        />
        <select name="sort" defaultValue={sort} className="rounded-full border border-leaf-200 bg-surface px-3 py-2 text-sm" aria-label="Sort by">
          <option value="eta">Fastest</option>
          <option value="rating">Top rated</option>
          <option value="price">Cheapest</option>
          <option value="relevance">Best match</option>
        </select>
        <button className="rounded-full bg-leaf-700 px-5 py-2 text-sm font-medium text-leaf-50 hover:bg-leaf-800">Search</button>
      </form>
      <p className="mt-3 text-sm text-ink-soft">
        {res.total} restaurant{res.total === 1 ? "" : "s"}
        {res.excluded_for_your_safety ? `. ${res.excluded_for_your_safety} dishes hidden because they don’t fit your diet or allergies.` : "."}
      </p>
      {res.notes.map((n) => (
        <p key={n} className="mt-2 text-sm text-ink-soft">
          {n.replace(/ Tell the user.*$/, "").replace(/ask the user which one they meant before ordering\./, "")}
        </p>
      ))}

      <ul className="mt-6 grid md:grid-cols-2 gap-x-8">
        {res.results.map((r) => (
          <li key={r.id} className={`border-t border-leaf-200 py-4 ${r.accepting_orders ? "" : "opacity-60"}`}>
            <div className="flex items-baseline justify-between gap-3">
              <Link href={`/restaurants/${r.id}`} className="text-lg font-bold tracking-tight hover:underline">
                {r.name}
              </Link>
              <span className="text-sm tabular-nums text-ink-soft">
                ★ {r.rating.toFixed(1)}
                {r.eta_minutes != null && ` · ${r.eta_minutes} min`}
              </span>
            </div>
            <p className="text-sm text-ink-soft">
              {r.cuisine}, {r.distance_km} km away
              {!r.accepting_orders && <span className="text-mirch"> · Not taking orders now</span>}
            </p>
            <ul className="mt-2 space-y-1">
              {r.top_matches.map((d) => (
                <li key={d.dish_id} className="flex items-center gap-2 text-sm">
                  <VegMark type={d.veg_type} />
                  <span className="flex-1 truncate">{d.name}</span>
                  <Spice level={d.spice_level} />
                  <span className="w-12 text-right tabular-nums">₹{d.price}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </main>
  );
}
