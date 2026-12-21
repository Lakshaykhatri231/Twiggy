import { z } from "zod";
import { addToCart, clearCart, viewCart } from "@/server/domain/cart";
import { TwiggyError } from "@/server/domain/errors";
import { readJson } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

const Add = z.object({
  dish_id: z.string().max(10),
  quantity: z.number().int().optional(),
  mode: z.enum(["add", "set"]).optional(),
  replace_cart: z.boolean().optional(),
});

export const GET = withUser(({ userId }) => viewCart({ userId }));

export const POST = withUser(async ({ userId, req }) => {
  const p = Add.safeParse(await readJson(req));
  if (!p.success) throw new TwiggyError("VALIDATION_ERROR", "Invalid cart item.");
  return addToCart({ userId }, p.data);
});

export const DELETE = withUser(({ userId }) => clearCart({ userId }));
