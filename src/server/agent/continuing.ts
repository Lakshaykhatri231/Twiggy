/**
 * The cart was filled outside this chat (on the menu pages, by friends, or in an earlier chat). Genie's first reply
 * then opens with one line about it. Code writes that line, so it is always there and its numbers are always right.
 */
import type { Language } from "@/lib/language";
import { toLatin } from "../domain/hinglish";
import type { DishRow } from "../domain/catalog";
import { checkDish, type Constraints } from "../domain/guardrails";
import { toDishLike } from "../domain/search";
import type { Intent } from "./intent";
import type { GenieState } from "./state";

interface Cart {
  empty: boolean;
  cart_id: string | null;
  restaurant: { name: string } | null;
  item_count: number;
  total: number;
}

export interface CartMenu {
  /** every kind of dish the restaurant sells */
  sells: string[];
  /** the ones the user just named that suit them, with ids, so the model can't pick a neighbour from a long menu */
  named: { dish_id: string; name: string; price: number }[];
}

export function cartMenu(menu: DishRow[], userText: string, c: Constraints): CartMenu {
  const words = ` ${toLatin(userText).toLowerCase().replace(/[^a-z]+/g, " ")} `;
  const names = [...new Set(menu.map((d) => d.baseName))];
  const said = names.filter((n) => new RegExp(` ${n.toLowerCase().replace(/[^a-z]+/g, " ").trim()}s? `).test(words));
  // "mysore masala dosa" also contains "masala dosa": keep only the longer name
  const exact = said.filter((n) => !said.some((o) => o !== n && o.toLowerCase().includes(n.toLowerCase())));
  return { sells: names, named: menu.filter((d) => exact.includes(d.baseName) && checkDish(toDishLike(d), c).ok).map((d) => ({ dish_id: d.id, name: d.name, price: d.price })) };
}

/** Said once: a cart this chat has already mentioned or worked on is not news. */
export function cartIsNew(state: GenieState, cart: Cart): boolean {
  return !cart.empty && cart.restaurant != null && state.cartSeen?.id !== cart.cart_id;
}

const CLEAR = /\b(start(ing)? (it )?(all )?(a )?(over|fresh|again|new|afresh|from scratch)|(start|begin|place|make|create|do|want|need|have) (a |an |the )?(new|fresh) order|^(ok |okay |please )*(a )?(new|fresh|naya|nayi|naye|dusra|doosra) order( please)?[.!]*$|(naya|nayi|naye|dusra|doosra) order (shuru|karo|kar|karna|banao|chahiye|dena|do)|(clear|empty|khali|saaf|reset) (the |my |our |this |whole |everyone'?s )*(cart|order|everything|all|it|sab|karo|kar)|cart (ko )?(khali|saaf|clear|empty|reset)|(sab|sabkuch|sab kuch) (hata|nikal|clear)|(naya|naye) se|(phir|fir) se (shuru|start|banao))(?![a-z])/;

const NOT_A_REQUEST = /\?|\b(track|where|status|cancel|kahan|tomorrow|later|kal|baad|don'?t|do not|not|never|without|no|nahi|nahin|mat|na)\b/;

/** The user asks to drop what is in the cart, in English, Hinglish or Hindi. "Don't clear it" and questions are not that. */
export function asksToClear(text: string): boolean {
  const t = toLatin(text).toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ");
  return CLEAR.test(t) && !NOT_A_REQUEST.test(t);
}

/** "Continuing…" when they act on the cart, "still in your cart" when they are only looking or asking. */
export function headsUp(cart: Cart, intent: Intent, language: Language): string {
  const total = `₹${cart.total.toLocaleString("en-IN")}`;
  const [n, r] = [cart.item_count, cart.restaurant!.name];
  const act = intent === "act";
  if (language === "hinglish") return act ? `Aapka ${r} wala order aage badha rahe hain (${n} ${n === 1 ? "item" : "items"}, ${total}).` : `Aapka ${r} wala order (${n} ${n === 1 ? "item" : "items"}, ${total}) abhi bhi cart mein hai.`;
  if (language === "hi") return act ? `आपका ${r} वाला ऑर्डर आगे बढ़ा रहे हैं (${n} आइटम, ${total}).` : `आपका ${r} वाला ऑर्डर (${n} आइटम, ${total}) अभी भी कार्ट में है।`;
  const items = `${n} ${n === 1 ? "item" : "items"}, ${total}`;
  return act ? `Continuing your ${r} order (${items}).` : `Your ${r} order (${items}) is still in your cart.`;
}
