import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar } from "@/components/shop/filter-bar";
import { ShopFront } from "@/components/shop/shop-front";
import { Spice, VegMark } from "@/components/ui";
import { readFilters } from "@/lib/search-filters";
import { GroupBanner } from "@/components/group/group-banner";
import { openGroup } from "@/server/domain/groups";
import { getProfile } from "@/server/domain/profile";
import { searchForPage, type PageSearch } from "@/server/agent/similar";
import { requirePageSession } from "@/server/http/page";

export const metadata: Metadata = { title: "Restaurants" };

export default async function RestaurantsPage({ searchParams }: PageProps<"/restaurants">) {
  const s = await requirePageSession("/restaurants");
  const sp = await searchParams;
  const filters = readFilters((k) => (typeof sp[k] === "string" ? sp[k] : undefined));
  const sort = filters.sort ?? (filters.query ? "relevance" : "eta");
  const [profile, group, { match, found: res, hidden }] = await Promise.all([getProfile(s.userId), openGroup(s.userId), searchForPage({ userId: s.userId }, { ...filters, sort, limit: 20 })]);
  const filtered = !!(filters.cuisine || filters.veg_only || filters.max_price || filters.min_rating || filters.max_eta_minutes);
  // Search keeps a restaurant the user named even when the filters leave no dish in it (Genie explains why). A list shouldn't.
  const shown = filtered ? res.results.filter((r) => r.top_matches.length) : res.results;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8">
      <h1 className="text-3xl font-extrabold tracking-tight">Restaurants in {res.city}</h1>
      {group && <GroupBanner restaurant={group.restaurant} friends={group.friends} className="mt-4" />}
      <FilterBar filters={filters} sort={sort} vegProfile={["veg", "jain"].includes(profile.diet)} active={filtered || !!filters.query} />
      {match === "exact" && shown.length > 0 ? (
        <>
          <p className="mt-3 text-sm text-ink-soft">
            {shown.length} restaurant{shown.length === 1 ? "" : "s"}
            {res.excluded_for_your_safety ? `. ${res.excluded_for_your_safety} dishes hidden because they don’t fit your diet or allergies${filters.veg_only ? ", or aren’t vegetarian" : ""}.` : "."}
          </p>
          {res.notes.filter((n) => /is closed and not accepting|^No restaurant is named/.test(n)).map((n) => (
            <p key={n} className="mt-2 text-sm text-ink-soft">
              {n.replace(/ Tell the user.*$/, "").replace(/; ask the user.*$/, ".")}
            </p>
          ))}
        </>
      ) : (
        <SearchMessage query={filters.query ?? (res.sold_in_cities.length ? filters.cuisine : undefined)} city={res.city} elsewhere={res.sold_in_cities} match={match} hidden={hidden} dishes={[...new Set(shown.flatMap((r) => r.top_matches.map((d) => d.name.split(" (")[0])))]} />
      )}

      <ul className="mt-6 grid gap-6 md:grid-cols-2">
        {shown.map((r) => (
          <li key={r.id} className="grid">
            <ShopFront
              cuisine={r.cuisine}
              open={r.accepting_orders}
              className="shop-link"
              board={
                <>
                  <p className="text-[13px]">{r.cuisine}</p>
                  <h2 className="pr-20 text-[1.6rem] font-extrabold leading-tight tracking-tight text-[#f7c52b]">
                    {/* the link covers the whole card */}
                    <Link href={`/restaurants/${r.id}`} className="after:absolute after:inset-0 after:z-10">
                      {r.name}
                    </Link>
                  </h2>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] tabular-nums">
                    <span className="rounded-md bg-[#f7c52b] px-1.5 py-0.5 font-bold text-[#1b1b17]">★ {r.rating.toFixed(1)}</span>
                    {r.eta_minutes != null && r.accepting_orders && <span>{r.eta_minutes} min</span>}
                    <span>{r.distance_km} km away</span>
                  </p>
                </>
              }
            >
              {r.accepting_orders ? (
                <>
                  <ul className="flex-1">
                    {r.top_matches.map((d) => (
                      <li key={d.dish_id} className="flex items-baseline gap-2 px-4 py-1.5 text-[15px]">
                        <span className="self-center">
                          <VegMark type={d.veg_type} />
                        </span>
                        <span className="min-w-0 truncate font-medium">{d.name}</span>
                        <Spice level={d.spice_level} />
                        <span aria-hidden="true" className="leader" />
                        <span className="font-semibold tabular-nums">₹{d.price}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="px-4 pb-3.5 pt-2 text-sm font-semibold text-leaf-700">
                    {r.matching_dish_count > r.top_matches.length ? `See all ${r.matching_dish_count} dishes for you` : "See the menu"} <span aria-hidden="true">→</span>
                  </p>
                </>
              ) : (
                <div className="grid min-h-28 flex-1 place-items-center pb-5">
                  <p className="-rotate-3 rounded-lg border-2 border-[#1b1b17] bg-[#f4f1e6] px-5 py-1.5 text-lg font-extrabold text-[#1b1b17] shadow-md">Closed now</p>
                </div>
              )}
            </ShopFront>
          </li>
        ))}
      </ul>
    </main>
  );
}

/** Said plainly when the search has no exact match, so similar food never passes for what was asked. */
function SearchMessage({ query, match, hidden, dishes, city, elsewhere }: { city: string; elsewhere: string[]; query?: string; match: PageSearch["match"]; hidden: PageSearch["hidden"]; dishes: string[] }) {
  const title = !query
    ? "No restaurant fits these filters."
    : match === "unchecked"
      ? `We couldn’t check for “${query}” just now. Please search again.`
      : elsewhere.length
      ? `There’s no “${query}” in ${city} yet. We have it in ${new Intl.ListFormat("en-IN").format(elsewhere)}.`
      : match === "unavailable" || match === "exact"
      ? `Nothing for “${query}” fits your diet, allergies, area and filters right now.`
      : dishes.length
        ? `We don’t have “${query}” yet.`
        : `We don’t have “${query}”, or anything close to it that suits you.`;
  return (
    <div role="status" className="mt-6">
      <p className="text-xl font-bold tracking-tight">{title}</p>
      {dishes.length > 0 ? (
        <p className="mt-1 text-ink-soft">
          If you’d like to explore something similar: {dishes.slice(0, 5).join(", ")}.
        </p>
      ) : (
        <p className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-leaf-700">
          <Link href="/restaurants" className="underline">See all restaurants</Link>
          <Link href="/genie" className="underline">Ask Genie for ideas</Link>
        </p>
      )}
      {hidden.length > 0 && <p className="mt-2 text-sm text-ink-soft">Hidden for your safety: {hidden.map((h) => `${h.name} (${h.why})`).join(", ")}.</p>}
    </div>
  );
}
