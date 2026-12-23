"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CopyLink } from "@/components/copy-button";
import { api, ApiError } from "@/lib/api";
import { forgetChat } from "@/lib/open-chat";
import { FriendsDietSwitch } from "./friends-diet-switch";
import type { CartData } from "@/components/genie/types";
import type { OpenGroup } from "./group-panel";

export interface CartBrief {
  items: string[];
  restaurant: { id: string; name: string } | null;
}

/**
 * First "start"; then, if the cart has food, whether that comes along, because it fixes the restaurant for everyone;
 * then how the host wants to choose the food. The last answer opens that page with the group already running.
 */
export function StartGroup({ cart }: { cart: CartBrief }) {
  const [step, setStep] = useState<"start" | "food" | "how">("start");
  /** as it is now, not when the page was opened: food may have been added in another tab */
  const [now, setNow] = useState(cart);
  const [keep, setKeep] = useState(true);
  const hasFood = now.items.length > 0 && now.restaurant != null;

  async function begin() {
    const c = await api<CartData>("/api/cart").then((c): CartBrief => ({ items: c.items.map((i) => `${i.quantity} × ${i.name}`), restaurant: c.restaurant }), () => cart);
    setNow(c);
    setKeep(true);
    setStep(c.items.length && c.restaurant ? "food" : "how");
  }

  if (step === "food") {
    const pick = (k: boolean) => {
      setKeep(k);
      setStep("how");
    };
    return (
      <div className="mt-8" role="group" aria-label="Your cart already has food">
        <p className="text-xl font-bold tracking-tight">Your cart already has food from {now.restaurant!.name}</p>
        <p className="mt-1 text-ink-soft">{now.items.join(", ")}</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <button type="button" autoFocus onClick={() => pick(true)} className="door door-genie">
            <span className="block text-xl font-extrabold">Bring this food along</span>
            <span className="mt-1 block text-sm">Everyone orders from {now.restaurant!.name}.</span>
          </button>
          <button type="button" onClick={() => pick(false)} className="door door-menu">
            <span className="block text-xl font-extrabold">Start empty</span>
            <span className="mt-1 block text-sm">Clears your cart. You can choose any restaurant.</span>
          </button>
        </div>
      </div>
    );
  }

  return step === "how" ? (
    <>
      {hasFood && (
        <p className="mt-8 text-ink-soft">
          {keep ? `Your food from ${now.restaurant!.name} comes along.` : `Your food from ${now.restaurant!.name} will be cleared.`}{" "}
          <button type="button" onClick={() => setStep("food")} className="underline">
            Change
          </button>
        </p>
      )}
      <Choice cart={keep ? now : { items: [], restaurant: null }} title="How do you want to choose the food?" start clearFirst={hasFood && !keep} />
    </>
  ) : (
    <div className="mt-8">
      <button type="button" onClick={() => void begin()} className="rounded-full bg-haldi px-7 py-3.5 text-lg font-semibold text-[#1b1b17] hover:bg-haldi-deep">
        Start a group order
      </button>
      <p className="mt-4 max-w-md text-sm text-ink-soft">
        Joining someone else’s order? Open the link they sent you. You don’t need an account.
      </p>
    </div>
  );
}

