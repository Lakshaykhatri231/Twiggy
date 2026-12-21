/**
 * Pricing. Menu prices are tax-inclusive and delivery is free during launch, so
 * total === subtotal. "Under ₹300" therefore means the amount the user pays is ≤ 300,
 * with no hidden fees that could silently break a stated budget.
 */
export const DELIVERY_FEE = 0;

export function pricing(subtotal: number) {
  return { subtotal, deliveryFee: DELIVERY_FEE, total: subtotal + DELIVERY_FEE };
}
