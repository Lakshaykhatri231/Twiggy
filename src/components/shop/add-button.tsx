"use client";

import { useState } from "react";
import type { CartData } from "@/components/genie/types";
import { api, ApiError } from "@/lib/api";
import { useCart } from "./cart-context";

export function AddButton({ dishId, disabled }: { dishId: string; disabled?: boolean }) {
  const { setCart } = useCart();
  const [state, setState] = useState<"idle" | "busy" | "added">("idle");
  const [msg, setMsg] = useState<string | null>(null);

  async function add(replace = false) {
    setState("busy");
    setMsg(null);
    try {
      const view = await api<CartData>("/api/cart", { method: "POST", json: { dish_id: dishId, quantity: 1, replace_cart: replace } });
      setCart(view);
      setState("added");
      setTimeout(() => setState("idle"), 1200);
    } catch (e) {
      setState("idle");
      if (e instanceof ApiError && e.code === "CART_RESTAURANT_CONFLICT") {
        if (window.confirm(`${e.message}\n\nStart a new cart from this restaurant?`)) return add(true);
        return;
      }
      setMsg(e instanceof ApiError ? e.message : "Couldn’t add that.");
    }
  }

  return (
    <div className="text-right">
      <button
        type="button"
        disabled={disabled || state === "busy"}
        onClick={() => add()}
        className="rounded-full border border-leaf-700 px-3 py-1 text-sm font-medium text-leaf-700 hover:bg-leaf-700 hover:text-leaf-50 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-leaf-700"
      >
        {state === "added" ? "Added" : "Add"}
      </button>
      {msg && <p className="mt-1 max-w-48 text-xs text-mirch">{msg}</p>}
    </div>
  );
}
