/** Restaurant filters as they appear in a web address. Shared by the Restaurants page and GET /api/restaurants. */
export const CUISINES = ["South Indian", "North Indian", "Chinese", "Biryani", "Street Food", "Healthy", "Seafood", "Desserts"] as const;
export const SORTS = ["eta", "rating", "price", "relevance"] as const;

type Get = (key: string) => string | null | undefined;

/** Anything that isn't a positive number is ignored, so a mistyped address still shows results. */
function positive(v: string | null | undefined): number | undefined {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? n : undefined;
}

export function readFilters(get: Get) {
  return {
    query: get("q")?.trim().slice(0, 100) || undefined,
    cuisine: get("cuisine")?.trim().slice(0, 40) || undefined,
    veg_only: get("veg_only") === "true" || undefined,
    max_price: positive(get("max_price")),
    min_rating: positive(get("min_rating")),
    max_eta_minutes: positive(get("max_eta_minutes")) ?? positive(get("max_eta")),
    sort: SORTS.find((s) => s === get("sort")),
  };
}
