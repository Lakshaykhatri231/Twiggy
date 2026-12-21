import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { seedCatalog } from "../src/server/db/seed";

export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://lakshaykhatri@localhost:5432/twiggy_test";
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: "drizzle" });
  // seedCatalog only needs insert(); the schema-less drizzle instance is fine here
  await seedCatalog(db as never);
  await pool.end();
}
