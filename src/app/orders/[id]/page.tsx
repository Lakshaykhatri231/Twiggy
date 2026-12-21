import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LiveOrder } from "@/components/genie/live-order";
import { isTwiggyError } from "@/server/domain/errors";
import { trackOrder } from "@/server/domain/orders";
import { requirePageSession } from "@/server/http/page";

export const metadata: Metadata = { title: "Order" };

export default async function OrderPage({ params }: PageProps<"/orders/[id]">) {
  const { id } = await params;
  const s = await requirePageSession(`/orders/${id}`);
  const o = await trackOrder({ userId: s.userId }, { order_id: id }).catch((e) => {
    if (isTwiggyError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <h1 className="text-3xl font-extrabold tracking-tight">{o.restaurant.name}</h1>
      <p className="mt-1 text-sm text-ink-soft">
        {o.order_id} · placed {new Date(o.placed_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short", dateStyle: "medium" })}
      </p>
      <div className="mt-6">
        <LiveOrder orderId={o.order_id} />
      </div>
      <div className="chit mt-10 px-5 py-5 text-[13px] leading-6">
        <ul>
          {o.items.map((i) => (
            <li key={i.dish_id + (i.added_by ?? "")} className="flex justify-between gap-3">
              <span>
                {i.quantity} × {i.name}
                {i.added_by && <span className="text-[#6b6a60]"> ({i.added_by})</span>}
              </span>
              <span className="tabular-nums">{i.line_total}</span>
            </li>
          ))}
        </ul>
        <div className="chit-rule my-2" />
        <p className="flex justify-between font-semibold">
          <span>Paid</span>
          <span>₹{o.total.toLocaleString("en-IN")}</span>
        </p>
        <p className="text-[12px] text-[#6b6a60]">To {o.deliver_to}</p>
        {o.cancel_reason && <p className="text-[12px] text-[#a3281f]">Cancelled: {o.cancel_reason}</p>}
      </div>
    </main>
  );
}
