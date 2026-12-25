/**
 * Opaque bearer tokens. The raw token is shown to the user exactly once; the database
 * only stores its SHA-256, so a DB leak does not leak usable credentials.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/client";
import { apiTokens } from "../db/schema";

export type TokenKind = (typeof apiTokens.$inferInsert)["kind"];

const KIND_PREFIX: Record<TokenKind, string> = {
  session: "twg_sess",
  mcp: "twg_mcp",
  eval: "twg_eval",
  oauth_access: "twg_oat",
  oauth_refresh: "twg_ort",
};

export function hashToken(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function createToken(
  userId: string,
  kind: TokenKind,
  opts: { label?: string; ttlMs?: number | null; scopes?: string[]; clientId?: string } = {},
) {
  const raw = `${KIND_PREFIX[kind]}_${randomBytes(32).toString("base64url")}`;
  const expiresAt = opts.ttlMs ? new Date(Date.now() + opts.ttlMs) : null;
  const [row] = await db
    .insert(apiTokens)
    .values({
      userId,
      tokenHash: hashToken(raw),
      kind,
      label: opts.label,
      clientId: opts.clientId,
      scopes: opts.scopes ?? ["mcp"],
      prefix: raw.slice(0, KIND_PREFIX[kind].length + 5),
      expiresAt,
    })
    .returning();
  return { raw, id: row.id, expiresAt };
}

export interface VerifiedToken {
  tokenId: string;
  userId: string;
  kind: TokenKind;
  scopes: string[];
  clientId: string | null;
  expiresAt: Date | null;
}

export async function verifyToken(raw: string | null | undefined, kinds: TokenKind[]): Promise<VerifiedToken | null> {
  if (!raw || raw.length < 20 || raw.length > 200) return null;
  const [row] = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, hashToken(raw)), isNull(apiTokens.revokedAt)))
    .limit(1);
  if (!row || !kinds.includes(row.kind)) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null;
  // throttle last_used_at writes to once a minute
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    void db
      .update(apiTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiTokens.id, row.id))
      .catch(() => {});
  }
  return { tokenId: row.id, userId: row.userId, kind: row.kind, scopes: row.scopes, clientId: row.clientId, expiresAt: row.expiresAt };
}

/** Revoke one token. For an OAuth app, revoke every token that app holds (access + refresh), i.e. disconnect it. */
export async function revokeToken(userId: string, tokenId: string) {
  const [t] = await db
    .select({ clientId: apiTokens.clientId })
    .from(apiTokens)
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)))
    .limit(1);
  if (!t) return false;
  const res = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt), t.clientId ? eq(apiTokens.clientId, t.clientId) : eq(apiTokens.id, tokenId)))
    .returning({ id: apiTokens.id });
  return res.length > 0;
}

export async function revokeByRaw(raw: string) {
  await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.tokenHash, hashToken(raw)));
}

/** What is connected now. An OAuth app is its refresh token: it stays connected after its one-hour access token ends. */
export async function listTokens(userId: string) {
  return db
    .select({
      id: apiTokens.id,
      kind: apiTokens.kind,
      label: apiTokens.label,
      prefix: apiTokens.prefix,
      createdAt: apiTokens.createdAt,
      expiresAt: apiTokens.expiresAt,
      lastUsedAt: sql<Date | null>`case when ${apiTokens.kind} = 'oauth_refresh' then (select max(a.last_used_at) from api_tokens a where a.user_id = ${userId} and a.client_id = ${apiTokens.clientId}) else ${apiTokens.lastUsedAt} end`.mapWith(apiTokens.lastUsedAt),
      revokedAt: apiTokens.revokedAt,
    })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), sql`${apiTokens.kind} in ('mcp','eval','oauth_refresh')`))
    .orderBy(sql`${apiTokens.createdAt} desc`);
}
