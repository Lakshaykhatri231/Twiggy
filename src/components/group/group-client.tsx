"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ALLERGEN_OPTIONS } from "@/components/profile/profile-fields";
import { FriendsDietSwitch } from "./friends-diet-switch";
import { Chip, Input, Spice, VegMark } from "@/components/ui";
import { api, ApiError, rupees } from "@/lib/api";

export interface GroupViewData {
  status: "open" | "locked" | "ordered" | "expired";
  order_id: string | null;
  host_name: string;
  restaurant: { id: string; name: string } | null;
  items: { dish_id: string; name: string; quantity: number; line_total: number; added_by: string; mine: boolean }[];
  total: number;
  eta_minutes: number | null;
  members: { id: string; name: string; is_host: boolean; rules: string }[];
  split: { id: string; name: string; amount: number; items: number }[];
  me: { id: string; name: string; is_host: boolean; is_guest: boolean; rules: string | null } | null;
  menu: { dish_id: string; name: string; price: number; veg_type: string; spice_level: number; safe: boolean; reason: string | null }[];
  rules_note: string;
  host_diet: string;
  friends_any_diet: boolean;
}

/** Someone who joined earlier from this browser */
interface Guest {
  id: string;
  name: string;
  rules: string;
}

const DIETS = [
  { id: "veg", label: "Vegetarian" },
  { id: "jain", label: "Jain" },
  { id: "eggetarian", label: "Eggetarian" },
  { id: "nonveg", label: "Non-veg" },
];

