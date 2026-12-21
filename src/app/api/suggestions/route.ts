import { getSuggestions, getUsual } from "@/server/domain/memory";
import { withUser } from "@/server/http/route";

export const GET = withUser(async ({ userId }) => {
  const [usual, suggestions] = await Promise.all([getUsual({ userId }), getSuggestions({ userId }, 4)]);
  return { usual, ...suggestions };
});
