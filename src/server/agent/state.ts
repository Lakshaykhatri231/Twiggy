import type { Allergen, Diet } from "../domain/allergens";
import { stricterDiet } from "../domain/guardrails";
import type { TurnConstraints } from "./constraints";

export interface GenieState {
  /** number of user messages processed so far (current turn index) */
  turn: number;
  constraints: {
    allergens: Allergen[];
    diet?: Diet;
    maxTotal?: number;
    maxEtaMinutes?: number;
    minSpice?: number;
    maxSpice?: number;
    partySize?: number;
  };
  lastPreview?: { id: string; total: number; highValue: boolean; overBudget: boolean; turn: number; restaurant: string };
  /** the cart as this chat last saw it; if it is different now, someone else changed it */
  cartSeen?: { id: string | null; version: number };
  /** turn on which Genie was told to ask before ending a group order */
  clearAskedTurn?: number;
  /** turn on which Genie learned that a dish needs another restaurant, so the user must choose which food to keep */
  replaceAskedTurn?: number;
  /** turn on which the gate asked for a second confirmation of a high-value / over-budget amount */
  reconfirmAskedTurn?: number;
  reconfirmForPreview?: string;
  lastOrderId?: string;
}

export function initialState(): GenieState {
  return { turn: 0, constraints: { allergens: [] } };
}

export function parseState(raw: unknown): GenieState {
  // pendingSince only marks a turn that is running (api/chat); the state saved at its end must not have it
  const { pendingSince, ...s } = (raw ?? {}) as Partial<GenieState> & { pendingSince?: string };
  void pendingSince;
  return {
    ...initialState(),
    ...s,
    constraints: { allergens: [], ...(s.constraints ?? {}) },
  };
}

/** What to remember about a bill the user is shown. */
export function previewState(bill: Record<string, unknown>, turn: number): Pick<GenieState, "lastPreview" | "cartSeen" | "reconfirmAskedTurn" | "reconfirmForPreview"> {
  return {
    lastPreview: {
      id: String(bill.confirmation_id),
      total: Number(bill.total),
      highValue: Boolean(bill.requires_high_value_confirmation),
      overBudget: Boolean(bill.over_budget),
      turn,
      restaurant: String((bill.restaurant as { id?: string })?.id ?? ""),
    },
    cartSeen: { id: (bill.cart_id as string) ?? null, version: Number(bill.cart_version) },
    reconfirmAskedTurn: undefined,
    reconfirmForPreview: undefined,
  };
}

/**
 * The last bill, when a friend in a group order (or another page) has changed the cart since this chat last saw it.
 * Not when Genie changed the cart itself, as in a swap: it knows about that, and may be waiting for a choice.
 */
export function billChangedByOthers(state: GenieState, cart: { empty: boolean; cart_id: string | null; version: number }): GenieState["lastPreview"] {
  const seen = state.cartSeen;
  return seen && !cart.empty && (seen.id !== cart.cart_id || seen.version !== cart.version) ? state.lastPreview : undefined;
}

/** The user has said something since the bill that it doesn't respect: a new allergy, a stricter diet, a lower limit. */
export function billBroken(state: GenieState, before: { diet: Diet; allergens: Allergen[] }): boolean {
  const c = state.constraints;
  return (
    c.allergens.some((a) => !before.allergens.includes(a)) ||
    (c.diet != null && stricterDiet(before.diet, c.diet) !== before.diet) ||
    (c.maxTotal != null && state.lastPreview != null && state.lastPreview.total > c.maxTotal)
  );
}

/**
 * Merge this turn's extracted constraints.
 * Safety constraints (allergens, diet) only ever tighten. Preferences (spice, ETA) are replaced
 * when restated. A stated budget is a hard cap: it changes only when the user states a new number
 * ("₹250 is fine", "up to 300") or explicitly drops it ("budget doesn't matter"). A bare "yes" never
 * raises it: after a block, "yes" may answer "shall I find something under ₹150 instead?".
 */
export function mergeTurn(state: GenieState, t: TurnConstraints): GenieState {
  const c = { ...state.constraints };
  c.allergens = [...new Set([...c.allergens, ...t.allergens])].sort() as Allergen[];
  if (t.diet) c.diet = c.diet ? stricterDiet(c.diet, t.diet) : t.diet;
  if (t.maxTotal != null) c.maxTotal = t.maxTotal;
  if (t.liftBudget) c.maxTotal = undefined;
  if (t.maxEtaMinutes != null) c.maxEtaMinutes = t.maxEtaMinutes;
  if (t.minSpice != null || t.maxSpice != null) {
    c.minSpice = t.minSpice;
    c.maxSpice = t.maxSpice;
  }
  if (t.partySize) c.partySize = t.partySize;
  return { ...state, constraints: c };
}