function Choice({ cart, title, start, clearFirst }: { cart: CartBrief; title: string; start?: boolean; clearFirst?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"genie" | "menu" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const menu = cart.restaurant ? `/restaurants/${cart.restaurant.id}` : "/restaurants";

  async function go(how: "genie" | "menu") {
    setBusy(how);
    setError(null);
    try {
      if (clearFirst) await api("/api/cart", { method: "DELETE" });
      if (start) await api("/api/groups", { method: "POST", json: {} });
      // an old chat is about an old order; one that has this cart's bill stays open
      if (how === "genie" && start && !cart.items.length) forgetChat();
      router.push(how === "genie" ? "/genie" : menu);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn’t start the group order. Try again.");
      setBusy(null);
    }
  }

  return (
    <div className="mt-8" role="group" aria-label={title}>
      <p className="text-xl font-bold tracking-tight">{title}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <button type="button" autoFocus={start} disabled={busy !== null} onClick={() => void go("genie")} className="door door-genie">
          <svg viewBox="0 0 48 40" aria-hidden="true" className="h-12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 5h36c2 0 3 1 3 3v18c0 2-1 3-3 3H22l-9 8v-8H6c-2 0-3-1-3-3V8c0-2 1-3 3-3Z" />
            <path d="M14 20v-5M20 22v-9M26 24V11M32 21v-7" />
          </svg>
          <span className="mt-3 block text-xl font-extrabold">{busy === "genie" ? "Opening Genie…" : "Ask Genie"}</span>
          <span className="mt-1 block text-sm">{cart.restaurant ? `Say what you’d like, and Genie adds it from ${cart.restaurant.name}.` : "Say what everyone’s in the mood for. Genie finds the restaurant and builds the cart."}</span>
        </button>
        <button type="button" disabled={busy !== null} onClick={() => void go("menu")} className="door door-menu">
          <svg viewBox="0 0 48 40" aria-hidden="true" className="h-12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 16v20h36V16M4 6h40l2 8H2ZM2 14c0 5 7 5 7 0 0 5 8 5 8 0 0 5 7 5 7 0 0 5 7 5 7 0 0 5 8 5 8 0 0 5 7 5 7 0" />
            <path d="M27 36V24h9v12M12 24h9v7h-9Z" />
          </svg>
          <span className="mt-3 block text-xl font-extrabold">{busy === "menu" ? "Opening…" : cart.restaurant ? `${cart.restaurant.name} menu` : "Browse restaurants"}</span>
          <span className="mt-1 block text-sm">{cart.restaurant ? "Pick dishes from the menu yourself." : "Look around and pick from a menu yourself."}</span>
        </button>
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl bg-mirch-50 px-3 py-2 text-sm text-mirch">{error}</p>}
    </div>
  );
}

/** The host's running group order. The page around it reloads its data while friends join and add food. */
export function RunningGroup({ group, cart, friendsFood }: { group: OpenGroup; cart: CartBrief; friendsFood: boolean }) {
  const router = useRouter();
  const [ending, setEnding] = useState(false);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 4000);
    return () => clearInterval(t);
  }, [router]);

  return (
    <>
      <div className="mt-6 max-w-md">
        <p className="text-sm font-semibold">Send this link to your friends</p>
        <CopyLink url={group.share_url} label="Group order link" />
      </div>
      {cart.restaurant && (
        <p className="mt-6 max-w-md text-sm text-ink-soft">
          Everyone orders from {cart.restaurant.name}, {cart.items.length ? "because the cart has its food" : "because the group was started there"}. To change it, end this group order and start a new one.
        </p>
      )}
      <Choice cart={cart} title={cart.items.length ? "Add more food" : "Choose the food"} />
      <div className="mt-8 max-w-md space-y-5 border-t border-leaf-200 pt-6">
        <FriendsDietSwitch token={group.token} hostDiet={group.host_diet} on={group.friends_any_diet} onChange={() => router.refresh()} />
        <p className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href={`/g/${group.token}`} className="font-medium underline">
            Lock the order and check out
          </Link>
          <button type="button" onClick={() => setEnding(true)} className="text-ink-soft underline">
            End the group order
          </button>
        </p>
        {ending && (
          <div role="alertdialog" aria-label="End the group order" className="rounded-2xl border border-leaf-200 bg-surface p-4 text-sm">
            <p>{friendsFood ? "This removes everyone’s dishes, your friends’ too, and closes the link." : "This empties your cart and closes the link."}</p>
            <div className="mt-3 flex gap-4">
              <button
                type="button"
                onClick={() => void api("/api/cart", { method: "DELETE" }).then(() => { setEnding(false); router.refresh(); }, () => {})}
                className="rounded-full border border-mirch px-4 py-1.5 font-medium text-mirch hover:bg-mirch-50"
              >
                End it
              </button>
              <button type="button" autoFocus onClick={() => setEnding(false)} className="underline">
                Keep it open
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
