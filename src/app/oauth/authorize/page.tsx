import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Logo } from "@/components/logo";
import { OAuthError, validateAuthorize, type AuthorizeParams } from "@/server/auth/oauth";
import { currentSession } from "@/server/auth/session";
import { getProfile } from "@/server/domain/profile";

export const metadata: Metadata = { title: "Connect an app" };

const KEYS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

export default async function AuthorizePage({ searchParams }: PageProps<"/oauth/authorize">) {
  const sp = await searchParams;
  const p: AuthorizeParams = {};
  for (const k of KEYS) if (typeof sp[k] === "string") p[k] = (sp[k] as string).slice(0, 600);

  let v: Awaited<ReturnType<typeof validateAuthorize>>;
  try {
    v = await validateAuthorize(p);
  } catch (e) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-16">
        <h1 className="text-2xl font-extrabold tracking-tight">This connection request can’t be used</h1>
        <p className="mt-3 text-ink-soft">{e instanceof OAuthError ? e.description : "The request is invalid."} Start the connection again from your app.</p>
      </main>
    );
  }
  const s = await currentSession();
  if (!s) {
    const here = `/oauth/authorize?${new URLSearchParams(Object.entries(p) as [string, string][]).toString()}`;
    redirect(`/login?next=${encodeURIComponent(here)}`);
  }
  // Only for someone signed in: apps register freely, and this must not become a link that sends anyone anywhere
  if (v.redirectError) redirect(v.redirectError);
  const profile = await getProfile(s.userId);
  const host = (() => {
    try {
      const u = new URL(v.redirectUri);
      // "evilapp://claude.ai/cb" opens an app called evilapp, not claude.ai
      return /^https?:$/.test(u.protocol) ? u.host : `the app that opens ${u.protocol}// links`;
    } catch {
      return v.redirectUri;
    }
  })();

  return (
    <main className="mx-auto w-full max-w-md px-4 py-14">
      <Logo size={36} />
      <h1 className="mt-4 text-2xl font-extrabold tracking-tight">
        Let {v.client.clientName ?? "this app"} order food from your Twiggy account?
      </h1>
      <p className="mt-2 text-sm text-ink-soft">
        Signed in as {profile.name} ({profile.email}). After you allow it, you’ll return to <span className="font-medium text-ink">{host}</span>.
      </p>
      <ul className="mt-6 space-y-2 text-[15px]">
        <li>It can search restaurants, build your cart, and track or cancel orders.</li>
        <li>It can place an order only after showing you the bill; orders above ₹2,000 need a second confirmation.</li>
        <li>Your diet and allergies still apply. It can’t change them or your delivery address.</li>
      </ul>
      <form method="post" action="/api/oauth/consent" className="mt-8 flex gap-3">
        {KEYS.map((k) => (p[k] ? <input key={k} type="hidden" name={k} value={p[k]} /> : null))}
        <input type="hidden" name="redirect_uri_resolved" value={v.redirectUri} />
        <button name="decision" value="allow" className="flex-1 rounded-full bg-haldi py-2.5 font-semibold text-[#1b1b17] hover:bg-haldi-deep">
          Allow
        </button>
        <button name="decision" value="deny" className="rounded-full border border-leaf-200 px-6 py-2.5 hover:bg-leaf-100">
          Deny
        </button>
      </form>
      <p className="mt-4 text-xs text-ink-soft">You can disconnect it any time in Settings.</p>
    </main>
  );
}
