import { searchRestaurants } from "@/server/domain/search";
import { withUser } from "@/server/http/route";

export const GET = withUser(({ userId, req }) => {
  const q = new URL(req.url).searchParams;
  const num = (k: string) => (q.get(k) ? Number(q.get(k)) : undefined);
  return searchRestaurants(
    { userId },
    {
      query: q.get("q") ?? undefined,
      cuisine: q.get("cuisine") ?? undefined,
      veg_only: q.get("veg_only") === "true" || undefined,
      max_price: num("max_price"),
      min_rating: num("min_rating"),
      max_eta_minutes: num("max_eta"),
      sort: (q.get("sort") as "rating" | "eta" | "price" | "relevance" | null) ?? undefined,
      limit: 20,
    },
  );
});
