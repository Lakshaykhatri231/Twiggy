import { describe, expect, it } from "vitest";
import { isBrowsing } from "@/server/agent/constraints";

describe("looking is not ordering", () => {
  it.each(["Dosa dikhao.", "dosa dikhao", "डोसा दिखाओ", "कुछ मीठा दिखाओ 300 रुपये तक", "kuch meetha dikha do", "show me North Indian options", "biryani options?", "which restaurants have good Chinese food?", "what do you have for dinner", "momos milega kya", "suggest something spicy", "kuch accha batao", "dal makhani dikhao", "menu dikhao"])("%s → browsing", (t) => expect(isBrowsing(t)).toBe(true));
  it.each(["one masala dosa please", "2 kadai paneer", "bill dikhao", "pehla wala add karo aur bill dikhao", "show me my cart", "cart dikhao", "ek dosa mangwa do", "show me something spicy and order it", "karo karo", "yes, place it", "Go with your top suggestion, whatever you think is best.", "track my order", "Chaat Hub 1 se ek Masala Dosa (Combo) (₹286 wala) add karo", "Sweet Corner 85 से एक Masala Dosa (₹272 वाला) जोड़ो", "veg dum biryani for one"])("%s → not browsing", (t) => expect(isBrowsing(t)).toBe(false));
});
