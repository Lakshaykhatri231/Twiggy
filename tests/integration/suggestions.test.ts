import { afterAll, describe, expect, it, vi } from "vitest";
import { catalog } from "@/server/domain/catalog";
import { getSuggestions } from "@/server/domain/memory";
import { getPool } from "@/server/db/client";
import { makeUser } from "../helpers";

afterAll(async () => {
  vi.unstubAllGlobals();
  await getPool().end();
});

const at = (hour: number) => new Date(`2026-12-20T${String(hour).padStart(2, "0")}:00:00+05:30`);
/** Weather is cached per city, so each kind of weather here uses its own city. */
const weather = (temperature_2m: number, precipitation: number, weather_code: number) =>
  vi.stubGlobal("fetch", async () => Response.json({ current: { temperature_2m, precipitation, weather_code } }));

describe("suggestions by time and weather", () => {
  it.each([
    ["Mumbai", 24, 4, 63, /rainy in Mumbai/, ["Vada Pav", "Pav Bhaji", "Medu Vada", "Masala Dosa", "Chole Bhature", "Idli Sambar", "Gulab Jamun"]],
    ["Chennai", 36, 0, 0, /36°C in Chennai/, ["Fruit Custard", "Rasmalai", "Quinoa Salad", "Sprouts Chaat", "Paneer Tikka Salad", "Lemon Rice"]],
    ["Delhi", 9, 0, 0, /cool 9°C in Delhi/, ["Dal Makhani", "Gulab Jamun", "Chole Bhature"]],
  ] as const)("%s at %i°C", async (city, temp, rain, code, headline, dishes) => {
    weather(temp, rain, code);
    const s = await getSuggestions({ ...(await makeUser({ diet: "veg", allergens: [], city, budget: 500 })), now: at(20) });
    expect(s.headline).toMatch(headline);
    expect(dishes.some((d) => s.suggestions[0].name.startsWith(d)), s.suggestions[0].name).toBe(true);
  });

  it("changes with the time of day, and still works when the weather can't be read", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const [morning, evening] = [await getSuggestions({ ...ctx, now: at(9) }), await getSuggestions({ ...ctx, now: at(16) })];
    expect(morning).toMatchObject({ meal_slot: "breakfast", weather: null });
    expect(evening.meal_slot).toBe("snacks");
    expect(morning.suggestions.map((d) => d.name)).not.toEqual(evening.suggestions.map((d) => d.name));
  });

  it("uses the weather and meal the user named, without claiming it is so outside", async () => {
    weather(25, 0, 2);
    const ctx = await makeUser({ diet: "veg", allergens: [], city: "Hyderabad", budget: 500 });
    const rainy = await getSuggestions({ ...ctx, now: at(9) }, 5, { weather: "rainy", meal: "snacks" });
    expect(rainy.meal_slot).toBe("snacks");
    expect(rainy.headline).toBe("Good for rainy weather, in Hyderabad (right now it's 25°C, partly cloudy)");
    const blr = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const top = await getSuggestions({ ...blr, now: at(9) }, 3, { weather: "rainy", meal: "snacks" });
    expect(top.suggestions.some((d) => /Vada Pav|Pav Bhaji/.test(d.name))).toBe(true); // suits both the rain and the hour
    const hot = await getSuggestions({ ...ctx, now: at(9) }, 5, { weather: "hot" });
    expect(hot.suggestions.map((d) => d.name)).not.toEqual(rainy.suggestions.map((d) => d.name));
  });

  it("gives Genie the rating and a spice word, and only safe dishes within budget", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    const s = await getSuggestions({ ...(await makeUser({ diet: "veg", allergens: ["peanut", "dairy"], city: "Bengaluru", budget: 300 })), now: at(16) });
    const snap = await catalog();
    expect(s.suggestions.length).toBeGreaterThan(0);
    for (const x of s.suggestions) {
      const d = snap.dishById.get(x.dish_id)!;
      expect(x.restaurant_rating).toBe(snap.restaurantById.get(x.restaurant_id)!.rating);
      expect(x.spice_label).toBe(d.spiceLevel >= 4 ? "very spicy" : d.spiceLevel >= 2 ? "medium spicy" : null);
      expect(d.vegType).toBe("veg");
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.allergens.some((a) => ["peanut", "dairy"].includes(a))).toBe(false);
    }
  });
});
