"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, rupees } from "@/lib/api";
import { isLanguage, type Language } from "@/lib/language";
import { rememberChat } from "@/lib/open-chat";
import { GroupBanner } from "@/components/group/group-banner";
import { GroupPanel, useOpenGroup, type OpenGroup } from "@/components/group/group-panel";
import { CarryOn } from "./carry-on";
import { KotChit, PreviewChit } from "./kot-chit";
import { LiveOrder } from "./live-order";
import { Markdown, pickText, type Pick } from "./markdown";
import { TraceNote } from "./trace";
import type { CartData, ConstraintsData, OrderData, PreviewData } from "./types";
import { useSpeaker, VoiceInput } from "./voice";

interface ProfileView {
  name: string;
  diet: string;
  allergens: string[];
  city: string;
  delivery_address: string;
  default_budget: number;
}

interface Suggestions {
  usual: { has_history: boolean; suggestion: string; scope: string; usual_meal: string | null; usual: { restaurant: { name: string }; dishes: { name: string }[] } | null };
  headline: string;
  meal_slot: string;
  suggestions: { dish_id: string; name: string; price: number; restaurant_name: string; eta_minutes: number }[];
}

const DIET_LABEL: Record<string, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-veg" };
const ALLERGEN_LABEL: Record<string, string> = { peanut: "peanut", tree_nut: "tree nuts", dairy: "dairy", gluten: "gluten", egg: "egg", soy: "soy", shellfish: "shellfish", fish: "fish", sesame: "sesame" };

const LANGUAGE_KEY = "twiggy-language";
const PLACEHOLDER: Record<Language, string> = {
  en: "Something spicy under ₹300, no peanuts…",
  hinglish: "Kuch teekha, 300 ke andar, bina peanut…",
  hi: "कुछ तीखा, 300 के अंदर, बिना मूंगफली…",
};

type AnyPart = UIMessage["parts"][number] & { type: string; data?: unknown; toolCallId?: string; state?: string };

function isToolPart(p: AnyPart) {
  return p.type === "dynamic-tool" || p.type.startsWith("tool-");
}

/** Whether the cart has changed since this bill was made. */
const outdated = (p: PreviewData, cart: CartData) => p.cart_version != null && !cart.empty && (p.cart_id !== cart.cart_id || p.cart_version !== cart.version);

export interface GenieChatProps {
  conversationId: string | null;
  initialMessages: UIMessage[];
  initialCart: CartData;
  profile: ProfileView;
  firstName: string | null;
  onNewChat: () => void;
}

/** The limits said earlier in this chat; diet and allergies come from the profile, which may have changed since. */
function lastConstraints(messages: UIMessage[], profile: ProfileView): ConstraintsData | null {
  const part = messages.flatMap((m) => m.parts as AnyPart[]).findLast((p) => p.type === "data-constraints");
  return part ? { ...(part.data as ConstraintsData), diet: profile.diet } : null;
}

