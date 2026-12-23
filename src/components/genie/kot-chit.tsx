"use client";

import { useEffect, useState } from "react";
import { rupees } from "@/lib/api";
import type { CartData, PreviewData } from "./types";

/** Said next to a friend's dish, so a vegetarian host sees it before paying */
const MEAT: Record<string, string> = { nonveg: " · non-veg", egg: " · egg" };

/** The kitchen order ticket: live cart. Prints a new line whenever the cart changes. */
export function KotChit({ cart, onGroup, groupOpen, onEmpty }: { cart: CartData | null; onGroup?: () => void; /** the invite link is already on screen */ groupOpen?: boolean; onEmpty?: () => void }) {
  if (!cart || cart.empty) {
    return (
      <div className="chit px-5 py-6 text-[13px] leading-6">
        <p className="font-semibold">KOT</p>
        <div className="chit-rule my-2" />
        <p className="text-[#6b6a60]">Nothing on the ticket yet. Tell Genie what you feel like eating.</p>
      </div>
    );
  }
  return (
    <div className="chit px-5 py-5 text-[13px] leading-6" aria-live="polite">
      <p className="font-semibold flex justify-between gap-2">
        <span>KOT · {cart.restaurant?.name}</span>
        <span className="text-[#6b6a60] font-normal">{cart.restaurant?.id}</span>
      </p>
      <div className="chit-rule my-2" />
      <ul>
        {cart.items.map((i) => (
          <li key={`${i.dish_id}-${i.quantity}-${i.added_by ?? ""}`} className="print-in flex justify-between gap-3">
            <span>
              {i.quantity} × {i.name}
              {i.added_by && <span className="block text-[11px] text-[#6b6a60]">added by {i.added_by}{MEAT[i.veg_type ?? ""] ?? ""}</span>}
            </span>
            <span className="tabular-nums">{i.line_total}</span>
          </li>
        ))}
      </ul>
      <div className="chit-rule my-2" />
      <p className="flex justify-between font-semibold">
        <span>Total</span>
        <span className="tabular-nums">{rupees(cart.total)}</span>
      </p>
      <p className="text-[11px] text-[#6b6a60]">Taxes included · free delivery{cart.eta_minutes ? ` · ~${cart.eta_minutes} min` : ""}</p>
      {cart.warnings?.filter((w) => !/not track/.test(w)).map((w) => (
        <p key={w} className="mt-2 text-[12px] text-[#a3281f]">{w}</p>
      ))}
      {onGroup && !(cart.is_group_cart && groupOpen) && (
        <button type="button" onClick={onGroup} className="mt-3 w-full rounded-md border border-dashed border-[#b9b6a8] py-1.5 text-[12px] hover:bg-[#f1efe6]">
          {cart.is_group_cart ? "Show the group link" : "Invite friends to add items"}
        </button>
      )}
      {onEmpty && (
        <button type="button" onClick={onEmpty} className="mt-2 w-full text-center text-[12px] text-[#6b6a60] underline">
          Empty cart
        </button>
      )}
    </div>
  );
}

/** The bill Genie shows before ordering. Buttons send the user's own words; the server-side gate checks them. */
export function PreviewChit({
  preview,
  active,
  onConfirm,
  onEdit,
  onNewBill,
  appeared = false,
}: {
  preview: PreviewData;
  active: boolean;
  onConfirm: () => void;
  onEdit: () => void;
  /** given when the cart has changed since this bill, which can then no longer be ordered from */
  onNewBill?: () => void;
  /** it came up by itself: the button waits a moment, so a click meant for the bill before it can't agree to this one */
  appeared?: boolean;
}) {
  const [ready, setReady] = useState(!appeared);
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 1200);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="chit print-in mt-3 max-w-sm px-5 py-5 text-[13px] leading-6">
      <p className="font-semibold">Bill · {preview.restaurant.name}</p>
      <div className="chit-rule my-2" />
      <ul>
        {preview.items.map((i) => (
          <li key={`${i.dish_id}-${i.added_by ?? ""}`} className="flex justify-between gap-3">
            <span>
              {i.quantity} × {i.name}
              {i.added_by && <span className="block text-[11px] text-[#6b6a60]">added by {i.added_by}{MEAT[i.veg_type ?? ""] ?? ""}</span>}
            </span>
            <span className="tabular-nums">{i.line_total}</span>
          </li>
        ))}
      </ul>
      <div className="chit-rule my-2" />
      <p className="flex justify-between font-semibold text-[15px]">
        <span>To pay</span>
        <span className="tabular-nums">{rupees(preview.total)}</span>
      </p>
      <p className="text-[12px] text-[#6b6a60]">~{preview.eta_minutes} min · to {preview.deliver_to}</p>
      {preview.requires_high_value_confirmation && <p className="mt-2 text-[12px] text-[#a3281f]">Above ₹2,000: Genie will ask you to confirm this amount twice.</p>}
      {!preview.requires_high_value_confirmation && preview.over_budget && (
        <p className="mt-2 text-[12px] text-[#a3281f]">Above your usual budget of {rupees(preview.default_budget)}: Genie will check once more.</p>
      )}
      {active && onNewBill ? (
        <div className="mt-4 font-sans">
          <p className="text-[12px] text-[#a3281f]" role="status">Your cart has changed since this bill.</p>
          <button type="button" onClick={onNewBill} className="mt-2 w-full rounded-full bg-[#f2b705] py-2 font-semibold text-[#1b1b17] hover:bg-[#c99400]">
            Get the new bill
          </button>
        </div>
      ) : active ? (
        <div className="mt-4 flex gap-2 font-sans">
          <button type="button" onClick={onConfirm} disabled={!ready} className="flex-1 rounded-full bg-[#f2b705] py-2 font-semibold text-[#1b1b17] hover:bg-[#c99400] disabled:opacity-50">
            Yes, place it
          </button>
          <button type="button" onClick={onEdit} className="rounded-full border border-[#b9b6a8] px-4 py-2 hover:bg-[#f1efe6]">
            Change
          </button>
        </div>
      ) : (
        <p className="mt-3 text-[11px] text-[#6b6a60]">This bill is no longer current.</p>
      )}
    </div>
  );
}
