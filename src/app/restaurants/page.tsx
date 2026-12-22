import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar } from "@/components/shop/filter-bar";
import { Spice, VegMark } from "@/components/ui";
import { readFilters } from "@/lib/search-filters";
import { getProfile } from "@/server/domain/profile";
import { searchRestaurants } from "@/server/domain/search";
import { requirePageSession } from "@/server/http/page";

export const metadata: Metadata = { title: "Restaurants" };

export default async function RestaurantsPage({ searchParams }: PageProps<"/restaurants">) {
  const s = await requirePageSession("/restaurants");
  const sp = await searchParams;
  const filters = readFilters((k) => (typeof sp[k] === "string" ? sp[k] : undefined));
  const sort = filters.sort ?? (filters.query ? "relevance" : "eta");
  const [profile, res] = await Promise.all([getProfile(s.userId), searchRestaurants({ userId: s.userId }, { ...filters, sort, limit: 20 })]);
  const filtered = !!(filters.cuisine || filters.veg_only || filters.max_price || filters.min_rating || filters.max_eta_minutes);
  // Search keeps a restaurant the user named even when the filters leave no dish in it (Genie explains why). A list shouldn't.
  const shown = filtered ? res.results.filter((r) => r.top_matches.length) : res.results;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8">
      <h1 className="text-3xl font-extrabold tracking-tight">Restaurants in {res.city}</h1>
      <FilterBar filters={filters} sort={sort} vegProfile={["veg", "jain"].includes(profile.diet)} active={filtered || !!filters.query} />
      <p className="mt-3 text-sm text-ink-soft">
        {shown.length} restaurant{shown.length === 1 ? "" : "s"}
        {res.excluded_for_your_safety ? `. ${res.excluded_for_your_safety} dishes hidden because they don’t fit your diet or allergies${filters.veg_only ? ", or aren’t vegetarian" : ""}.` : "."}
      </p>
      {res.notes.map((n) => (
        <p key={n} className="mt-2 text-sm text-ink-soft">
          {n.replace(/ (Tell the user|Offer these).*$/, "").replace(/ask the user which one they meant before ordering\./, "")}
        </p>
      ))}

      <ul className="mt-6 grid md:grid-cols-2 gap-x-8">
        {shown.map((r) => (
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
