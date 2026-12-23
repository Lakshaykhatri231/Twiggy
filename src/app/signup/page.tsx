import type { Metadata } from "next";
import { SignupForm } from "@/components/profile/signup-form";
import { DIETS, normalizeAllergens, type Diet } from "@/server/domain/allergens";

export const metadata: Metadata = { title: "Sign up" };

/** ?diet=jain&allergens=peanut,egg comes from the leaf on the home page. Anything unknown is ignored. */
export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const { diet, allergens } = await searchParams;
  return (
    <SignupForm
      start={{
        ...(DIETS.includes(diet as Diet) ? { diet: diet as Diet } : {}),
        ...(typeof allergens === "string" ? { allergens: normalizeAllergens(allergens.split(",").slice(0, 20)).allergens } : {}),
      }}
    />
  );
}
