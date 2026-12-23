"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { CartData } from "@/components/genie/types";
import { api } from "@/lib/api";

const Ctx = createContext<{ cart: CartData; setCart: (c: CartData) => void } | null>(null);

export function CartProvider({ initial, children }: { initial: CartData; children: ReactNode }) {
  const [cart, setCart] = useState(initial);
  // Friends add food to a group cart from their own phones
  const watch = Boolean(cart.is_group_cart);
  useEffect(() => {
    if (!watch) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      api<CartData>("/api/cart").then((c) => setCart((old) => (old.cart_id === c.cart_id && old.version === c.version ? old : c)), () => {});
    }, 2500);
    return () => clearInterval(t);
  }, [watch]);
  return <Ctx.Provider value={{ cart, setCart }}>{children}</Ctx.Provider>;
}

export function useCart() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCart must be used inside CartProvider");
  return c;
}
