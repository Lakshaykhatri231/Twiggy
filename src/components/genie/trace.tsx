"use client";

import { useState } from "react";

type ToolPart = {
  type: string;
  toolName?: string;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

type McpOut = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };

function parse(output: unknown): { ok: boolean; data: Record<string, unknown>; code?: string; message?: string } {
  const o = (output ?? {}) as McpOut;
  if (o.isError) {
    try {
      const e = JSON.parse(o.content?.find((c) => c.type === "text")?.text ?? "{}") as { error?: { code?: string; message?: string } };
      return { ok: false, data: {}, code: e.error?.code, message: e.error?.message };
    } catch {
      return { ok: false, data: {}, message: o.content?.[0]?.text };
    }
  }
  return { ok: true, data: o.structuredContent ?? {} };
}

const SAFETY_CODES = new Set(["ALLERGEN_CONFLICT", "DIET_CONFLICT", "BUDGET_EXCEEDED", "RESTAURANT_CLOSED", "OUT_OF_DELIVERY_AREA", "USER_CONFIRMATION_REQUIRED", "HIGH_VALUE_CONFIRMATION_REQUIRED"]);

/** Turn a tool call into one plain-language kitchen note. */
function describe(name: string, input: Record<string, unknown>, r: ReturnType<typeof parse>, running: boolean): { text: string; detail?: string } {
  const q = [input.query, input.dish_query, input.cuisine].filter(Boolean).join(", ");
  if (running) {
    const doing: Record<string, string> = {
      search_restaurants: `Searching restaurants${q ? ` for “${q}”` : ""}…`,
      get_menu: `Opening the menu of ${input.restaurant_id ?? "the restaurant"}…`,
      add_to_cart: "Updating your cart…",
      view_cart: "Checking your cart…",
      preview_order: "Preparing your bill…",
      place_order: "Placing your order…",
      track_order: "Checking on your order…",
      cancel_order: "Cancelling…",
    };
    return { text: doing[name] ?? "Working…" };
  }
  if (!r.ok) {
    const label = r.code === "USER_CONFIRMATION_REQUIRED" ? "Held: waiting for your confirmation" : r.code === "ADDRESS_CHANGED_REPREVIEW" ? "Held: your address changed, so you need a new bill" : r.code ? `Blocked: ${r.code.toLowerCase().replace(/_/g, " ")}` : "Couldn’t complete that";
    return { text: label, detail: r.message };
  }
  const d = r.data;
  switch (name) {
    case "search_restaurants": {
      const hidden = Number(d.excluded_for_your_safety ?? 0);
      if (d.similar_to) return { text: `No “${d.similar_to}” for you on Twiggy: ${d.total ? `found similar dishes at ${d.total} restaurant${d.total === 1 ? "" : "s"}` : "and nothing similar"}` };
      return { text: `Searched${q ? ` “${q}”` : ""}: ${d.total ?? 0} restaurant${d.total === 1 ? "" : "s"} match${hidden ? `, ${hidden} dishes hidden for your safety` : ""}` };
    }
    case "get_menu": {
      const rest = d.restaurant as { name?: string } | undefined;
      return { text: `Read ${rest?.name ?? "the"} menu: ${d.safe_dish_count ?? 0} dishes fit you` };
    }
    case "add_to_cart": {
      const ch = d.change as { action?: string; name?: string; quantity?: number } | undefined;
      return { text: ch?.action === "removed" ? `Removed ${ch?.name}` : `${ch?.action === "updated" ? "Set" : "Added"} ${ch?.quantity} × ${ch?.name}` };
    }
    case "remove_from_cart":
      return { text: "Removed an item" };
    case "clear_cart":
      return { text: "Cleared the cart" };
    case "view_cart":
      return { text: d.empty ? "Cart is empty" : `Cart total ₹${d.total}` };
    case "preview_order":
      return { text: `Prepared the bill: ₹${d.total}, about ${d.eta_minutes} min` };
    case "place_order":
      return { text: `Placed order ${d.order_id}` };
    case "track_order":
      return { text: `Order ${d.order_id}: ${String(d.status_label ?? d.status).toLowerCase()}` };
    case "cancel_order":
      return { text: `Cancelled ${d.order_id}` };
    case "get_usual":
      {
      const u = d.usual as { restaurant?: { name?: string } } | null;
      const meal = d.usual_meal ? ` ${d.usual_meal === "snacks" ? "snack" : d.usual_meal}` : "";
      if (d.scope !== "restaurant") return { text: u || !meal ? `Looked up your ${meal ? `usual${meal}` : "overall usual"}` : `No regular${meal} order in your history yet` };
      return { text: u?.restaurant?.name ? `Looked up your usual${meal} from ${u.restaurant.name}` : "No usual from there in your past orders" };
    }
    case "get_suggestions":
      return { text: "Checked what’s good right now" };
    case "get_profile":
      return { text: "Read your profile" };
    case "get_order_history":
      return { text: "Looked at your past orders" };
    default:
      return { text: name.replace(/_/g, " ") };
  }
}

export function TraceNote({ part }: { part: ToolPart }) {
  const [open, setOpen] = useState(false);
  const name = part.toolName ?? part.type.replace(/^tool-/, "");
  const running = part.state === "input-streaming" || part.state === "input-available";
  const r = part.state === "output-error" ? { ok: false, data: {}, message: part.errorText } : parse(part.output);
  const { text, detail } = describe(name, (part.input ?? {}) as Record<string, unknown>, r, running);
  const blocked = !running && !r.ok && SAFETY_CODES.has((r as { code?: string }).code ?? "");
  return (
    <div className="text-[13px]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`group flex w-full items-start gap-2 text-left rounded-lg px-2 py-1 hover:bg-leaf-100 ${blocked ? "text-mirch" : "text-ink-soft"}`}
      >
        <span aria-hidden className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${running ? "bg-haldi live-dot" : blocked ? "bg-mirch" : r.ok ? "bg-ok" : "bg-steel"}`} />
        <span className="flex-1">
          {text}
          {detail && <span className="block text-[12px] opacity-90">{detail}</span>}
        </span>
        <span className="text-[11px] opacity-0 group-hover:opacity-70 transition-opacity">{name}</span>
      </button>
      {open && (
        <pre className="ml-5 mt-1 max-h-60 overflow-auto rounded-lg bg-leaf-100 p-2 text-[11px] leading-4 font-mono text-ink-soft whitespace-pre-wrap break-all">
          {`${name}(${JSON.stringify(part.input ?? {}, null, 1)})\n→ ${JSON.stringify(r.ok ? (r as { data: unknown }).data : r, null, 1).slice(0, 3000)}`}
        </pre>
      )}
    </div>
  );
}
