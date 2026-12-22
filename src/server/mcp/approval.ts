/**
 * Asks the person, not the AI, before an order placed from an outside app (MCP elicitation).
 *
 * The confirmation id proves that a bill was made, not that anyone agreed to it. When the calling
 * app says it can show a form, place_order asks through that form and orders only on "place".
 * The model cannot answer: the reply travels outside the tool arguments.
 *
 * No form is sent when the app does not offer one, or when the token came from POST /api/eval/token
 * (automated tests, where nobody is there to click). Every other rule still applies to both.
 */
import { CLIENT_CAPABILITIES_META_KEY, inputRequired, inputResponse, type ClientCapabilities, type ServerContext } from "@modelcontextprotocol/server";
import { TwiggyError } from "../domain/errors";
import type { OrderBill } from "../domain/orders";

const KEY = "order_approval";

/** Read on every call: an app can offer forms on one call and not on the next. */
export function canAskPerson(ctx: ServerContext): boolean {
  if (ctx.http?.authInfo?.extra?.tokenKind === "eval") return false;
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
  const elicitation = (envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined)?.elicitation;
  // An empty object means forms; { url: {} } alone means links only.
  return !!elicitation && (!!elicitation.form || !elicitation.url);
}

/** True once the person approved, false if they have not been asked yet. Any other answer throws. */
export function personApproved(ctx: ServerContext): boolean {
  const answer = inputResponse(ctx.mcpReq.inputResponses, KEY);
  if (answer.kind === "missing") return false;
  if (answer.kind === "elicit" && answer.action === "accept" && answer.content?.decision === "place") return true;
  const unanswered = answer.kind === "elicit" && answer.action === "cancel";
  throw new TwiggyError(
    "USER_CONFIRMATION_REQUIRED",
    unanswered ? "The approval form was not answered, so nothing was ordered." : "The user did not approve this order, so nothing was ordered.",
    { suggestions: [unanswered ? "Tell the user the form was not answered. Try again only if they ask." : "Ask the user what they would like to change. Do not call place_order again unless they ask."] },
  );
}

export function askPerson(bill: OrderBill) {
  const items = bill.items.map((i) => `${i.quantity}× ${i.name}`).join(", ");
  return inputRequired({
    inputRequests: {
      [KEY]: inputRequired.elicit({
        message: `Place this Twiggy order for ₹${bill.total}? ${items} from ${bill.restaurant}, delivered to ${bill.deliver_to}.`,
        requestedSchema: {
          type: "object",
          properties: {
            decision: {
              type: "string",
              title: "Your decision",
              oneOf: [
                { const: "place", title: `Yes, place the order for ₹${bill.total}` },
                { const: "cancel", title: "No, don't order" },
              ],
            },
          },
          required: ["decision"],
        },
      }),
    },
  });
}
