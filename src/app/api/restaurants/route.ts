import { readFilters } from "@/lib/search-filters";
import { searchRestaurants } from "@/server/domain/search";
import { withUser } from "@/server/http/route";

export const GET = withUser(({ userId, req }) => {
  const q = new URL(req.url).searchParams;
  return searchRestaurants({ userId }, { ...readFilters((k) => q.get(k)), limit: 20 });
});
