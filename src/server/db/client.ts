import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * One pooled connection per server instance (re-used across hot reloads and warm
 * serverless invocations). Works against local Postgres and Neon's pooled endpoint.
 */
const globalForDb = globalThis as unknown as { __twiggyPool?: Pool; __twiggyDb?: NodePgDatabase<typeof schema> };

function makePool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const needsSsl = /sslmode=require|neon\.tech/.test(url);
  return new Pool({
    connectionString: url,
    max: Number(process.env.DB_POOL_MAX ?? 5),
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
    ssl: needsSsl ? { rejectUnauthorized: true } : undefined,
  });
}

export function getPool(): Pool {
  if (!globalForDb.__twiggyPool) globalForDb.__twiggyPool = makePool();
  return globalForDb.__twiggyPool;
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (!globalForDb.__twiggyDb) globalForDb.__twiggyDb = drizzle(getPool(), { schema });
  return globalForDb.__twiggyDb;
}

export const db = new Proxy({} as NodePgDatabase<typeof schema>, {
  get(_t, prop) {
    const real = getDb() as unknown as Record<string | symbol, unknown>;
    const v = real[prop];
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(real) : v;
  },
});

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export { schema };
