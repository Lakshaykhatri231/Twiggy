export type ErrorCode =
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "RATE_LIMITED"
  | "RESTAURANT_CLOSED"
  | "OUT_OF_DELIVERY_AREA"
  | "DIET_CONFLICT"
  | "ALLERGEN_CONFLICT"
  | "CART_RESTAURANT_CONFLICT"
  | "QUANTITY_LIMIT"
  | "BUDGET_EXCEEDED"
  | "EMPTY_CART"
  | "INVALID_CONFIRMATION"
  | "CONFIRMATION_EXPIRED"
  | "CART_CHANGED_REPREVIEW"
  | "ADDRESS_CHANGED_REPREVIEW"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "USER_CONFIRMATION_REQUIRED"
  | "CANCEL_NOT_ALLOWED"
  | "ALREADY_CANCELLED"
  | "GROUP_LOCKED"
  | "CONFLICT";

const STATUS: Partial<Record<ErrorCode, number>> = {
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  RATE_LIMITED: 429,
};

/** Domain error with a stable machine-readable code + human message + next-step suggestions. */
export class TwiggyError extends Error {
  readonly code: ErrorCode;
  readonly suggestions: string[];
  readonly details?: Record<string, unknown>;
  readonly status: number;

  constructor(code: ErrorCode, message: string, opts: { suggestions?: string[]; details?: Record<string, unknown> } = {}) {
    super(message);
    this.name = "TwiggyError";
    this.code = code;
    this.suggestions = opts.suggestions ?? [];
    this.details = opts.details;
    this.status = STATUS[code] ?? 422;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        suggestions: this.suggestions,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

/** Postgres refuses text with a null character, and an id that isn't one. That is bad input, not our failure. */
export function badText(e: unknown): TwiggyError | null {
  const code = (e as { cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code;
  if (code === "22P02") return new TwiggyError("NOT_FOUND", "There is nothing with that id.");
  return code === "22021" || code === "22P05" ? new TwiggyError("VALIDATION_ERROR", "The text contains characters that are not allowed.") : null;
}

export function isTwiggyError(e: unknown): e is TwiggyError {
  return e instanceof TwiggyError;
}
