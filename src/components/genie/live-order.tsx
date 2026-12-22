"use client";

import { useEffect, useState } from "react";
import { rupees } from "@/lib/api";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
const LABEL: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Cooking",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

interface Tracked {
  order_id: string;
  status: string;
  status_label: string;
  minutes_remaining: number;
  total: number;
  restaurant: { name: string };
  can_cancel: boolean;
}

/** G3: live order status pushed over SSE, rendered as a progress strip. */
export function LiveOrder({ orderId, onStatus, compact }: { orderId: string; onStatus?: (o: Tracked) => void; compact?: boolean }) {
  const [o, setO] = useState<Tracked | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    const es = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/stream`);
    es.addEventListener("status", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as Tracked;
      setO(data);
      onStatus?.(data);
    });
    es.addEventListener("end", () => es.close());
    // No onerror: the server ends each connection after about 280 s, and EventSource then reconnects by itself.
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  if (!o) return <div className="rounded-2xl border border-leaf-200 px-4 py-3 text-sm text-ink-soft">Connecting to order {orderId}…</div>;
  const idx = STEPS.indexOf(o.status as (typeof STEPS)[number]);
  const cancelled = o.status === "CANCELLED";

  return (
    <div className={`rounded-2xl border ${cancelled ? "border-mirch/40" : "border-leaf-200"} bg-surface px-4 py-3`} aria-live="polite">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-semibold">
          {cancelled ? "Order cancelled" : o.status === "DELIVERED" ? "Delivered. Enjoy!" : LABEL[o.status]}
          {!compact && <span className="font-normal text-ink-soft"> · {o.restaurant.name}</span>}
        </p>
        <p className="text-sm text-ink-soft tabular-nums">{cancelled || o.status === "DELIVERED" ? rupees(o.total) : `~${o.minutes_remaining} min`}</p>
      </div>
      {!cancelled && (
        <ol className="mt-3 grid grid-cols-5 gap-1" aria-label="Order progress">
          {STEPS.map((s, i) => (
            <li key={s} className="text-[11px] text-ink-soft">
              <span className={`block h-1.5 rounded-full ${i <= idx ? "bg-leaf-700" : "bg-leaf-200"} ${i === idx && s !== "DELIVERED" ? "live-dot" : ""}`} />
              <span className={`mt-1 block ${i === idx ? "text-ink font-medium" : ""}`}>{LABEL[s]}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-2 flex items-center justify-between text-[12px] text-ink-soft">
        <span>{o.order_id}</span>
        {o.can_cancel && (
          <button
            type="button"
            disabled={cancelling}
            className="text-mirch hover:underline disabled:opacity-50"
            onClick={async () => {
              setCancelling(true);
              const res = await fetch(`/api/orders/${o.order_id}/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Cancelled from Genie" }) });
              if (res.ok) setO((await res.json()) as Tracked);
              setCancelling(false);
            }}
          >
            Cancel order
          </button>
        )}
      </div>
    </div>
  );
}
