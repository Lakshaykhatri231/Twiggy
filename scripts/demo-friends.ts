/**
 * Test accounts for trying group orders as different friends: npm run db:friends
 * Safe to run again: it puts each profile back as listed here and touches no other account.
 * The password is public on purpose. These accounts hold nothing private.
 */
import "dotenv/config";
import { createUser, findUserByEmail, parseProfileInput, updateProfile } from "../src/server/auth/users";
import { getPool } from "../src/server/db/client";

export const DEMO_PASSWORD = "twiggy-friend";
export const DEMO_FRIENDS = [
  { name: "Rohan", email: "rohan@twiggy.example", diet: "nonveg", allergens: [] },
  { name: "Meera", email: "meera@twiggy.example", diet: "jain", allergens: [] },
  { name: "Kabir", email: "kabir@twiggy.example", diet: "nonveg", allergens: ["peanut"] },
  { name: "Priya", email: "priya@twiggy.example", diet: "eggetarian", allergens: ["dairy"] },
];

async function main() {
  for (const f of DEMO_FRIENDS) {
    const profile = parseProfileInput({ diet: f.diet, allergens: f.allergens, city: "Pune", budget: 500 });
    const existing = await findUserByEmail(f.email);
    if (existing) await updateProfile(existing.id, profile);
    else await createUser({ name: f.name, email: f.email, password: DEMO_PASSWORD, profile });
    console.log(`${f.email}  ${DEMO_PASSWORD}  ${f.diet}${f.allergens.length ? `, allergic to ${f.allergens.join(", ")}` : ""}`);
  }
}

main()
  .then(() => getPool().end())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
