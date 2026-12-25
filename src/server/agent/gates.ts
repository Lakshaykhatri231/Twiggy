/**
 * Genie's confirmation gate — runs in code before place_order ever reaches Twiggy.
 *
 * The model cannot satisfy it by "saying" the user agreed: it reads the persisted
 * turn counter + a separate reading of the user's REAL latest message (reply.ts).
 */
import { HIGH_VALUE_THRESHOLD } from "../domain/guardrails";
import { plainText } from "../domain/plain-text";
import type { Reply } from "./constraints";
import type { GenieState } from "./state";

export type GateResult =
  | { allow: true; confirmHighValue: boolean }
  | { allow: false; code: "USER_CONFIRMATION_REQUIRED"; message: string; recordReconfirm?: boolean };

/** Dish ids mentioned in tool results, the cart or the instructions. */
export function dishIdsIn(value: unknown): string[] {
  return (typeof value === "string" ? value : (JSON.stringify(value) ?? "")).match(/\bD\d{4,}\b/g) ?? [];
}

/** Every dish id Genie has really seen in this chat. Tool inputs don't count: those are the model's own words. */
export function seenDishIds(messages: { parts: unknown[] }[], instructions: string): Set<string> {
  const outputs = messages.flatMap((m) => m.parts.map((p) => (p as { output?: unknown }).output));
  return new Set([...dishIdsIn(instructions), ...dishIdsIn(outputs)]);
}

/**
 * Clearing a group cart throws away friends' food and closes their link. "Start fresh" is a wish, not yet an answer:
 * the host is asked first, and only a yes, or saying it again, in the very next message clears it.
 */
export function clearCartGate(state: GenieState, isGroupCart: boolean, saysYes: boolean): GateResult {
  if (!isGroupCart || (saysYes && state.clearAskedTurn === state.turn - 1)) return { allow: true, confirmHighValue: false };
  return {
    allow: false,
    code: "USER_CONFIRMATION_REQUIRED",
    message: "This is a group order. Clearing the cart removes everyone's dishes, friends' too, and closes the link they have. Nothing was cleared. Tell the user that and ask if they really want to end the group order, then wait for their reply.",
  };
}

const DROP_WORDS = /\b(remove|delete|clear|empty|drop|cancel|forget|discard|replace|swap|switch|change|instead|hata\w*|nikal\w*|badal\w*|ki jagah|chhod\w*|chod\w*)\b/;

/** "don't change my cart" asks for the opposite */
const KEEP_WORDS = /\b(?:don't|dont|do not|never|without|nothing to)\s+(?:\w+\s+)?(?:remov|delet|clear|empty|drop|cancel|forget|discard|replac|swap|switch|chang)\w*|\b(?:hata\w*|badal\w*)\s+(?:mat|nahi|nahin)\b|\b(?:mat|nahi|nahin)\s+(?:hata\w*|badal\w*)|\bnever mind the change\b/g;

/** Food the user chose is dropped only when their own words ask for it, or after they were asked in an earlier turn. */
export function mayDropCart(state: GenieState, userText: string, lastText = ""): boolean {
  // Genie's last message asked it: "Shall I clear your cart and add the dosa?"
  const asked = /\b(replace|clear|drop|remove|switch)\b[^?]{0,250}\?/i.test(lastText);
  return asked || DROP_WORDS.test(plainText(userText).toLowerCase().replace(/[’]/g, "'").replace(KEEP_WORDS, " ")) || (state.replaceAskedTurn != null && state.replaceAskedTurn === state.turn - 1);
}

const MORE_WORDS = /\d|\b(add|more|another|again|extra|also|double|twice|same|repeat|one|two|three|four|five|six|aur|ek|do|teen|char|chaar|paanch|phir|dobara)\b/;

/** "Go ahead with that" is no reason to add a dish that is already in the cart: the model did, and ordered two. */
export function asksForMore(userText: string, dishName: string): boolean {
  const t = plainText(userText).toLowerCase();
  return MORE_WORDS.test(t) || dishName.toLowerCase().split(/[^a-z]+/).some((w) => w.length > 2 && new RegExp(`\\b${w}`).test(t));
}

export function placeOrderGate(state: GenieState, confirmationId: string | undefined, latestReply: Reply): GateResult {
  const pv = state.lastPreview;
  const deny = (message: string, recordReconfirm = false): GateResult => ({ allow: false, code: "USER_CONFIRMATION_REQUIRED", message, recordReconfirm });

  if (!pv) return deny("No order preview has been shown. Call preview_order, show the summary to the user and wait for their yes.");
  if (pv.turn >= state.turn) {
    return deny("The user has not seen this preview yet. Show them the summary (items, total, ETA, address), ask for confirmation, and wait for their reply.");
  }
  if (confirmationId !== pv.id) {
    return deny("Use the confirmation_id of the latest preview the user saw. If the cart changed, call preview_order again and re-confirm.");
  }
  const limit = state.constraints.maxTotal;
  if (limit != null && pv.total > limit) return deny(`The bill of ₹${pv.total} is above the user's limit of ₹${limit}. Change the cart, or ask whether they want to raise the limit.`);
  if (latestReply !== "affirmative") {
    return deny("The user's latest message does not clearly agree to the preview. If they asked for a change or a question, handle that. Otherwise ask, in their language and in fresh words, whether to place the order. Never demand a particular word such as \"yes\".");
  }
  if (pv.highValue || pv.overBudget) {
    const confirmedAgain = state.reconfirmForPreview === pv.id && state.reconfirmAskedTurn != null && state.reconfirmAskedTurn < state.turn;
    if (!confirmedAgain) {
      const why = pv.highValue ? `above ₹${HIGH_VALUE_THRESHOLD}` : "above the user's usual budget";
      return deny(
        `The total ₹${pv.total} is ${why}. Twiggy requires a second confirmation: ask the user to confirm the exact amount ₹${pv.total} once more, then wait for their reply.`,
        true,
      );
    }
  }
  return { allow: true, confirmHighValue: pv.highValue };
}
