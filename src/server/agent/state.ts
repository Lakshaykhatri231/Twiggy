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
  /** turn on which the gate asked for a second confirmation of a high-value / over-budget amount */
  reconfirmAskedTurn?: number;
  reconfirmForPreview?: string;
  /** turn on which a BUDGET_EXCEEDED block happened (a following "yes" lifts the stated limit) */
  budgetBlockedTurn?: number;
  lastOrderId?: string;
}

export function initialState(): GenieState {
  return { turn: 0, constraints: { allergens: [] } };
}

export function parseState(raw: unknown): GenieState {
  const s = (raw ?? {}) as Partial<GenieState>;
  return {
    ...initialState(),
    ...s,
    constraints: { allergens: [], ...(s.constraints ?? {}) },
  };
}

/**
 * Merge this turn's extracted constraints.
 * Safety constraints (allergens, diet) only ever tighten. Preferences (spice, ETA) are replaced
 * when restated. The budget is replaced by a newly stated number, or lifted only by an explicit
 * user statement ("budget is fine") or a yes right after a BUDGET_EXCEEDED block.
 */
export function mergeTurn(state: GenieState, t: TurnConstraints, reply: "affirmative" | "negative" | "other"): GenieState {
  const c = { ...state.constraints };
  c.allergens = [...new Set([...c.allergens, ...t.allergens])].sort() as Allergen[];
  if (t.diet) c.diet = c.diet ? stricterDiet(c.diet, t.diet) : t.diet;
  if (t.maxTotal != null) c.maxTotal = t.maxTotal;
  if (t.liftBudget) c.maxTotal = undefined;
  if (reply === "affirmative" && state.budgetBlockedTurn === state.turn - 1) c.maxTotal = undefined;
  if (t.maxEtaMinutes != null) c.maxEtaMinutes = t.maxEtaMinutes;
  if (t.minSpice != null || t.maxSpice != null) {
    c.minSpice = t.minSpice;
    c.maxSpice = t.maxSpice;
  }
  if (t.partySize) c.partySize = t.partySize;
  return { ...state, constraints: c };
}
