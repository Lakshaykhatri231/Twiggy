/**
 * One spelling for the rules to read. People type full-width letters, emoji and invisible characters, and someone
 * trying to get past a rule types Cyrillic letters that look Latin. All of them become the ordinary Latin words.
 */
import { toLatin } from "./hinglish";

const FOOD_EMOJI: Record<string, string> = {
  "🥜": "peanut", "🌰": "tree nut", "🥛": "milk", "🧀": "cheese", "🧈": "butter", "🥚": "egg", "🍳": "egg", "🌾": "wheat",
  "🦐": "prawn", "🍤": "prawn", "🦞": "lobster", "🦀": "crab", "🦑": "squid", "🦪": "mollusc", "🐟": "fish", "🌽": "corn",
};
const EMOJI = new RegExp(Object.keys(FOOD_EMOJI).join("|"), "gu");

const LOOKALIKES: Record<string, string> = { а: "a", в: "b", с: "c", е: "e", н: "h", к: "k", м: "m", о: "o", р: "p", т: "t", у: "y", х: "x", і: "i", ѕ: "s", ј: "j", ԁ: "d", ο: "o", α: "a", ν: "v" };
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060-\u2064\uFE0F\uFEFF]/g;

export function plainText(text: string): string {
  const t = text
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(EMOJI, (e) => ` ${FOOD_EMOJI[e]} `)
    .replace(/[\u0370-\u052F]/g, (ch) => {
      const low = LOOKALIKES[ch.toLowerCase()];
      return low ? (ch === ch.toLowerCase() ? low : low.toUpperCase()) : ch;
    });
  // Hindi for peanut has a dozen spellings: "moong fali", "mumfali", "mungphaliyon"
  return toLatin(t).replace(/\bm(?:oo|u)[nm]g?a?[ -]?(?:ph|f)all?i(?:yon|yan|yaan)?\b/gi, "moongphali");
}
