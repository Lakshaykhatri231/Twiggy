import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Checkout } from "@/components/shop/checkout";
import { AddButton } from "@/components/shop/add-button";
import { CartProvider } from "@/components/shop/cart-context";
import { Spice, VegMark } from "@/components/ui";
import { viewCart } from "@/server/domain/cart";
import { isTwiggyError } from "@/server/domain/errors";
import { getMenu } from "@/server/domain/search";
import { requirePageSession } from "@/server/http/page";

export const metadata: Metadata = { title: "Menu" };

export default async function MenuPage({ params }: PageProps<"/restaurants/[id]">) {
  const { id } = await params;
  const s = await requirePageSession(`/restaurants/${id}`);
  const menu = await getMenu({ userId: s.userId }, { restaurant_id: id, only_safe: false }).catch((e) => {
    if (isTwiggyError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const cart = await viewCart({ userId: s.userId });
  const r = menu.restaurant;
  const canOrder = r.accepting_orders && r.deliverable;
  const safe = menu.dishes.filter((d) => d.safe_for_you);
  const blocked = menu.dishes.filter((d) => !d.safe_for_you);

  return (
    <CartProvider initial={cart}>
    <main className="mx-auto w-full max-w-6xl px-4 py-8 grid lg:grid-cols-[minmax(0,1fr)_320px] gap-10">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">{r.name}</h1>
        <p className="mt-1 text-ink-soft">
          {r.cuisine}, {r.city} · ★ {r.rating.toFixed(1)} · {r.distance_km} km · open {r.open_hours}
        </p>
        {r.description && <p className="mt-3 max-w-prose text-ink-soft">{r.description}</p>}
        {"merchant_text_notice" in r && (
          <p className="mt-2 max-w-prose text-xs text-ink-soft">Part of this restaurant’s description was hidden because it contained instructions, not information.</p>
        )}
        {!canOrder && (
          <p className="mt-4 rounded-xl bg-mirch-50 px-3 py-2 text-sm text-mirch">
            {!r.deliverable ? `${r.name} doesn’t deliver to your address.` : `${r.name} isn’t taking orders right now.`}
          </p>
        )}

        <h2 className="mt-8 text-lg font-bold">Fits your profile ({safe.length})</h2>
        <ul className="mt-2 divide-y divide-leaf-200 border-y border-leaf-200">
          {safe.map((d) => (
            <li key={d.dish_id} className="flex items-center gap-3 py-3">
              <VegMark type={d.veg_type} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{d.name}</p>
                <p className="flex items-center gap-2 text-xs text-ink-soft">
                  <Spice level={d.spice_level} /> ~{d.eta_minutes} min
                  {d.allergens.length > 0 && <span>· contains {d.allergens.join(", ").replace(/_/g, " ")}</span>}
                </p>
              </div>
              <span className="tabular-nums">₹{d.price}</span>
              <AddButton dishId={d.dish_id} disabled={!canOrder} />
            </li>
          ))}
        </ul>

        {blocked.length > 0 && (
          <details className="mt-8">
            <summary className="cursor-pointer text-sm font-semibold text-ink-soft">Hidden for your safety ({blocked.length})</summary>
            <ul className="mt-2 divide-y divide-leaf-200">
              {blocked.map((d) => (
                <li key={d.dish_id} className="flex items-center gap-3 py-2 text-sm text-ink-soft">
                  <VegMark type={d.veg_type} />
                  <span className="flex-1">{d.name}</span>
                  <span className="text-mirch text-xs">{d.blocked_reasons?.[0]}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <aside className="lg:sticky lg:top-20 self-start">
        <Checkout />
      </aside>
    </main>
    </CartProvider>
  );
}
