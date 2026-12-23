export interface CartItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type?: string;
  spice_level?: number;
  added_by?: string;
}
export interface CartData {
  cart_id?: string | null;
  empty: boolean;
  restaurant: { id: string; name: string; accepting_orders?: boolean } | null;
  items: CartItem[];
  item_count: number;
  subtotal?: number;
  delivery_fee?: number;
  total: number;
  eta_minutes?: number | null;
  warnings?: string[];
  version?: number;
  is_group_cart?: boolean;
}
export interface PreviewData {
  confirmation_id: string;
  /** the cart this bill was made from; bills saved before this existed don't have it */
  cart_id?: string;
  cart_version?: number;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type?: string; added_by?: string | null }[];
  total: number;
  eta_minutes: number;
  deliver_to: string;
  requires_high_value_confirmation: boolean;
  over_budget: boolean;
  default_budget?: number;
  warnings?: string[];
  expires_at: string;
}
export interface OrderData {
  order_id: string;
  status: string;
  total: number;
  eta_minutes: number;
  deliver_to: string;
  restaurant?: { id: string; name: string };
}
export interface ConstraintsData {
  allergens: string[];
  profileAllergens: string[];
  diet?: string;
  maxTotal?: number;
  maxEtaMinutes?: number;
  minSpice?: number;
  maxSpice?: number;
  partySize?: number;
}
