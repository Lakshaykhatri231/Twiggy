"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { KotChit, PreviewChit } from "@/components/genie/kot-chit";
import type { PreviewData } from "@/components/genie/types";
import { api, ApiError } from "@/lib/api";
import { useCart } from "./cart-context";

/** Manual checkout: the same preview → confirmation id → place flow Genie uses, driven by the user's own clicks. */
export function Checkout() {
  const router = useRouter();
  const { cart } = useCart();
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [secondYes, setSecondYes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [seenVersion, setSeenVersion] = useState(cart.version);
  if (seenVersion !== cart.version) {
    setSeenVersion(cart.version);
    setPreview(null);
  }

  async function review() {
    setError(null);
    setBusy(true);
    try {
      setPreview(await api<PreviewData>("/api/orders/preview", { method: "POST" }));
      setSecondYes(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn’t prepare the bill.");
    }
    setBusy(false);
  }

  async function place() {
    if (!preview) return;
    const needsSecond = preview.requires_high_value_confirmation || preview.over_budget;
    if (needsSecond && !secondYes) {
      setSecondYes(true);
      return;
    }
    setBusy(true);
    try {
      const o = await api<{ order_id: string }>("/api/orders", {
        method: "POST",
        json: { confirmation_id: preview.confirmation_id, confirm_high_value: preview.requires_high_value_confirmation },
      });
      router.push(`/orders/${o.order_id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn’t place the order.");
      setPreview(null);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <KotChit cart={cart} />
      {!cart.empty && !preview && (
        <button type="button" onClick={review} disabled={busy} className="w-full rounded-full bg-leaf-700 py-2.5 text-sm font-medium text-leaf-50 hover:bg-leaf-800 disabled:opacity-50">
          Review bill
        </button>
      )}
      {preview && (
        <>
          <PreviewChit preview={preview} active onConfirm={place} onEdit={() => setPreview(null)} />
          {secondYes && (
            <p role="alert" className="rounded-xl bg-mirch-50 px-3 py-2 text-sm text-mirch">
              This order is ₹{preview.total.toLocaleString("en-IN")}. Press “Yes, place it” once more to confirm this amount.
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-mirch-50 px-3 py-2 text-sm text-mirch">
          {error}
        </p>
      )}
    </div>
  );
}
