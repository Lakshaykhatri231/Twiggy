/**
 * Genie — Twiggy's own agent. It is a real MCP client of Twiggy's /mcp endpoint (the
 * same tools Claude/ChatGPT/Cursor get), plus a thin layer of CODE gates:
 *   - conversation constraints are injected into every tool call (tighten-only),
 *   - place_order is refused unless the user really said yes to a preview they saw,
 *   - vague first messages force exactly one clarifying question (no tools).
 *
 * The same `runGenieTurn` powers the web chat (streamed) and the eval script (headless).
 */
import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import { convertToModelMessages, isStepCount, streamText, type ToolSet, type UIMessage } from "ai";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client";
import { agentTraces, conversations, orders } from "../db/schema";
import { viewCart } from "../domain/cart";
import { catalog } from "../domain/catalog";
import { hasDevanagari, isHinglish, spokenNumbers, toLatin } from "../domain/hinglish";
import { menuWords } from "../domain/search";
import { getUsual } from "../domain/memory";
import { getProfile } from "../domain/profile";
import { TwiggyError } from "../domain/errors";
import { mentionsDiet, namedAllergens, readAllergies } from "./allergy";
import { readIntent, type IntentReading } from "./intent";
import { readSearch, similarForGenie } from "./similar";
import { extractTurnConstraints, isPlainYes, namesMeal, needsClarification, type Reply } from "./constraints";
import { asksForMore, clearCartGate, mayDropCart, dishIdsIn, placeOrderGate, seenDishIds, type GateResult } from "./gates";
import { stricterDiet, tighten } from "../domain/guardrails";
import { asksToClear, cartIsNew, cartMenu, headsUp } from "./continuing";
import { openGroup } from "../domain/groups";
import { readReply, type ReplyReading } from "./reply";
import { buildInstructions } from "./prompt";
import { llm, modelId, providerOptions } from "./model";
import { billBroken, billChangedByOthers, mergeTurn, parseState, previewState, type GenieState } from "./state";
import { latinOnly } from "./latin-stream";
import { honestAboutOrders } from "./claims";
import type { Language } from "@/lib/language";

/** The largest budget_limit the tools accept: more than any cart can cost. */
const NO_LIMIT = 1_000_000;

export const GUARDRAIL_CODES = new Set([
  "ALLERGEN_CONFLICT",
  "DIET_CONFLICT",
  "BUDGET_EXCEEDED",
  "RESTAURANT_CLOSED",
  "OUT_OF_DELIVERY_AREA",
  "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "INVALID_CONFIRMATION",
  "USER_CONFIRMATION_REQUIRED",
  "CART_RESTAURANT_CONFLICT",
]);

export { modelId } from "./model";

/** USD per 1M tokens. Defaults are an assumption for a Gemini Flash-class model; override via env. */
export function priceTable() {
  return {
    input: Number(process.env.LLM_PRICE_INPUT_PER_M ?? (process.env.LLM_PROVIDER === "azure" ? 0.4 : 0.3)),
    output: Number(process.env.LLM_PRICE_OUTPUT_PER_M ?? (process.env.LLM_PROVIDER === "azure" ? 1.6 : 2.5)),
  };
}

export function costUsd(inputTokens: number, outputTokens: number) {
  const p = priceTable();
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

// ───────────── conversation persistence ─────────────

export async function loadConversation(userId: string, id?: string | null) {
  if (id) {
    const [c] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.userId, userId)))
      .limit(1);
    if (c) return c;
  }
  const [c] = await db.insert(conversations).values({ userId, ...(id && /^[0-9a-f-]{36}$/i.test(id) ? { id } : {}) }).onConflictDoNothing().returning();
  if (!c) throw new TwiggyError("NOT_FOUND", "Conversation not found."); // someone else's
  return c;
}

export function textOf(m: UIMessage): string {
  return m.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join(" ")
    .trim();
}

