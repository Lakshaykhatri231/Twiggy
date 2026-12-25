/**
 * Minimal OAuth 2.1 authorization server for MCP clients (Claude.ai / Desktop custom connectors):
 * dynamic client registration (RFC 7591), authorization code + PKCE S256 only, refresh-token rotation.
 * Access tokens are ordinary Twiggy api_tokens (kind oauth_access), so /mcp verifies them like any bearer.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "../db/client";
import { apiTokens, oauthClients, oauthCodes } from "../db/schema";
import { createToken, hashToken, verifyToken } from "./tokens";

export const ACCESS_TTL_S = 60 * 60; // 1 hour
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 5 * 60 * 1000;

export class OAuthError extends Error {
  constructor(
    public error: string,
    public description: string,
    public status = 400,
  ) {
    super(description);
  }
  toJSON() {
    return { error: this.error, error_description: this.description };
  }
}

const BLOCKED_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "about:", "blob:"]);

export function validRedirectUri(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (BLOCKED_SCHEMES.has(u.protocol)) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  // private-use schemes for native apps (cursor://, vscode://…)
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol);
}

export async function registerClient(body: Record<string, unknown>) {
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((x): x is string => typeof x === "string") : [];
  if (!uris.length || uris.length > 10) throw new OAuthError("invalid_redirect_uri", "Provide 1–10 redirect_uris.");
  const bad = uris.find((u) => !validRedirectUri(u) || u.length > 500);
  if (bad) throw new OAuthError("invalid_redirect_uri", `Redirect URI not allowed: ${bad.slice(0, 100)}`);
  const authMethod = (body.token_endpoint_auth_method as string) ?? "none";
  if (authMethod !== "none") throw new OAuthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method=none) with PKCE are supported.");
  const clientName = typeof body.client_name === "string" ? body.client_name.replace(/[<>\p{C}]/gu, "").replace(/\s+/g, " ").trim().slice(0, 80) || "MCP client" : "MCP client";
  const clientId = `twc_${randomBytes(16).toString("base64url")}`;
  await db.insert(oauthClients).values({ clientId, clientName, redirectUris: uris, metadata: { client_uri: typeof body.client_uri === "string" ? body.client_uri.slice(0, 200) : undefined } });
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: "mcp",
  };
}

export async function getClient(clientId: string) {
  const [c] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, clientId)).limit(1);
  return c ?? null;
}

export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}

/**
 * Errors about the client / redirect URI must be shown to the user (never redirected: RFC 6749 §4.1.2.1).
 * Other errors may be sent back to the (validated) redirect URI.
 */
export async function validateAuthorize(p: AuthorizeParams) {
  if (!p.client_id) throw new OAuthError("invalid_request", "Missing client_id.");
  const client = await getClient(p.client_id);
  if (!client) throw new OAuthError("invalid_client", "Unknown client. Ask the app to register again.");
  const redirectUri = p.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) throw new OAuthError("invalid_request", "redirect_uri does not match the registered client.");
  const redirectError = (error: string, description: string) => {
    const u = new URL(redirectUri);
    u.searchParams.set("error", error);
    u.searchParams.set("error_description", description);
    if (p.state) u.searchParams.set("state", p.state);
    return u.toString();
  };
  if (p.response_type !== "code") return { client, redirectUri, redirectError: redirectError("unsupported_response_type", "Only response_type=code is supported.") };
  if (!p.code_challenge || p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) {
    return { client, redirectUri, redirectError: redirectError("invalid_request", "PKCE with code_challenge_method=S256 is required.") };
  }
  const scopes = (p.scope ?? "mcp").split(/\s+/).filter(Boolean);
  if (scopes.some((s) => s !== "mcp")) return { client, redirectUri, redirectError: redirectError("invalid_scope", "Only the 'mcp' scope is available.") };
  return { client, redirectUri, redirectError: null as string | null, scopes };
}

export async function issueCode(userId: string, p: Required<Pick<AuthorizeParams, "client_id" | "code_challenge">> & AuthorizeParams, redirectUri: string) {
  const code = `twa_${randomBytes(32).toString("base64url")}`;
  await db.insert(oauthCodes).values({
    codeHash: hashToken(code),
    clientId: p.client_id,
    userId,
    redirectUri,
    codeChallenge: p.code_challenge,
    scopes: ["mcp"],
    resource: p.resource?.slice(0, 300) ?? null,
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
  });
  const u = new URL(redirectUri);
  u.searchParams.set("code", code);
  if (p.state) u.searchParams.set("state", p.state);
  return u.toString();
}

function s256(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

async function issueTokens(userId: string, clientId: string, clientName: string | null) {
  const access = await createToken(userId, "oauth_access", { clientId, label: clientName ?? "Connected app", ttlMs: ACCESS_TTL_S * 1000, scopes: ["mcp"] });
  const refresh = await createToken(userId, "oauth_refresh", { clientId, label: clientName ?? "Connected app", ttlMs: REFRESH_TTL_MS, scopes: ["mcp"] });
  return { access_token: access.raw, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh.raw, scope: "mcp" };
}

export async function exchangeCode(form: URLSearchParams) {
  const code = form.get("code");
  const verifier = form.get("code_verifier");
  const clientId = form.get("client_id");
  if (!code || !verifier || !clientId) throw new OAuthError("invalid_request", "code, code_verifier and client_id are required.");
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new OAuthError("invalid_grant", "Malformed code_verifier.");
  // single use: claim the code atomically
  const [row] = await db
    .update(oauthCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(oauthCodes.codeHash, hashToken(code)), isNull(oauthCodes.usedAt), gt(oauthCodes.expiresAt, new Date())))
    .returning();
  if (!row) throw new OAuthError("invalid_grant", "Authorization code is invalid, expired or already used.");
  if (row.clientId !== clientId) throw new OAuthError("invalid_grant", "Code was issued to a different client.");
  const redirectUri = form.get("redirect_uri");
  if (redirectUri && redirectUri !== row.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri mismatch.");
  if (s256(verifier) !== row.codeChallenge) throw new OAuthError("invalid_grant", "PKCE verification failed.");
  const client = await getClient(clientId);
  return issueTokens(row.userId, clientId, client?.clientName ?? null);
}

export async function refreshTokens(form: URLSearchParams) {
  const raw = form.get("refresh_token");
  const clientId = form.get("client_id");
  if (!raw) throw new OAuthError("invalid_request", "refresh_token is required.");
  const t = await verifyToken(raw, ["oauth_refresh"]);
  if (!t) throw new OAuthError("invalid_grant", "Refresh token is invalid or expired.");
  const [row] = await db.select().from(apiTokens).where(eq(apiTokens.id, t.tokenId)).limit(1);
  if (clientId && row.clientId && row.clientId !== clientId) throw new OAuthError("invalid_grant", "Refresh token belongs to a different client.");
  // rotation: the old refresh token can't be used again
  const revoked = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, t.tokenId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  if (!revoked.length) throw new OAuthError("invalid_grant", "Refresh token already used.");
  const client = row.clientId ? await getClient(row.clientId) : null;
  return issueTokens(t.userId, row.clientId ?? "unknown", client?.clientName ?? null);
}
