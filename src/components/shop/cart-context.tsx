"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { CartData } from "@/components/genie/types";

const Ctx = createContext<{ cart: CartData; setCart: (c: CartData) => void } | null>(null);

export function CartProvider({ initial, children }: { initial: CartData; children: ReactNode }) {
  const [cart, setCart] = useState(initial);
  return <Ctx.Provider value={{ cart, setCart }}>{children}</Ctx.Provider>;
}

export function useCart() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCart must be used inside CartProvider");
  return c;
}