/**
 * Leave out turns that got no answer. A message the model provider's safety filter refused would
 * otherwise be sent again with every later message, and the whole chat would keep failing.
 */
export function answered(history: UIMessage[]): UIMessage[] {
  const hasContent = (m?: UIMessage) => m?.role === "assistant" && m.parts.some((p) => (p.type === "text" && p.text.trim()) || p.type.startsWith("tool-") || p.type === "dynamic-tool");
  return history.filter((m, i) => (m.role === "user" ? hasContent(history[i + 1]) : hasContent(m)));
}

/** Every amount the user has written in this chat. */
function amountsIn(messages: UIMessage[]): Set<number> {
  const words = messages.filter((m) => m.role === "user").map((m) => spokenNumbers(toLatin(textOf(m)).toLowerCase().replace(/(\d),(?=\d{2,3}\b)/g, "$1")));
  return new Set(words.flatMap((w) => w.match(/\d+/g) ?? []).map(Number));
}

/** An allergy or diet in a message that got no answer (say, a network error) still counts afterwards. */
export async function rememberRules(raw: unknown, message: UIMessage): Promise<GenieState> {
  const snap = await catalog();
  const { allergens, diet } = extractTurnConstraints(textOf(message), [...new Set([...snap.dishById.values()].map((d) => d.name.split(" (")[0]))]);
  return mergeTurn(parseState(raw), { allergens, diet });
}

const MAX_STEPS = 10;
const CART_TOOLS = new Set(["add_to_cart", "remove_from_cart", "clear_cart", "preview_order", "place_order"]);

// ───────────── tool wrapping ─────────────

type McpResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };

function errorCode(r: McpResult): string | undefined {
  if (!r?.isError) return undefined;
  try {
    return (JSON.parse(r.content?.find((c) => c.type === "text")?.text ?? "{}") as { error?: { code?: string } }).error?.code;
  } catch {
    return undefined;
  }
}

function gateError(code: string, message: string): McpResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code, message, enforced_by: "genie-confirmation-gate" } }) }] };
}

export type Emit = (part: { type: `data-${string}`; id?: string; data: unknown; transient?: boolean }) => void;

export interface TurnStats {
  toolCalls: number;
  blockedAttempts: number;
  blocked: { tool: string; code: string }[];
  calls: { tool: string; input: unknown; code?: string; ms: number }[];
  /** Tokens of small model calls made inside a tool, for an honest cost. */
  sideTokens: { input: number; output: number };
}

function addSide(stats: TurnStats, input: number, output: number) {
  stats.sideTokens.input += input;
  stats.sideTokens.output += output;
}

