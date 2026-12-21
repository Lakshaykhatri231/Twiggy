import type { Metadata } from "next";
import Link from "next/link";
import { ProfileForm } from "@/components/settings/profile-form";
import { Tokens } from "@/components/settings/tokens";
import { listTokens } from "@/server/auth/tokens";
import type { City } from "@/server/domain/cities";
import { getProfile } from "@/server/domain/profile";
import { baseUrlFromHeaders, requirePageSession } from "@/server/http/page";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const s = await requirePageSession("/settings");
  const [p, tokens, base] = await Promise.all([getProfile(s.userId), listTokens(s.userId), baseUrlFromHeaders()]);
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <h1 className="text-3xl font-extrabold tracking-tight">Settings</h1>

      <section className="mt-8" aria-labelledby="profile-h">
        <h2 id="profile-h" className="text-xl font-bold">
          Profile
        </h2>
        <p className="mt-1 text-sm text-ink-soft">Your diet and allergies apply to every order, in Genie and in any connected assistant.</p>
        <div className="mt-5">
          <ProfileForm
            initial={{
              city: p.city as City,
              locality: p.locality,
              address_line: p.addressLine,
              diet: p.diet,
              allergens: p.allergens,
              budget: p.defaultBudget,
            }}
          />
        </div>
      </section>

      <section className="mt-14" aria-labelledby="assist-h">
        <h2 id="assist-h" className="text-xl font-bold">
          Use Twiggy from Claude, ChatGPT or Cursor
        </h2>
        <p className="mt-1 text-sm text-ink-soft">
          Assistants that support MCP connectors can sign in with OAuth using <code className="rounded bg-leaf-100 px-1">{base}/mcp</code>. For
          clients that need a token, create one here. <Link href="/connect" className="underline">Step-by-step setup</Link>
        </p>
        <div className="mt-5">
          <Tokens initial={tokens.map((t) => ({ ...t, createdAt: t.createdAt.toISOString(), expiresAt: t.expiresAt?.toISOString() ?? null, lastUsedAt: t.lastUsedAt?.toISOString() ?? null, revokedAt: t.revokedAt?.toISOString() ?? null }))} mcpUrl={`${base}/mcp`} />
        </div>
      </section>
    </main>
  );
}
