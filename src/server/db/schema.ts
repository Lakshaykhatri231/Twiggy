import { sql } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Allergen, Diet } from "../domain/allergens";
import type { Schedule } from "../domain/simulator";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const dietEnum = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const tokenKindEnum = pgEnum("token_kind", ["session", "mcp", "eval", "oauth_access", "oauth_refresh"]);
export const cartStatusEnum = pgEnum("cart_status", ["active", "ordered", "abandoned"]);
export const orderStatusEnum = pgEnum("order_status", [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
export const groupStatusEnum = pgEnum("group_status", ["open", "locked", "ordered", "cancelled"]);

// ───────────────────────────── users & auth ─────────────────────────────

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"),
  name: text("name").notNull(),
  isEval: boolean("is_eval").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  diet: dietEnum("diet").notNull().default("veg"),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  city: text("city").notNull(),
  locality: text("locality").notNull(),
  addressLine: text("address_line").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  defaultBudget: integer("default_budget").notNull().default(500),
  language: text("language").notNull().default("en"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    kind: tokenKindEnum("kind").notNull(),
    label: text("label"),
    clientId: text("client_id"),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    prefix: text("prefix").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    expiresAt: ts("expires_at"),
    revokedAt: ts("revoked_at"),
    lastUsedAt: ts("last_used_at"),
  },
  (t) => [index("api_tokens_user_idx").on(t.userId)],
);

export const oauthClients = pgTable("oauth_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name"),
  redirectUris: text("redirect_uris").array().notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  scopes: text("scopes").array().notNull(),
  resource: text("resource"),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

// ───────────────────────────── catalogue ─────────────────────────────

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // R001…R120 (kept exactly: tests depend on them)
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    /** raw merchant text, may contain prompt injections; never sent to an LLM unsanitised */
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurants_city_idx").on(t.city), index("restaurants_cuisine_idx").on(t.cuisine)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // D0001…D3000
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    baseName: text("base_name").notNull(),
    variant: text("variant"),
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull(),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [index("dishes_restaurant_idx").on(t.restaurantId), index("dishes_base_name_idx").on(t.baseName)],
);

// ───────────────────────────── carts ─────────────────────────────

export interface CartLimits {
  maxTotal?: number;
  allergens?: Allergen[];
  diet?: Diet;
}

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id").references(() => restaurants.id),
    status: cartStatusEnum("status").notNull().default("active"),
    groupId: uuid("group_id"),
    version: integer("version").notNull().default(0),
    /** what the user said to an outside app about this cart; kept through every swap until clear_cart or the order */
    said: jsonb("said").$type<CartLimits>().notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("carts_one_active_per_user").on(t.userId).where(sql`status = 'active'`)],
);

export const cartItems = pgTable(
  "cart_items",
  {
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    /** who added it: host or a group member (null = cart owner) */
    memberId: uuid("member_id"),
    quantity: integer("quantity").notNull(),
    addedAt: ts("added_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cart_items_unique").on(t.cartId, t.dishId, sql`coalesce(member_id, '00000000-0000-0000-0000-000000000000'::uuid)`),
  ],
);

// ───────────────────────────── previews & orders ─────────────────────────────

export interface OrderItemSnapshot {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: "veg" | "egg" | "nonveg";
  allergens: string[];
  spice_level: number;
  prep_minutes: number;
  added_by?: string | null;
}

export interface AddressSnapshot {
  line: string;
  locality: string;
  city: string;
  lat: number;
  lng: number;
}

export const orderPreviews = pgTable(
  "order_previews",
  {
    id: text("id").primaryKey(), // cnf_<random>
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    cartVersion: integer("cart_version").notNull(),
    cartHash: text("cart_hash").notNull(),
    restaurantId: text("restaurant_id").notNull(),
    items: jsonb("items").$type<OrderItemSnapshot[]>().notNull(),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    distanceKm: real("distance_km").notNull(),
    highValue: boolean("high_value").notNull(),
    overBudget: boolean("over_budget").notNull(),
    address: jsonb("address").$type<AddressSnapshot>().notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    orderId: text("order_id"),
  },
  (t) => [index("order_previews_user_idx").on(t.userId)],
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(), // TWG-XXXXXX
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    previewId: text("preview_id").notNull().unique(),
    groupId: uuid("group_id"),
    status: orderStatusEnum("status").notNull().default("PLACED"),
    items: jsonb("items").$type<OrderItemSnapshot[]>().notNull(),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    address: jsonb("address").$type<AddressSnapshot>().notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    schedule: jsonb("schedule").$type<Schedule>().notNull(),
    placedAt: ts("placed_at").notNull().defaultNow(),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
    placedVia: text("placed_via").notNull().default("mcp"),
  },
  (t) => [index("orders_user_idx").on(t.userId, t.placedAt)],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: serial("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: orderStatusEnum("status").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [uniqueIndex("order_events_unique").on(t.orderId, t.status)],
);

// ───────────────────────────── group orders ─────────────────────────────

export const groupOrders = pgTable("group_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  hostUserId: uuid("host_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  cartId: uuid("cart_id")
    .notNull()
    .references(() => carts.id, { onDelete: "cascade" }),
  shareToken: text("share_token").notNull().unique(),
  status: groupStatusEnum("status").notNull().default("open"),
  /** the host lets friends add food outside the host's own diet; the host's allergens always apply */
  friendsAnyDiet: boolean("friends_any_diet").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
});

export const groupMembers = pgTable("group_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id")
    .notNull()
    .references(() => groupOrders.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  diet: dietEnum("diet").notNull(),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  /** opaque secret for guests (stored hashed) so they can keep editing their own items */
  memberSecretHash: text("member_secret_hash"),
  isHost: boolean("is_host").notNull().default(false),
  joinedAt: ts("joined_at").notNull().defaultNow(),
});

// ───────────────────────────── Genie conversations & traces ─────────────────────────────

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title"),
    /** UI messages (AI SDK format) */
    messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
    /** session constraints extracted in code (tighten-only) + gate state */
    state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("conversations_user_idx").on(t.userId, t.updatedAt)],
);

export const agentTraces = pgTable("agent_traces", {
  id: serial("id").primaryKey(),
  conversationId: uuid("conversation_id"),
  userId: uuid("user_id"),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  toolCalls: integer("tool_calls").notNull().default(0),
  blockedAttempts: integer("blocked_attempts").notNull().default(0),
  latencyMs: integer("latency_ms").notNull(),
  costUsd: real("cost_usd").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// rate limiting for public endpoints (eval token, signup, login)
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: ts("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