export function GenieChat({
  conversationId,
  initialMessages,
  initialCart,
  profile,
  firstName,
  onNewChat,
}: GenieChatProps) {
  const [convId] = useState(() => conversationId ?? crypto.randomUUID());
  const [cart, setCart] = useState<CartData>(initialCart);
  const [constraints, setConstraints] = useState<ConstraintsData | null>(() => lastConstraints(initialMessages, profile));
  const [input, setInput] = useState("");
  const [lang, setLang] = useState<Language>("en");
  const [sugg, setSugg] = useState<Suggestions | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);
  const { group, setGroup } = useOpenGroup(cart);
  const loadCart = () =>
    api<CartData>("/api/cart").then(
      (c) => setCart((old) => (old.cart_id === c.cart_id && old.version === c.version ? old : c)),
      () => {},
    );
  const speaker = useSpeaker(lang);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const [transport] = useState(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        prepareSendMessagesRequest: ({ messages, body }) => ({ body: { ...body, id: convId, message: messages[messages.length - 1] } }),
      }),
  );

  /** The user left while Genie was answering and is back: that answer is still being written on the server. */
  const [waiting, setWaiting] = useState(initialMessages.at(-1)?.role === "user");
  /** false once the user has moved to another page, where a finished answer must not speak or change the address */
  const onPage = useRef(true);
  useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);

  const { messages, setMessages, sendMessage, status, error, clearError } = useChat({
    id: convId,
    messages: initialMessages,
    transport,
    onData: (part) => {
      if (part.type === "data-cart") setCart(part.data as CartData);
      if (part.type === "data-preview") void loadCart(); // the bill is made from the cart on the server, which may be newer than ours
      if (part.type === "data-constraints") setConstraints(part.data as ConstraintsData);
    },
    onFinish: ({ message }) => {
      if (!onPage.current) return;
      const text = (message.parts as AnyPart[])
        .map((p) => (p.type === "text" ? (p as { text: string }).text : p.type === "data-continuing" ? (p.data as { text: string | null }).text : null))
        .filter(Boolean)
        .join(" ");
      void speaker.speak(text);
      rememberChat(convId);
    },
  });

  useEffect(() => {
    void loadCart(); // it may have changed on a menu page since this page was made
  }, []);

  useEffect(() => {
    if (conversationId) rememberChat(conversationId);
  }, [conversationId]);

  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(async () => {
      const c = await api<{ messages: UIMessage[]; pending: boolean }>(`/api/conversations/${convId}`).catch(() => null);
      if (!c || c.pending) return;
      clearInterval(t);
      setMessages(c.messages);
      setConstraints(lastConstraints(c.messages, profile));
      setWaiting(false);
      api<CartData>("/api/cart").then(setCart, () => {});
    }, 1000);
    return () => clearInterval(t);
  }, [waiting, convId, setMessages, profile]);

  const busy = waiting || status === "submitted" || status === "streaming";

  // Friends add food to a group cart from their own phones
  const watchCart = Boolean(cart.is_group_cart) && !busy;
  useEffect(() => {
    if (!watchCart) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void loadCart();
    }, 2500);
    return () => clearInterval(t);
  }, [watchCart]);

  useEffect(() => {
    const saved = localStorage.getItem(LANGUAGE_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the saved choice only exists in the browser
    if (isLanguage(saved)) setLang(saved);
  }, []);

  useEffect(() => {
    if (initialMessages.length) return;
    fetch("/api/suggestions")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setSugg(j as Suggestions))
      .catch(() => {});
  }, [initialMessages.length]);

  // Food picked elsewhere, which no reply in this chat has mentioned or worked on
  const cartIsNews = useMemo(
    () => !cart.empty && cart.restaurant != null && !messages.some((m) => (m.parts as AnyPart[]).some((p) => ["data-continuing", "data-cart", "data-preview"].includes(p.type) && (p.data as { cart_id?: string }).cart_id === cart.cart_id)),
    [cart, messages],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, status, cartIsNews]);

  // The newest preview card is the only one with live buttons, and only until an order follows it.
  const { activePreviewKey, activeBill, orders } = useMemo(() => {
    let active: string | null = null;
    let bill: PreviewData | null = null;
    const os: OrderData[] = [];
    messages.forEach((m, mi) =>
      (m.parts as AnyPart[]).forEach((p, pi) => {
        if (p.type === "data-preview") {
          active = `${mi}:${pi}`;
          bill = p.data as PreviewData;
        }
        // an allergy, a diet or a lower limit named after the bill: that bill can't be agreed to any more
        if (p.type === "data-bill-void") {
          active = null;
          bill = null;
        }
        if (p.type === "data-order") {
          active = null;
          bill = null;
          os.push(p.data as OrderData);
        }
      }),
    );
    return { activePreviewKey: active, activeBill: bill as PreviewData | null, orders: os };
  }, [messages]);

  // A friend changed the cart: the server adds the new bill to this chat. Tried once for each change; when it
  // can't (say, the total is over the limit set in this chat) the old bill offers "Get the new bill" instead.
  const busyNow = useRef(busy);
  useEffect(() => {
    busyNow.current = busy;
  }, [busy]);
  const changedCart = !busy && activeBill && outdated(activeBill, cart) ? `${cart.cart_id}:${cart.version}` : null;
  useEffect(() => {
    if (!changedCart) return;
    api<{ messages: UIMessage[] | null }>(`/api/conversations/${convId}/bill`, { method: "POST", json: { language: lang } }).then(
      (r) => {
        if (r.messages && !busyNow.current) setMessages(r.messages);
      },
      () => {},
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per cart change, not when the language is switched
  }, [changedCart, convId, setMessages]);

  function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    clearError();
    setInput("");
    speaker.stop();
    if (speaker.enabled) speaker.unlock();
    // at once, not when the answer is done: the user may leave the page before that
    rememberChat(convId);
    if (!window.location.search.includes(convId)) window.history.replaceState(null, "", `/genie?c=${convId}`);
    void sendMessage({ text: t }, { body: { language: lang, bill: activeBill?.confirmation_id } });
  }

  const emptyCart = () =>
    api<CartData>("/api/cart", { method: "DELETE" }).then(
      setCart, // emptying the cart ends its group order too
      () => {},
    );
  /** Friends whose food is in the cart, while the host decides what a new chat does with it. */
  const [friendsFood, setFriendsFood] = useState<string[] | null>(null);
  /** A new chat starts with an empty cart. A running group order is never ended without asking. */
  async function newChat() {
    speaker.stop();
    const now = await api<CartData>("/api/cart").catch(() => cart); // a friend may have added something a moment ago
    const friends = [...new Set(now.items.flatMap((i) => (i.added_by ? [i.added_by] : [])))];
    if (friends.length || now.is_group_cart) return setFriendsFood(friends);
    if (!now.empty) await emptyCart();
    onNewChat();
  }

  const rules = [
    DIET_LABEL[constraints?.diet ?? profile.diet],
    ...[...new Set([...(profile.allergens ?? []), ...(constraints?.allergens ?? [])])].map((a) => `no ${ALLERGEN_LABEL[a] ?? a.replace(/_/g, " ")}`),
    constraints?.maxTotal ? `under ${rupees(constraints.maxTotal)}` : null,
    constraints?.maxEtaMinutes ? `within ${constraints.maxEtaMinutes} min` : null,
    constraints?.minSpice ? "spicy" : null,
    constraints?.maxSpice ? "mild" : null,
  ].filter(Boolean) as string[];

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 grid lg:grid-cols-[minmax(0,1fr)_340px] gap-8">
      <section className="flex min-h-[calc(100dvh-3.5rem)] flex-col" aria-label="Conversation with Genie">
        {messages.length > 0 && (
          <div className="sticky top-14 z-20 -mx-4 flex items-center gap-4 border-b border-dashed border-leaf-200 bg-leaf-50/95 px-4 py-2.5 backdrop-blur">
            <p className="min-w-0 flex-1 truncate text-sm text-ink-soft">
              <span className="sr-only">This chat: </span>
              {(messages[0].parts as AnyPart[]).map((p) => (p.type === "text" ? (p as { text: string }).text : "")).join("")}
            </p>
            <NewChatTicket clearsCart={!cart.empty && !cart.is_group_cart} disabled={busy} onClick={() => void newChat()} />
            {friendsFood && (
              <FriendsFood
                names={friendsFood}
                onKeep={() => setFriendsFood(null)}
                onClear={() => void emptyCart().then(onNewChat)}
              />
            )}
          </div>
        )}
        <div className="flex-1 space-y-6 py-6">
          {group && !(cartIsNews && messages.length === 0) && <GroupBanner restaurant={group.restaurant} friends={group.friends} className={messages.length ? "lg:hidden" : ""} />}
          {messages.length === 0 && !cartIsNews && (
            <Welcome firstName={firstName} sugg={sugg} profile={profile} onPick={send} />
          )}
          {messages.map((m, mi) =>
            m.role === "user" ? (
              <div key={m.id} className="flex justify-end">
                <p className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-haldi px-4 py-2.5 text-[15px] text-[#1b1b17]">
                  {(m.parts as AnyPart[]).map((p) => (p.type === "text" ? (p as { text: string }).text : "")).join("")}
                </p>
              </div>
            ) : (
              <AssistantMessage
                key={m.id}
                parts={m.parts as AnyPart[]}
                billUpdate={Boolean((m.metadata as { bill_update?: boolean } | undefined)?.bill_update)}
                mi={mi}
                activePreviewKey={activePreviewKey}
                onConfirm={(p) => send(p.requires_high_value_confirmation || p.over_budget ? `Yes, place it for ${rupees(p.total)}` : "Yes, place it")}
                cart={cart}
                onNewBill={() => send("Make the new bill")}
                onEdit={() => {
                  setInput("Change: ");
                  inputRef.current?.focus();
                }}
                onPick={mi === messages.length - 1 && !busy ? (d, reply) => send(pickText(d, reply, lang)) : undefined}
              />
            ),
          )}
          {cartIsNews && !busy && (
            <CarryOn cart={cart} friends={group?.friends ?? []} lang={lang} heading={messages.length ? "h2" : "h1"} onSend={send} onClear={emptyCart} />
          )}
          {(waiting || status === "submitted") && <p className="text-sm text-ink-soft live-dot">Genie is reading the menus…</p>}
          {error && (
            <div role="alert" className="rounded-xl bg-mirch-50 px-4 py-3 text-sm text-mirch">
              {error.message || "Something went wrong."} Your cart is unchanged.
            </div>
          )}
          {/* the margin keeps the last reply above the sticky message box */}
          <div ref={endRef} className="scroll-mb-32" />
        </div>

        <form
          className="sticky bottom-0 -mx-4 border-t border-leaf-200 bg-leaf-50/95 px-4 pb-4 pt-3 backdrop-blur"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <div className="flex items-end gap-2">
            <VoiceInput
              lang={lang}
              disabled={busy}
              onStart={() => {
                speaker.stop();
                speaker.unlock(); // sound has to be allowed during the click
              }}
              onListening={speaker.enableForMic}
              onFinal={send}
            />
            <label className="sr-only" htmlFor="genie-input">
              Message Genie
            </label>
            <textarea
              id="genie-input"
              ref={inputRef}
              rows={1}
              value={input}
              maxLength={2000}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              placeholder={PLACEHOLDER[lang]}
              className="max-h-40 min-h-10 flex-1 resize-none rounded-2xl border border-leaf-200 bg-surface px-4 py-2 text-[15px] placeholder:text-steel focus:border-leaf-700 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="h-10 rounded-full bg-leaf-700 px-5 text-sm font-medium text-leaf-50 hover:bg-leaf-800 disabled:opacity-40"
            >
              Send
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-soft">
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={speaker.enabled} onChange={(e) => speaker.setEnabled(e.target.checked)} className="accent-[var(--leaf-700)]" />
              Read replies aloud
            </label>
            <label className="inline-flex items-center gap-1.5">
              Language
              <select value={lang} onChange={(e) => {
                  const next = e.target.value as Language;
                  setLang(next);
                  localStorage.setItem(LANGUAGE_KEY, next);
                }} className="rounded border border-leaf-200 bg-surface px-1 py-0.5">
                <option value="en">English</option>
                <option value="hinglish">Hinglish</option>
                <option value="hi">हिन्दी</option>
              </select>
            </label>
            {speaker.state !== "idle" && (
              <button type="button" onClick={speaker.stop} className="underline">
                {speaker.state === "preparing" ? "Genie is about to speak… Stop" : "Genie is speaking. Stop"}
              </button>
            )}
          </div>
        </form>
      </section>

      <aside className="hidden lg:block" aria-label="Your order">
        <div className="sticky top-20 space-y-6 py-6">
          <div>
            <p className="text-sm font-semibold mb-2">Genie follows these rules</p>
            <ul className="flex flex-wrap gap-1.5">
              {rules.map((r) => (
                <li key={r} className="rounded-full border border-leaf-200 px-2.5 py-0.5 text-[13px] text-ink-soft">
                  {r}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-ink-soft">Delivering to {profile.delivery_address}</p>
          </div>
          <KotChit
            cart={cart}
            onEmpty={busy ? undefined : () => void emptyCart()}
            onGroup={async () => {
              try {
                setGroupError(null);
                setGroup(await api<OpenGroup>("/api/groups", { method: "POST", json: {} }));
                void loadCart(); // now a group cart, so it is watched
              } catch (e) {
                setGroupError(e instanceof ApiError ? e.message : "Couldn’t start a group order.");
              }
            }}
          />
          {group && (
            <GroupPanel
              group={group}
              onRules={(anyDiet) => {
                setGroup({ ...group, friends_any_diet: anyDiet });
                void loadCart(); // turning it off can remove dishes
              }}
            />
          )}
          {groupError && <p role="alert" className="text-sm text-mirch">{groupError}</p>}
          {orders.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm font-semibold">Live orders</p>
              {orders.slice(-2).map((o) => (
                <LiveOrder key={o.order_id} orderId={o.order_id} compact />
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile cart strip */}
      {!cart.empty && (
        <div className="lg:hidden fixed bottom-[7.5rem] right-4 rounded-full bg-leaf-700 px-4 py-2 text-sm text-leaf-50 shadow-lg">
          {cart.item_count} item{cart.item_count === 1 ? "" : "s"} · {rupees(cart.total)}
        </div>
      )}
    </main>
  );
}

/** A fresh kitchen ticket: the turmeric stub tears off when you reach for it. */
function NewChatTicket({ clearsCart, disabled, onClick }: { clearsCart: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="ticket">
      <span className="ticket-stub" aria-hidden="true">
        <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <path d="M8 3v10M3 8h10" />
        </svg>
      </span>
      <span className="ticket-body">
        New chat
        {clearsCart && <span className="ticket-note"> clears cart</span>}
      </span>
    </button>
  );
}

/**
 * New chat, but a group order is running: friends' food and the link they have are never thrown away without asking. Keeping it means staying in
 * this chat, which has the bill and the limits the user set in it; a new chat would carry on without them.
 */
function FriendsFood({ names, onKeep, onClear }: { names: string[]; onKeep: () => void; onClear: () => void }) {
  const title = names.length ? `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)} have` : `${names[0]} has`} food in this cart` : "Your group order is still open";
  return (
    <div
      role="dialog"
      aria-label="You have a group order"
      onKeyDown={(e) => e.key === "Escape" && onKeep()}
      className="absolute right-4 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-leaf-200 bg-surface p-4 text-sm shadow-lg"
    >
      <p className="font-semibold">{title}</p>
      <p className="mt-1 text-ink-soft">Starting a new chat {names.length ? "removes everyone’s dishes and" : "empties the cart and"} closes the group link.</p>
      <div className="mt-3 space-y-2">
        <button type="button" autoFocus onClick={onKeep} className="w-full rounded-full bg-leaf-700 py-2 font-medium text-leaf-50 hover:bg-leaf-800">
          Keep the group order
        </button>
        <button type="button" onClick={onClear} className="w-full rounded-full border border-mirch py-2 font-medium text-mirch hover:bg-mirch-50">
          Clear it and start fresh
        </button>
      </div>
    </div>
  );
}

function AssistantMessage({
  parts,
  billUpdate,
  mi,
  activePreviewKey,
  onConfirm,
  onEdit,
  onPick,
  cart,
  onNewBill,
}: {
  parts: AnyPart[];
  /** this bill appeared by itself, because a friend changed the cart */
  billUpdate: boolean;
  mi: number;
  activePreviewKey: string | null;
  cart: CartData;
  onNewBill: () => void;
  onConfirm: (p: PreviewData) => void;
  onEdit: () => void;
  /** only on the latest reply, while Genie is free: older options may have changed */
  onPick?: (d: Pick, reply: string) => void;
}) {
  // group consecutive tool calls into one "kitchen notes" block
  const blocks: { kind: "tools" | "part"; items: { p: AnyPart; pi: number }[] }[] = [];
  parts.forEach((p, pi) => {
    if (p.type === "step-start" || p.type === "data-cart" || p.type === "data-constraints" || p.type === "data-order-status" || p.type === "reasoning") return;
    if (isToolPart(p)) {
      const last = blocks[blocks.length - 1];
      if (last?.kind === "tools") last.items.push({ p, pi });
      else blocks.push({ kind: "tools", items: [{ p, pi }] });
    } else blocks.push({ kind: "part", items: [{ p, pi }] });
  });

  return (
    <div className="max-w-[92%] space-y-2">
      {blocks.map((b, bi) => {
        if (b.kind === "tools") {
          return (
            <div key={bi} className="border-l-2 border-leaf-200 pl-2">
              {b.items.map(({ p }) => (
                <TraceNote key={p.toolCallId} part={p as never} />
              ))}
            </div>
          );
        }
        const { p, pi } = b.items[0];
        if (p.type === "text") {
          const text = (p as { text: string }).text;
          return text.trim() ? (
            <div key={bi} className="text-[15px] leading-relaxed text-ink">
              <Markdown text={text} onPick={onPick && ((d) => onPick(d, text))} />
            </div>
          ) : null;
        }
        if (p.type === "data-continuing") {
          const { text } = p.data as { text: string | null };
          return text ? (
            <p key={bi} className="w-fit rounded-full border border-dashed border-leaf-700 px-3.5 py-1 text-sm">
              {text}
            </p>
          ) : null;
        }
        if (p.type === "data-preview") {
          return <PreviewChit key={bi} appeared={billUpdate} preview={p.data as PreviewData} active={activePreviewKey === `${mi}:${pi}`} onConfirm={() => onConfirm(p.data as PreviewData)} onEdit={onEdit} onNewBill={outdated(p.data as PreviewData, cart) ? onNewBill : undefined} />;
        }
        if (p.type === "data-order") {
          return (
            <div key={bi} className="max-w-md">
              <LiveOrder orderId={(p.data as OrderData).order_id} />
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

const MEAL_LABEL: Record<string, string> = { breakfast: "breakfast", lunch: "lunch", snacks: "evening snack", dinner: "dinner", "late-night": "late-night order" };

function Welcome({ firstName, sugg, profile, onPick }: { firstName: string | null; sugg: Suggestions | null; profile: ProfileView; onPick: (t: string) => void }) {
  const usual = sugg?.usual?.usual;
  const starters = [
    "Something spicy under ₹300, delivered in 30 minutes",
    "Biryani for 4 people under ₹1,200",
    "Kuch meetha chahiye, 150 ke andar",
    "What’s good for the weather right now?",
  ];
  return (
    <div className="pt-8 sm:pt-14">
      <h1 className="text-4xl sm:text-5xl font-extrabold tracking-[-0.03em] leading-[1.05]">
        {firstName ? `${firstName}, what are you hungry for?` : "What are you hungry for?"}
      </h1>
      <p className="mt-3 text-ink-soft max-w-prose">
        Say it the way you’d tell a friend. Genie only shows you {DIET_LABEL[profile.diet]?.toLowerCase()} dishes
        {profile.allergens.length ? ` without ${profile.allergens.map((a) => ALLERGEN_LABEL[a] ?? a).join(" or ")}` : ""}, and asks before ordering anything.
      </p>
      {usual && (
        <button
          type="button"
          onClick={() => onPick("Order my usual")}
          className="mt-6 block w-full max-w-md rounded-2xl border border-leaf-700 bg-leaf-100 px-4 py-3 text-left hover:bg-leaf-200"
        >
          <span className="block font-semibold">{sugg?.usual.scope === "meal" ? `Your usual ${MEAL_LABEL[sugg.usual.usual_meal ?? ""] ?? "order"}` : "Your usual"} from {usual.restaurant.name}</span>
          <span className="block text-sm text-ink-soft">{usual.dishes.map((d) => d.name).join(", ")}</span>
        </button>
      )}
      {sugg && sugg.suggestions.length > 0 && (
        <div className="mt-8">
          <p className="text-sm font-semibold">{sugg.headline}</p>
          <ul className="mt-2 grid sm:grid-cols-2 gap-2">
            {sugg.suggestions.slice(0, 4).map((s) => (
              <li key={s.dish_id}>
                <button
                  type="button"
                  onClick={() => onPick(`I'd like ${s.name} from ${s.restaurant_name}`)}
                  className="w-full rounded-xl border border-leaf-200 px-3 py-2 text-left hover:border-leaf-700"
                >
                  <span className="block font-medium">{s.name}</span>
                  <span className="block text-xs text-ink-soft">
                    {s.restaurant_name}, {rupees(s.price)}, ~{s.eta_minutes} min
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-8 flex flex-wrap gap-2">
        {starters.map((s) => (
          <button key={s} type="button" onClick={() => onPick(s)} className="rounded-full border border-leaf-200 px-3 py-1.5 text-sm text-ink-soft hover:border-leaf-700 hover:text-ink">
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}
