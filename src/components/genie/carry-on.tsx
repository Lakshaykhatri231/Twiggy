"use client";

import { useState } from "react";
import { rupees } from "@/lib/api";
import type { Language } from "@/lib/language";
import type { CartData } from "./types";

const SAY: Record<Language, { more: (r: string) => string; bill: string }> = {
  en: { more: (r) => `What else can I add from ${r}?`, bill: "Show me the bill" },
  hinglish: { more: (r) => `${r} se aur kya add kar sakte hain?`, bill: "Bill dikhao" },
  hi: { more: (r) => `${r} से और क्या जोड़ सकते हैं?`, bill: "बिल दिखाओ" },
};

/** Who has what, the host first. */
function byPerson(cart: CartData) {
  const people = new Map<string, string[]>();
  for (const i of cart.items) {
    const who = i.added_by ?? "";
    people.set(who, [...(people.get(who) ?? []), `${i.quantity} × ${i.name}`]);
  }
  return [...people].sort(([a], [b]) => Number(a !== "") - Number(b !== ""));
}

/**
 * Food is in the cart that this chat doesn't know about yet: picked on a menu page, or by friends. The buttons are
 * shortcuts; typing works too, and then Genie's reply opens with one line about this order (server/agent/continuing.ts).
 */
export function CarryOn({ cart, friends, lang, heading: Heading, onSend, onClear }: { cart: CartData; friends: string[]; lang: Language; heading: "h1" | "h2"; onSend: (text: string) => void; onClear: () => Promise<unknown> }) {
  const [asking, setAsking] = useState(false);
  const r = cart.restaurant?.name ?? "";
  const people = byPerson(cart);
  const friendsFood = cart.items.some((i) => i.added_by);
  const waiting = friends.filter((f) => !people.some(([who]) => who === f));
  const big = Heading === "h1";

  return (
    <section aria-label="Your order so far" className={big ? "pt-8 sm:pt-14" : "border-t border-dashed border-leaf-200 pt-6"}>
      <Heading className={big ? "text-balance text-4xl font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-5xl" : "text-2xl font-extrabold tracking-tight"}>Carry on with your order from {r}?</Heading>
      <dl className="mt-5 max-w-lg space-y-1.5">
        {people.map(([who, dishes]) => (
          <div key={who} className="flex gap-3">
            <dt className="w-20 shrink-0 truncate font-semibold">{who || "You"}</dt>
            <dd>{dishes.join(", ")}</dd>
          </div>
        ))}
        {waiting.length > 0 && <p className="text-sm text-ink-soft">Nothing yet from {waiting.join(", ")}.</p>}
        <div className="flex gap-3 border-t border-leaf-200 pt-2">
          <dt className="w-20 shrink-0 font-semibold">Total</dt>
          <dd className="font-semibold tabular-nums">{rupees(cart.total)}</dd>
        </div>
      </dl>
      {cart.restaurant?.accepting_orders === false && <p className="mt-3 text-sm text-mirch">{r} isn’t taking orders right now.</p>}

      {asking ? (
        <div role="alertdialog" aria-label="End the group order" onKeyDown={(e) => e.key === "Escape" && setAsking(false)} className="mt-6 max-w-lg rounded-2xl border border-leaf-200 bg-surface p-4">
          <p>{friendsFood ? "This removes everyone’s dishes, your friends’ too, and closes the group link." : "This empties your cart and closes the group link."}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" autoFocus onClick={() => setAsking(false)} className="rounded-full bg-leaf-700 px-5 py-2 font-medium text-leaf-50 hover:bg-leaf-800">
              Keep the group order
            </button>
            <button type="button" onClick={() => void onClear()} className="rounded-full border border-mirch px-5 py-2 font-medium text-mirch hover:bg-mirch-50">
              Clear it and start fresh
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={() => onSend(SAY[lang].more(r))} className="rounded-full bg-haldi px-5 py-2.5 font-semibold text-[#1b1b17] hover:bg-haldi-deep">
            Add more from here
          </button>
          <button type="button" onClick={() => onSend(SAY[lang].bill)} className="rounded-full bg-leaf-700 px-5 py-2.5 font-medium text-leaf-50 hover:bg-leaf-800">
            Show me the bill
          </button>
          <button type="button" onClick={() => (cart.is_group_cart ? setAsking(true) : void onClear())} className="rounded-full border border-leaf-700 px-5 py-2.5 font-medium hover:bg-leaf-100">
            Start fresh
          </button>
        </div>
      )}
      <p className="mt-4 text-sm text-ink-soft">Or just tell Genie what you want below. Nothing is ordered until you’ve seen the bill and said yes.</p>
    </section>
  );
}