function wrapTools(userId: string, raw: ToolSet, getState: () => GenieState, setState: (s: GenieState) => void, latestReply: Reply, clearing: { isGroupCart: boolean; saysYes: boolean; mayDrop: boolean; /** already in the cart, and this message doesn't ask for more of it */ had: Map<string, { name: string; quantity: number }> }, mealNamed: boolean, amountsSaid: Set<number>, seenDishes: Set<string>, emit: Emit, stats: TurnStats): ToolSet {
  const out: ToolSet = {};
  for (const [name, t] of Object.entries(raw)) {
    const exec = t.execute;
    if (!exec) continue;
    out[name] = {
      ...t,
      execute: async (input: unknown, opts: Parameters<NonNullable<typeof exec>>[1]) => {
        const t0 = Date.now();
        const state = getState();
        const c = state.constraints;
        const args = { ...((input ?? {}) as Record<string, unknown>) };

        // Inject conversation constraints (Twiggy re-validates them; they can only tighten).
        if (["search_restaurants", "get_menu", "get_usual", "get_suggestions", "add_to_cart", "preview_order"].includes(name) && c.allergens.length) {
          const given = Array.isArray(args.exclude_allergens) ? (args.exclude_allergens as string[]) : [];
          args.exclude_allergens = [...new Set([...given, ...c.allergens])];
        }
        if (["search_restaurants", "get_menu", "get_usual", "get_suggestions", "add_to_cart", "preview_order"].includes(name) && c.diet && c.diet !== "nonveg") args.stricter_diet = c.diet;
        if (["add_to_cart", "preview_order"].includes(name)) {
          // The hard cap is only what the user stated in this chat (tracked in code from their own words).
          // The model can't invent one, e.g. from the profile's usual budget, which is soft: going over it
          // is allowed and Twiggy asks the user to confirm that amount.
          // An amount the user did write ("300 is absolutely all I have") stays when only the model understood it.
          args.user_raised_limit = true; // ours comes from the user's own words, so a higher one is theirs
          if (c.maxTotal != null) args.budget_limit = c.maxTotal;
          else if (!amountsSaid.has(Number(args.budget_limit))) args.budget_limit = NO_LIMIT; // said out loud, or the cart would keep a limit the user has since dropped
        }
        // "my usual" with the meal filled in from the clock would stop at "no usual snack" instead of the overall usual
        if (name === "get_usual" && !mealNamed && args.meal !== "any") delete args.meal;
        if (name === "search_restaurants") {
          if (c.diet === "veg" || c.diet === "jain") args.veg_only = true;
          if (c.maxTotal != null && args.max_price == null) args.max_price = c.maxTotal;
        }

        let result: McpResult;
        if (name === "place_order") {
          const gate = placeOrderGate(state, args.confirmation_id as string | undefined, latestReply);
          if (!gate.allow) {
            if (gate.recordReconfirm && state.lastPreview) {
              setState({ ...state, reconfirmAskedTurn: state.turn, reconfirmForPreview: state.lastPreview.id });
            }
            result = gateError(gate.code, gate.message);
          } else {
            args.confirm_high_value = gate.confirmHighValue;
            result = (await exec(args, opts)) as McpResult;
          }
        } else if (name === "clear_cart") {
          const gate: GateResult =
            clearing.isGroupCart || clearing.saysYes || clearing.mayDrop
              ? clearCartGate(state, clearing.isGroupCart, clearing.saysYes)
              : { allow: false, code: "USER_CONFIRMATION_REQUIRED", message: "Nothing was cleared: the user has not asked to drop the food in the cart. One order comes from one restaurant. Tell them what is in the cart, ask whether to keep it or replace it with the other dish, and wait for their reply." };
          if (!gate.allow) setState({ ...state, ...(clearing.isGroupCart ? { clearAskedTurn: state.turn } : { replaceAskedTurn: state.turn }) });
          result = gate.allow ? ((await exec(args, opts)) as McpResult) : gateError(gate.code, gate.message);
        } else if (name === "add_to_cart" && !seenDishes.has(String(args.dish_id))) {
          // The model sometimes invents a dish id instead of searching, and an invented id can be a real, wrong dish
          result = gateError("DISH_NOT_LOOKED_UP", `No tool has returned dish ${String(args.dish_id)} in this chat, so it was not added. Find the dish the user asked for with search_restaurants or get_menu, then add it with the id from the result.`);
        } else if (name === "add_to_cart" && args.mode !== "set" && clearing.had.has(String(args.dish_id))) {
          const has = clearing.had.get(String(args.dish_id))!;
          result = gateError("ALREADY_IN_CART", `${has.name} is already in the cart (${has.quantity}), and the user did not ask for more, so nothing was added. Carry on with the cart as it is. To change the quantity, use mode="set".`);
        } else {
          // without it Twiggy answers with the conflict, which says what would be lost
          if (name === "add_to_cart" && !clearing.mayDrop) delete args.replace_cart;
          result = (await exec(args, opts)) as McpResult;
          if (name === "search_restaurants" && !result.isError && result.structuredContent) {
            // Food we don't sell: only really similar dishes, or none. The same filters go along on every search.
            const { query, dish_query, cuisine, ...filters } = args;
            const elsewhere = Boolean((result.structuredContent.sold_in_cities as string[] | undefined)?.length);
            // the cuisine is the model's guess at where such food would be, unless it is all that was searched for
            const words = [...new Set([query, dish_query].filter(Boolean).map(String))].join(" ") || (elsewhere ? String(cuisine ?? "") : "");
            const structuredContent = await similarForGenie(
              { userId },
              filters,
              result.structuredContent,
              words,
              async (dish) => ((await exec({ ...filters, dish_query: dish }, opts)) as McpResult).structuredContent ?? null,
              (i, o) => addSide(stats, i, o),
            );
            if (structuredContent !== result.structuredContent) result = { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
          }
        }

        const code = errorCode(result);
        if (!code && (name === "clear_cart" || name === "remove_from_cart" || args.replace_cart || args.mode === "set")) clearing.had.clear();
        // The model sometimes adds the same dish twice in one turn: "2 Kadai Paneer" became four
        else if (!code && name === "add_to_cart") {
          const item = (result.structuredContent?.items as { dish_id: string; name: string; quantity: number }[] | undefined)?.find((i) => i.dish_id === args.dish_id);
          if (item) clearing.had.set(item.dish_id, item);
        }
        if (code === "CART_RESTAURANT_CONFLICT") setState({ ...getState(), replaceAskedTurn: getState().turn });
        else if (args.replace_cart && !code) setState({ ...getState(), replaceAskedTurn: undefined }); // the next swap is asked about again
        if (!result.isError) for (const id of dishIdsIn(result)) seenDishes.add(id);
        stats.toolCalls++;
        stats.calls.push({ tool: name, input: args, code, ms: Date.now() - t0 });
        if (code && GUARDRAIL_CODES.has(code)) {
          stats.blockedAttempts++;
          stats.blocked.push({ tool: name, code });
        }

        const sc = result.structuredContent;
        if (!result.isError && sc) {
          const version = sc.cart_version ?? (name.includes("cart") ? sc.version : undefined);
          if (typeof version === "number") setState({ ...getState(), cartSeen: { id: (sc.cart_id as string) ?? null, version } });
          if (["add_to_cart", "view_cart", "remove_from_cart", "clear_cart"].includes(name)) emit({ type: "data-cart", id: "cart", data: sc });
          if (name === "preview_order") {
            setState({ ...getState(), ...previewState(sc, getState().turn) });
            emit({ type: "data-preview", id: "preview", data: sc });
          }
          if (name === "place_order") {
            setState({ ...getState(), lastOrderId: String(sc.order_id), lastPreview: undefined });
            emit({ type: "data-order", id: `order-${sc.order_id}`, data: sc });
            emit({ type: "data-cart", id: "cart", data: { empty: true, items: [], total: 0, item_count: 0, restaurant: null } });
          }
          if (name === "cancel_order" || name === "track_order") emit({ type: "data-order-status", id: `status-${sc.order_id}`, data: sc });
        }
        return result;
      },
    } as ToolSet[string];
  }
  return out;
}

// ───────────── one turn ─────────────

export interface TurnInput {
  userId: string;
  /** bearer for Twiggy MCP: the web session token, or an eval token */
  token: string;
  /** e.g. https://twiggy.app — Genie calls `${baseUrl}/mcp` */
  baseUrl: string;
  conversationId?: string | null;
  message: UIMessage;
  /** the language the user picked in the UI; when absent Genie mirrors the message */
  language?: Language;
  /** confirmation id of the bill on the user's screen when they sent the message */
  billSeen?: string;
  /** pre-loaded conversation row (the chat route loads it to seed the UI stream) */
  convo?: Awaited<ReturnType<typeof loadConversation>>;
  emit?: Emit;
  now?: Date;
}

export async function runGenieTurn(input: TurnInput) {
  const started = Date.now();
  const emit: Emit = input.emit ?? (() => {});
  const convo = input.convo ?? (await loadConversation(input.userId, input.conversationId));
  const history = (convo.messages as UIMessage[]) ?? [];
  const userText = textOf(input.message);
  if (!userText) throw new TwiggyError("VALIDATION_ERROR", "Empty message.");
  if (userText.length > 2000) throw new TwiggyError("VALIDATION_ERROR", "Message too long.");

  // ── understanding the turn ──
  let state = parseState(convo.state);
  // A bill the cart has moved on from can't be agreed to. Dropping it here means one new bill and one yes,
  // instead of asking about the old one first; place_order would refuse the old one anyway.
  const cart = await viewCart({ userId: input.userId });
  // The same for a bill that isn't the one on the user's screen: their yes was about another one.
  const otherBill = input.billSeen && state.lastPreview?.id !== input.billSeen ? state.lastPreview : undefined;
  const oldBill = billChangedByOthers(state, cart) ?? otherBill;
  if (oldBill) state = { ...state, lastPreview: undefined, reconfirmAskedTurn: undefined, reconfirmForPreview: undefined };
  const lastAsked = history.findLast((m) => m.role === "assistant");
  const lastText = lastAsked ? textOf(lastAsked) : "";
  const wanting: Promise<IntentReading> =
    (state.lastPreview ?? oldBill) && isPlainYes(userText, (state.lastPreview ?? oldBill)!.total) ? Promise.resolve({ intent: "act", inputTokens: 0, outputTokens: 0 }) : readIntent(userText, lastText);
  const reading: Promise<ReplyReading> = state.lastPreview
    ? readReply(userText, lastText, state.lastPreview.total, cart.is_group_cart)
    : Promise.resolve({ reply: "other", inputTokens: 0, outputTokens: 0 }); // no bill on screen, nothing to agree to

  const [profile, snap, pastOrders] = await Promise.all([
    getProfile(input.userId),
    catalog(),
    db.select({ n: sql<number>`count(*)::int` }).from(orders).where(eq(orders.userId, input.userId)),
  ]);
  const dishNames = [...new Set([...snap.dishById.values()].map((d) => d.name.split(" (")[0]))];
  const said = extractTurnConstraints(userText, dishNames, snap.restaurants.map((r) => r.name));
  const covered = new Set([...profile.allergens, ...state.constraints.allergens, ...said.allergens]);
  const eatsMeat = ![profile.diet, state.constraints.diet, said.diet].some((d) => d === "veg" || d === "jain");
  const [{ reply: billReply, ...replyUsage }, wanted, allergy] = await Promise.all([
    reading,
    wanting,
    readAllergies(userText, namedAllergens(userText, dishNames).filter((a) => !covered.has(a)), eatsMeat && mentionsDiet(userText, dishNames)),
  ]);
  const before = { diet: profile.diet, allergens: [...profile.allergens, ...state.constraints.allergens], ...(state.constraints.diet ? { diet: stricterDiet(profile.diet, state.constraints.diet) } : {}) };
  state = mergeTurn({ ...state, turn: state.turn + 1 }, { ...said, allergens: [...said.allergens, ...allergy.avoid], diet: allergy.noMeat ? "veg" : said.diet });
  // "Oh, I'm allergic to peanuts" after the bill: that bill was made without knowing it, so no yes can use it.
  // The next one is checked against the new rule.
  const newRule = state.lastPreview && billBroken(state, before) ? state.lastPreview : undefined;
  if (newRule) emit({ type: "data-bill-void", id: "bill-void", data: { confirmation_id: newRule.id } }); // its button goes away on the page
  if (newRule) state = { ...state, lastPreview: undefined, reconfirmAskedTurn: undefined, reconfirmForPreview: undefined };
  const hasPastOrders = (pastOrders[0]?.n ?? 0) > 0;
  const stats: TurnStats = { toolCalls: 0, blockedAttempts: 0, blocked: [], calls: [], sideTokens: { input: 0, output: 0 } };
  const context = { hasHistory: history.some((m) => m.role === "assistant"), cartEmpty: cart.empty, hasPastOrders, menuWords: menuWords(snap) };
  let clarifyReason = needsClarification(userText, context);
  // "shawarma dikhao" does name a food, just not one on our menu: search and say so, instead of asking what they want
  if (clarifyReason && !needsClarification(userText, { ...context, namesFood: true })) {
    if ((await readSearch(userText, dishNames, (i, o) => addSide(stats, i, o))).kind === "food") clarifyReason = null;
  }
  const usual = hasPastOrders && history.length === 0 ? (await getUsual({ userId: input.userId, now: input.now })).suggestion : null;

  emit({ type: "data-constraints", id: "constraints", data: { ...state.constraints, profileAllergens: profile.allergens, diet: profile.diet }, transient: false });

  const cuisines = clarifyReason ? [...new Set(snap.restaurants.filter((r) => r.city === profile.city && r.isOpen).map((r) => r.cuisine))] : [];
  // Decided in code: with English tool results around it, the model tends to answer Hinglish in English
  const language = input.language === "en" && (isHinglish(userText) || hasDevanagari(userText)) ? "hinglish" : (input.language ?? (hasDevanagari(userText) ? "hi" : undefined));
  // Agreeing to the bill is always acting, however the message was labelled. When the label could not be read,
  // a plain yes answers what Genie just asked; an order still needs a bill and a yes of its own.
  // Dropping the cart is decided here too: the label called "start fresh" small talk. A group cart still needs a yes (clearCartGate).
  const clearing = !cart.empty && (asksToClear(userText) || (state.clearAskedTurn === state.turn - 1 && isPlainYes(userText)));
  // a yes to "end the group order?" is never a yes to a bill that is still on screen
  const reply = clearing || newRule ? "other" : billReply;
  const intent = clearing || billReply === "affirmative" || (wanted.intent === "unsure" && isPlainYes(userText)) ? "act" : wanted.intent;
  const continuing = cartIsNew(state, cart);
  if (continuing) {
    // no heads-up for "start fresh": carrying on is not what they want
    const text = clearing ? null : headsUp(cart, intent, language ?? (isHinglish(userText) ? "hinglish" : "en"));
    emit({ type: "data-continuing", id: "continuing", data: { cart_id: cart.cart_id, text } });
    state = { ...state, cartSeen: { id: cart.cart_id, version: cart.version } };
  }
  const group = cart.is_group_cart ? await openGroup(input.userId) : null;
  const instructions = buildInstructions(profile, state, cart, { continuing: continuing && !clearing ? cartMenu(snap.dishesByRestaurant.get(cart.restaurant!.id) ?? [], userText, tighten({ diet: profile.diet, allergens: profile.allergens }, { diet: state.constraints.diet, allergens: state.constraints.allergens })) : undefined, group, clarifyReason, intent, billOutdated: Boolean(oldBill), newRule: Boolean(newRule), usual, language, agreed: reply === "affirmative", now: input.now, cuisines });
  const messages = [...answered(history), input.message].slice(-40);
  // The model reads Hindi script in Latin letters, like every rule here does. Azure's content filter refuses
  // some ordinary Hindi requests ("कुछ मीठा दिखाओ 300 रुपये तक") but not the same words in Latin letters.
  const forModel = messages.map((m) => (m.role === "user" ? { ...m, parts: m.parts.map((p) => (p.type === "text" ? { ...p, text: toLatin(p.text) } : p)) } : m));

  // ── tools: Twiggy MCP, wrapped with the code gates ──
  let mcp: MCPClient | null = null;
  let tools: ToolSet = {};
  if (!clarifyReason) {
    mcp = await createMCPClient({
      transport: { type: "http", url: `${input.baseUrl}/mcp`, headers: { Authorization: `Bearer ${input.token}` } },
      clientName: "twiggy-genie",
    });
    const raw = (await mcp.tools()) as ToolSet;
    tools = wrapTools(input.userId, raw, () => state, (s) => (state = s), reply, { isGroupCart: cart.is_group_cart, saysYes: clearing, mayDrop: mayDropCart(state, userText, lastText), had: new Map(cart.items.filter((i) => !asksForMore(userText, i.name)).map((i) => [i.dish_id, i])) }, namesMeal(userText), amountsIn([...history, input.message]), seenDishIds(messages, instructions), emit, stats);
  }

  // Unless the user asked for a change, this turn can't touch the cart, make a bill or order
  const usable = intent !== "act" ? Object.fromEntries(Object.entries(tools).filter(([name]) => !CART_TOOLS.has(name))) : tools;

  /** Asked when Genie says that an order went through. An empty cart after an earlier order means it is talking about that one. */
  const orderClaim = () => {
    const did = (...names: string[]) => stats.calls.some((c) => names.includes(c.tool) && !c.code);
    const hasOrdered = hasPastOrders || Boolean(state.lastOrderId);
    if (did("place_order") || (hasOrdered && cart.empty && !did("add_to_cart"))) return "fine";
    return hasOrdered ? "add" : "replace";
  };

  const result = streamText({
    model: llm(),
    instructions,
    messages: await convertToModelMessages(forModel, { tools, ignoreIncompleteToolCalls: true }),
    tools: usable,
    toolChoice: clarifyReason ? "none" : "auto",
    toolCallConcurrency: 1,
    stopWhen: isStepCount(MAX_STEPS),
    // the last step has to be words: a turn that only searched would leave the user without an answer
    // An outdated bill: make the new one first. Told only in words, the model kept trusting the old bill in the chat.
    prepareStep: ({ stepNumber }) => (stepNumber === 0 && clearing && usable.clear_cart ? { toolChoice: { type: "tool", toolName: "clear_cart" } } : stepNumber === 0 && oldBill && usable.preview_order ? { toolChoice: { type: "tool", toolName: "preview_order" } } : stepNumber >= (intent === "act" ? MAX_STEPS : 5) - 1 ? { toolChoice: "none" } : undefined),
    temperature: 0.2,
    experimental_transform: [...(language && language !== "hi" ? [latinOnly()] : []), honestAboutOrders(orderClaim, language)],
    providerOptions: providerOptions(),
  });

  /** Persist messages + state + trace. Call once the UI stream (or headless run) is complete. */
  const finalize = async (finalMessages: UIMessage[]) => {
    try {
      // a failed model call rejects the usage promise; still save the conversation and a trace
      const usage = await Promise.resolve(result.totalUsage).catch(() => ({ inputTokens: 0, outputTokens: 0 }));
      const inputTokens = (usage.inputTokens ?? 0) + replyUsage.inputTokens + wanted.inputTokens + allergy.inputTokens + stats.sideTokens.input;
      const outputTokens = (usage.outputTokens ?? 0) + replyUsage.outputTokens + wanted.outputTokens + allergy.outputTokens + stats.sideTokens.output;
      const title = convo.title ?? userText.slice(0, 60);
      await db
        .update(conversations)
        .set({ messages: finalMessages.slice(-60), state: state as unknown as Record<string, unknown>, title, updatedAt: new Date() })
        .where(eq(conversations.id, convo.id));
      await db.insert(agentTraces).values({
        conversationId: convo.id,
        userId: input.userId,
        model: modelId(),
        inputTokens,
        outputTokens,
        toolCalls: stats.toolCalls,
        blockedAttempts: stats.blockedAttempts,
        latencyMs: Date.now() - started,
        costUsd: costUsd(inputTokens, outputTokens),
      });
      return { inputTokens, outputTokens };
    } finally {
      await mcp?.close().catch(() => {});
    }
  };

  return { result, conversationId: convo.id, messages, stats, getState: () => state, clarifyReason, finalize, started };
}
