import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { exchangeCode, issueCode, OAuthError, refreshTokens, registerClient, validRedirectUri, validateAuthorize } from "@/server/auth/oauth";
import { listTokens, revokeToken, verifyToken } from "@/server/auth/tokens";
import { createUser, parseProfileInput } from "@/server/auth/users";
import { makeUser } from "../helpers";

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

async function oauthError(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof OAuthError) return e.error;
    throw e;
  }
  throw new Error("expected OAuthError");
}

describe("OAuth 2.1 (DCR + PKCE)", () => {
  it("validates redirect URIs", () => {
    expect(validRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(validRedirectUri("http://localhost:6274/oauth/callback")).toBe(true);
    expect(validRedirectUri("cursor://anysphere.cursor-retrieval/oauth/callback")).toBe(true);
    expect(validRedirectUri("http://evil.example/cb")).toBe(false);
    expect(validRedirectUri("javascript:alert(1)")).toBe(false);
    expect(validRedirectUri("https://x.example/cb#frag")).toBe(false);
  });

  it("full flow: register → authorize → token → MCP-usable access token → refresh rotation", async () => {
    const { userId } = await makeUser({ diet: "veg", allergens: [], city: "Pune" });
    const client = await registerClient({ client_name: "Test <b>App</b>", redirect_uris: ["https://app.example/cb"] });
    expect(client.client_name).toBe("Test bApp/b");
    const { verifier, challenge } = pkce();
    const params = { response_type: "code", client_id: client.client_id, redirect_uri: "https://app.example/cb", code_challenge: challenge, code_challenge_method: "S256", state: "xyz" };
    const v = await validateAuthorize(params);
    expect(v.redirectError).toBeNull();
    const redirect = new URL(await issueCode(userId, params, v.redirectUri));
    expect(redirect.searchParams.get("state")).toBe("xyz");
    const code = redirect.searchParams.get("code")!;

    // wrong verifier fails AND burns the code
    const bad = new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: pkce().verifier, client_id: client.client_id });
    expect(await oauthError(exchangeCode(bad))).toBe("invalid_grant");
    const good = new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: client.client_id });
    expect(await oauthError(exchangeCode(good))).toBe("invalid_grant");

    // fresh code, correct verifier
    const p2 = pkce();
    const code2 = new URL(await issueCode(userId, { ...params, code_challenge: p2.challenge }, v.redirectUri)).searchParams.get("code")!;
    const tok = await exchangeCode(new URLSearchParams({ code: code2, code_verifier: p2.verifier, client_id: client.client_id, redirect_uri: "https://app.example/cb" }));
    expect(tok.token_type).toBe("Bearer");
    const access = await verifyToken(tok.access_token, ["mcp", "eval", "oauth_access", "session"]);
    expect(access?.userId).toBe(userId);
    // replaying the code fails
    expect(await oauthError(exchangeCode(new URLSearchParams({ code: code2, code_verifier: p2.verifier, client_id: client.client_id })))).toBe("invalid_grant");

    // refresh rotates; old refresh token is dead
    const next = await refreshTokens(new URLSearchParams({ refresh_token: tok.refresh_token, client_id: client.client_id }));
    expect(next.access_token).not.toBe(tok.access_token);
    expect(await oauthError(refreshTokens(new URLSearchParams({ refresh_token: tok.refresh_token })))).toBe("invalid_grant");
    // a refresh token is not an access token
    expect(await verifyToken(next.refresh_token, ["mcp", "eval", "oauth_access", "session"])).toBeNull();

    // Settings shows the app once, for as long as it can come back, not only for the hour its access token lasts
    const shown = (await listTokens(userId)).filter((t) => !t.revokedAt);
    expect(shown).toHaveLength(1);
    expect(shown[0].expiresAt!.getTime() - Date.now()).toBeGreaterThan(24 * 3600_000);

    // disconnecting the app from Settings kills its refresh token too
    const live = await verifyToken(next.access_token, ["oauth_access"]);
    expect(await revokeToken(userId, live!.tokenId)).toBe(true);
    expect(await oauthError(refreshTokens(new URLSearchParams({ refresh_token: next.refresh_token })))).toBe("invalid_grant");
  });

  it("rejects unknown clients, mismatched redirects, and missing PKCE", async () => {
    expect(await oauthError(validateAuthorize({ client_id: "twc_nope", response_type: "code" }))).toBe("invalid_client");
    const c = await registerClient({ redirect_uris: ["https://a.example/cb"] });
    expect(await oauthError(validateAuthorize({ client_id: c.client_id, redirect_uri: "https://evil.example/cb", response_type: "code" }))).toBe("invalid_request");
    const v = await validateAuthorize({ client_id: c.client_id, response_type: "code", redirect_uri: "https://a.example/cb" });
    expect(v.redirectError).toContain("error=invalid_request");
    const plain = await validateAuthorize({ client_id: c.client_id, response_type: "code", code_challenge: "x".repeat(43), code_challenge_method: "plain" });
    expect(plain.redirectError).toContain("PKCE");
  });

  it("a code issued to one client can't be redeemed by another", async () => {
    const { userId } = await makeUser({ diet: "veg", allergens: [], city: "Pune" });
    const a = await registerClient({ redirect_uris: ["https://a.example/cb"] });
    const b = await registerClient({ redirect_uris: ["https://b.example/cb"] });
    const { verifier, challenge } = pkce();
    const code = new URL(await issueCode(userId, { client_id: a.client_id, code_challenge: challenge }, "https://a.example/cb")).searchParams.get("code")!;
    expect(await oauthError(exchangeCode(new URLSearchParams({ code, code_verifier: verifier, client_id: b.client_id })))).toBe("invalid_grant");
  });
});

it("two sign-ups with one email at the same moment: one account, and a clear answer for the other", async () => {
  const profile = parseProfileInput({ diet: "veg", allergens: [], city: "Pune" });
  const email = `twice-${randomBytes(6).toString("hex")}@example.com`;
  const r = await Promise.allSettled(Array.from({ length: 6 }, () => createUser({ email, name: "Twice", profile })));
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  for (const x of r) if (x.status === "rejected") expect(x.reason.code).toBe("CONFLICT");
});
