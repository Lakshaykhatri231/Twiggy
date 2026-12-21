import "dotenv/config";
import { getDb, getPool } from "../src/server/db/client";
import { seedCatalog } from "../src/server/db/seed";

async function main() {
  const res = await seedCatalog(getDb());
  console.log(`Seeded ${res.restaurants} restaurants and ${res.dishes} dishes.`);
  await getPool().end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
