import type { Metadata } from "next";
import Link from "next/link";
import { Empty } from "@/components/ui";
import { orderHistory } from "@/server/domain/orders";
import { requirePageSession } from "@/server/http/page";

export const metadata: Metadata = { title: "Orders" };

const LABEL: Record<string, string> = { PLACED: "Placed", ACCEPTED: "Accepted", PREPARING: "Cooking", OUT_FOR_DELIVERY: "On the way", DELIVERED: "Delivered", CANCELLED: "Cancelled" };

export default async function OrdersPage() {
  const s = await requirePageSession("/orders");
  const { orders } = await orderHistory({ userId: s.userId }, 30);
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8">
      <h1 className="text-3xl font-extrabold tracking-tight">Your orders</h1>
      {orders.length === 0 ? (
        <div className="mt-6">
          <Empty title="No orders yet" action={<Link href="/genie" className="rounded-full bg-haldi px-5 py-2 font-semibold text-[#1b1b17]">Ask Genie for something</Link>}>
            Orders you place with Genie, on the menu pages, or from Claude and other assistants show up here.
          </Empty>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-leaf-200 border-y border-leaf-200">
          {orders.map((o) => (
            <li key={o.order_id}>
              <Link href={`/orders/${o.order_id}`} className="flex items-center gap-4 py-4 hover:bg-leaf-100 -mx-2 px-2 rounded-lg">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{o.restaurant.name}</p>
                  <p className="truncate text-sm text-ink-soft">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
                  <p className="text-xs text-ink-soft">
                    {new Date(o.placed_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} · {o.order_id}
                  </p>
                </div>
                <div className="text-right">
                  <p className="tabular-nums font-medium">₹{o.total.toLocaleString("en-IN")}</p>
                  <p className={`text-sm ${o.status === "CANCELLED" ? "text-mirch" : o.status === "DELIVERED" ? "text-ink-soft" : "text-ok"}`}>{LABEL[o.status] ?? o.status}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