export function GroupClient({ token, initial, loggedIn, guests }: { token: string; initial: GroupViewData; loggedIn: boolean; guests: Guest[] }) {
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [here, setHere] = useState(guests);
  const as = v.me?.id;

  useEffect(() => {
    if (v.status === "ordered" || v.status === "expired") return;
    const es = new EventSource(`/api/groups/${token}/stream${as ? `?as=${as}` : ""}`);
    es.addEventListener("group", (e) => setV(JSON.parse((e as MessageEvent).data) as GroupViewData));
    // No onerror: the server ends each connection after about 280 s, and EventSource then reconnects by itself.
    return () => es.close();
  }, [token, v.status, as]);

  async function call(path: string, body: unknown, key: string, method: "POST" | "GET" = "POST") {
    setBusy(key);
    setError(null);
    try {
      const next = await api<GroupViewData>(`/api/groups/${token}${path}`, method === "GET" ? {} : { method, json: body });
      setV(next);
      const me = next.me;
      if (me?.is_guest) setHere((g) => (g.some((x) => x.id === me.id) ? g : [...g, { id: me.id, name: me.name, rules: me.rules ?? "" }]));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "That didn’t work. Try again.");
    }
    setBusy(null);
  }

  const editable = v.status === "open" && v.me;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 grid lg:grid-cols-[minmax(0,1fr)_340px] gap-10">
      <div>
        <p className="text-sm text-ink-soft">{v.host_name}’s group order</p>
        <h1 className="text-3xl font-extrabold tracking-tight">{v.restaurant?.name ?? "Group order"}</h1>
        <p className="mt-2 max-w-prose text-sm text-ink-soft">{v.rules_note}</p>

        {v.status === "ordered" && (
          <p className="mt-6 rounded-xl bg-leaf-100 px-4 py-3">
            Order placed{v.order_id ? ` (${v.order_id})` : ""}. {v.me?.is_host && v.order_id ? <Link className="underline" href={`/orders/${v.order_id}`}>Track it</Link> : "The host can track it."}
          </p>
        )}
        {v.status === "expired" && <p className="mt-6 rounded-xl bg-mirch-50 px-4 py-3 text-mirch">This group order has ended. Ask {v.host_name} for a new link.</p>}
        {v.status === "locked" && !v.me?.is_host && <p className="mt-6 rounded-xl bg-leaf-100 px-4 py-3">{v.host_name} has locked the order and is checking out.</p>}

        {!v.me && v.status === "open" && <JoinForm token={token} loggedIn={loggedIn} guests={here} busy={busy === "join"} onJoin={(b) => call("/join", b, "join")} onContinue={(id) => call(`?as=${id}`, null, "join", "GET")} />}

        {v.status === "open" && v.me && !v.restaurant && (
          <div className="mt-6 rounded-2xl border border-dashed border-leaf-200 p-5">
            {v.me.is_host ? (
              <>
                <p className="font-semibold">Pick the restaurant</p>
                <p className="mt-1 text-sm text-ink-soft">The first dish you add decides it for everyone.</p>
                <p className="mt-3 flex gap-5 text-sm font-medium">
                  <Link href="/genie" className="underline">Ask Genie</Link>
                  <Link href="/restaurants" className="underline">Browse restaurants</Link>
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold">You’re in, {v.me.name}</p>
                <p className="mt-1 text-sm text-ink-soft">{v.host_name} is choosing the restaurant. The menu appears here by itself.</p>
              </>
            )}
          </div>
        )}
        {v.me && v.restaurant && v.status !== "ordered" && v.status !== "expired" && (
          <>
            {!v.me.is_host && (
              <p className="mt-6 text-sm">
                You’re adding food as <strong>{v.me.name}</strong>.{" "}
                {v.me.is_guest && v.status === "open" && (
                  <button type="button" onClick={() => setV({ ...v, me: null })} className="underline">
                    Not {v.me.name}?
                  </button>
                )}
              </p>
            )}
            <h2 className="mt-6 text-lg font-bold">
              Menu{v.me.rules ? <span className="font-normal text-sm text-ink-soft"> · showing what suits you ({v.me.rules})</span> : null}
            </h2>
            <ul className="mt-2 divide-y divide-leaf-200 border-y border-leaf-200">
              {v.menu.map((d) => (
                <li key={d.dish_id} className={`flex items-center gap-3 py-2.5 ${d.safe ? "" : "text-ink-soft"}`}>
                  <VegMark type={d.veg_type} />
                  <div className="min-w-0 flex-1">
                    <p className={d.safe ? "font-medium" : ""}>{d.name}</p>
                    {d.safe ? <Spice level={d.spice_level} /> : <p className="text-xs text-mirch">{d.reason}</p>}
                  </div>
                  <span className="tabular-nums">₹{d.price}</span>
                  <button
                    type="button"
                    disabled={!d.safe || !editable || busy !== null}
                    onClick={() => call("/items", { dish_id: d.dish_id, quantity: 1, as }, d.dish_id)}
                    className="rounded-full border border-leaf-700 px-3 py-1 text-sm font-medium text-leaf-700 hover:bg-leaf-700 hover:text-leaf-50 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-leaf-700"
                  >
                    {busy === d.dish_id ? "…" : "Add"}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <aside className="lg:sticky lg:top-20 self-start space-y-5">
        <div className="chit px-5 py-5 text-[13px] leading-6" aria-live="polite">
          <p className="font-semibold">KOT · group of {v.members.length}</p>
          <div className="chit-rule my-2" />
          {v.items.length === 0 ? (
            <p className="text-[#6b6a60]">No items yet.</p>
          ) : (
            <ul>
              {v.items.map((i, idx) => (
                <li key={`${i.dish_id}-${idx}`} className="print-in flex justify-between gap-3">
                  <span>
                    {i.quantity} × {i.name}
                    <span className="block text-[11px] text-[#6b6a60]">{i.added_by}</span>
                  </span>
                  <span className="flex items-start gap-2">
                    <span className="tabular-nums">{i.line_total}</span>
                    {i.mine && editable && (
                      <button
                        type="button"
                        aria-label={`Remove ${i.name}`}
                        onClick={() => call("/items", { dish_id: i.dish_id, quantity: 0, mode: "set", as }, `rm-${i.dish_id}`)}
                        className="text-[#a3281f] hover:underline font-sans text-xs"
                      >
                        remove
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="chit-rule my-2" />
          <p className="flex justify-between font-semibold">
            <span>Total</span>
            <span>{rupees(v.total)}</span>
          </p>
          {v.split.length > 1 && (
            <>
              <div className="chit-rule my-2" />
              <p className="text-[11px] text-[#6b6a60]">Split</p>
              {v.split.map((s) => (
                <p key={s.id} className="flex justify-between">
                  <span>{s.name}</span>
                  <span className="tabular-nums">{rupees(s.amount)}</span>
                </p>
              ))}
            </>
          )}
        </div>

        {v.me?.is_host && v.status !== "ordered" && v.status !== "expired" && (
          <div className="space-y-3">
            <FriendsDietSwitch token={token} hostDiet={v.host_diet} on={v.friends_any_diet} onChange={setV} />
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => call("/lock", { locked: v.status === "open" }, "lock")}
              className="w-full rounded-full border border-leaf-700 py-2 text-sm font-medium hover:bg-leaf-100"
            >
              {v.status === "open" ? "Lock the order" : "Unlock so friends can edit"}
            </button>
            {v.status === "locked" && v.restaurant && (
              <Link href={`/restaurants/${v.restaurant.id}`} className="block w-full rounded-full bg-haldi py-2 text-center text-sm font-semibold text-[#1b1b17] hover:bg-haldi-deep">
                Review bill and place order
              </Link>
            )}
            <p className="text-xs text-ink-soft">You can also say “place the group order” to Genie.</p>
          </div>
        )}

        <div>
          <p className="text-sm font-semibold">Who’s in</p>
          <ul className="mt-1 text-sm text-ink-soft">
            {v.members.map((m) => (
              <li key={m.id}>
                {m.name}
                {m.is_host ? " (host)" : ""}: {m.rules}
              </li>
            ))}
          </ul>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-mirch-50 px-3 py-2 text-sm text-mirch">
            {error}
          </p>
        )}
      </aside>
    </main>
  );
}

/** Asked every time the link is opened, so nobody orders with the diet and allergies of whoever used this browser before. */
function JoinForm({
  token,
  loggedIn,
  guests,
  busy,
  onJoin,
  onContinue,
}: {
  token: string;
  loggedIn: boolean;
  guests: Guest[];
  busy: boolean;
  onJoin: (b: unknown) => void;
  onContinue: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  if (loggedIn) {
    return (
      <div className="mt-6 rounded-2xl border border-leaf-200 p-5">
        <p className="font-semibold">Join with your Twiggy profile</p>
        <p className="text-sm text-ink-soft">Your diet and allergies come along, so you only see dishes that suit you.</p>
        <button type="button" disabled={busy} onClick={() => onJoin({})} className="mt-4 rounded-full bg-haldi px-5 py-2 font-semibold text-[#1b1b17] hover:bg-haldi-deep">
          Join group order
        </button>
      </div>
    );
  }
  return (
    <form
      className="mt-6 space-y-4 rounded-2xl border border-leaf-200 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        onJoin({ name, diet, allergens });
      }}
    >
      <div>
        <p className="font-semibold">Who’s adding food?</p>
        <p className="text-sm text-ink-soft">You’ll only be able to add dishes that suit your diet and allergies.</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-leaf-100 px-4 py-3">
        <p className="text-sm">Have a Twiggy account? Your diet and allergies come along.</p>
        <Link href={`/login?next=${encodeURIComponent(`/g/${token}`)}`} className="rounded-full border border-leaf-700 px-4 py-1.5 text-sm font-medium text-leaf-700 hover:bg-leaf-700 hover:text-leaf-50">
          Log in
        </Link>
      </div>
      {guests.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium">Added food from this browser before?</p>
          <div className="flex flex-wrap gap-2">
            {guests.map((g) => (
              <button key={g.id} type="button" disabled={busy} onClick={() => onContinue(g.id)} className="rounded-full border border-leaf-200 px-4 py-1.5 text-sm hover:bg-leaf-100">
                Continue as <strong>{g.name}</strong> <span className="text-ink-soft">({g.rules})</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {guests.length > 0 && <p className="text-sm font-medium">Someone new?</p>}
      <label className="block">
        <span className="block text-sm font-medium mb-1">Your name</span>
        <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={24} />
      </label>
      <fieldset>
        <legend className="text-sm font-medium mb-1">How do you eat?</legend>
        <div className="flex flex-wrap gap-2">
          {DIETS.map((d) => (
            <Chip key={d.id} active={diet === d.id} onClick={() => setDiet(d.id)}>
              {d.label}
            </Chip>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium mb-1">Allergies</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGEN_OPTIONS.map((a) => (
            <Chip key={a.id} tone="mirch" active={allergens.includes(a.id)} onClick={() => setAllergens((x) => (x.includes(a.id) ? x.filter((y) => y !== a.id) : [...x, a.id]))}>
              {a.label}
            </Chip>
          ))}
        </div>
      </fieldset>
      <button type="submit" disabled={busy} className="rounded-full bg-haldi px-5 py-2 font-semibold text-[#1b1b17] hover:bg-haldi-deep disabled:opacity-50">
        {busy ? "Joining…" : "Join group order"}
      </button>
    </form>
  );
}
