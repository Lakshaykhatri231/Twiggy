import { sql } from "drizzle-orm";
import { db } from "../db/client";
import { TwiggyError } from "../domain/errors";

/** Fixed-window limiter backed by Postgres (works across serverless instances). */
export async function rateLimit(key: string, limit: number, windowSec: number) {
  const windowStart = new Date(Math.floor(Date.now() / (windowSec * 1000)) * windowSec * 1000);
  const res = await db.execute<{ count: number }>(sql`
    insert into rate_limits (key, window_start, count) values (${key}, ${windowStart}, 1)
    on conflict (key, window_start) do update set count = rate_limits.count + 1
    returning count`);
  const count = Number(res.rows[0]?.count ?? 1);
  if (count > limit) {
    throw new TwiggyError("RATE_LIMITED", `Too many requests. Try again in a little while.`, {
      details: { limit, window_seconds: windowSec },
    });
  }
}

export function clientIp(req: Request) {
  return (
    req.headers.get("x-real-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local"
  );
}
