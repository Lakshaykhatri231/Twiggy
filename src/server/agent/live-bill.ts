/**
 * A friend changed the cart while the host is looking at a bill: put the new bill in the chat, without a model call.
 * The host still has to say yes to it, and the chat route checks that the yes was about the bill on their screen.
 */
import { randomUUID } from "node:crypto";
import type { UIMessage } from "ai";
import { and, eq } from "drizzle-orm";
import type { Language } from "@/lib/language";
import { db } from "../db/client";
import { conversations } from "../db/schema";
import { viewCart } from "../domain/cart";
import { isTwiggyError, TwiggyError } from "../domain/errors";
import { previewOrder } from "../domain/orders";
import { billChangedByOthers, parseState, previewState } from "./state";

type Item = { dish_id: string; name: string; quantity: number; added_by?: string | null };
type Bill = Awaited<ReturnType<typeof previewOrder>>;

const WORDS: Record<Language, { added: (who: string | null, what: string) => string; removed: (what: string) => string; ask: (b: Bill) => string; budget: (n: number) => string }> = {
  en: {
    added: (who, what) => `${who ?? "You"} added ${what}.`,
    removed: (what) => `${what} was removed.`,
    ask: (b) => `The new total is ₹${b.total}, ETA about ${b.eta_minutes} minutes, delivery to ${b.deliver_to}. Shall I place the order?`,
    budget: (n) => `This is above your usual budget of ₹${n}.`,
  },
  hinglish: {
    added: (who, what) => (who ? `${who} ne ${what} add kiya.` : `Aapne ${what} add kiya.`),
    removed: (what) => `${what} hata diya gaya.`,
    ask: (b) => `Naya total ₹${b.total}, ${b.eta_minutes} minute mein aa jayega, delivery ${b.deliver_to}. Order kar doon?`,
    budget: (n) => `Yeh aapke usual budget ₹${n} se zyada hai.`,
  },
  hi: {
    added: (who, what) => (who ? `${who} ने ${what} जोड़ा।` : `आपने ${what} जोड़ा।`),
    removed: (what) => `${what} हटा दिया गया।`,
    ask: (b) => `नया total ₹${b.total}, करीब ${b.eta_minutes} मिनट में, delivery ${b.deliver_to}. ऑर्डर कर दूँ?`,
    budget: (n) => `यह आपके usual budget ₹${n} से ज़्यादा है।`,
  },
};

/** What changed between two bills, in words. */
export function billChange(before: Item[], bill: Bill, language: Language): string {
  const w = WORDS[language];
  const key = (i: Item) => `${i.dish_id}:${i.added_by ?? ""}`;
  const count = (items: Item[]) => new Map(items.map((i) => [key(i), i.quantity]));
  const [old, now] = [count(before), count(bill.items)];
  const lines = [
    ...bill.items.flatMap((i) => (i.quantity > (old.get(key(i)) ?? 0) ? [w.added(i.added_by ?? null, `${i.quantity - (old.get(key(i)) ?? 0)} × ${i.name}`)] : [])),
    ...before.flatMap((i) => (i.quantity > (now.get(key(i)) ?? 0) ? [w.removed(`${i.quantity - (now.get(key(i)) ?? 0)} × ${i.name}`)] : [])),
  ];
  return [...lines, ...(bill.over_budget ? [w.budget(bill.default_budget)] : []), w.ask(bill)].join(" ");
}

/** The chat with the new bill in it, or null when there is nothing to update or no valid bill can be made. */
export async function refreshBill(userId: string, conversationId: string, language: Language): Promise<UIMessage[] | null> {
  const [convo] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
    .limit(1);
  if (!convo) throw new TwiggyError("NOT_FOUND", "Conversation not found.");
  if (convo.state.pendingSince) return null; // Genie is answering, and looks at the cart itself
  const state = parseState(convo.state);
  if (!billChangedByOthers(state, await viewCart({ userId }))) return null;

  const { allergens, diet, maxTotal } = state.constraints;
  const bill = await previewOrder({ userId }, { extra: { allergens, ...(diet ? { diet } : {}) }, budget_limit: maxTotal }).catch((e) => {
    if (isTwiggyError(e)) return null; // over the limit said in this chat, restaurant closed…: Genie explains it when asked for the new bill
    throw e;
  });
  if (!bill) return null;

  // One updated bill, however many friends add food: it replaces the one before it and says all that changed
  const all = convo.messages as UIMessage[];
  const messages = (all.at(-1)?.metadata as { bill_update?: boolean } | undefined)?.bill_update ? all.slice(0, -1) : all;
  const shown = messages.flatMap((m) => m.parts as { type: string; data?: unknown }[]).findLast((p) => p.type === "data-preview")?.data as { items?: Item[] } | undefined;
  const update: UIMessage = {
    id: randomUUID(),
    role: "assistant",
    metadata: { bill_update: true },
    parts: [
      { type: "data-preview", id: "preview", data: bill },
      { type: "text", text: billChange(shown?.items ?? [], bill, language) },
    ],
  };
  const next = [...messages, update].slice(-60);
  // Nothing is written if a message arrived meanwhile
  const saved = await db
    .update(conversations)
    .set({ messages: next, state: { ...state, ...previewState(bill, state.turn) }, updatedAt: new Date() })
    .where(and(eq(conversations.id, convo.id), eq(conversations.updatedAt, convo.updatedAt)))
    .returning({ id: conversations.id });
  return saved.length ? next : null;
}
