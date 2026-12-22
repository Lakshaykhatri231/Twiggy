import type { Metadata } from "next";
import { and, eq } from "drizzle-orm";
import type { UIMessage } from "ai";
import { redirect } from "next/navigation";
import { GenieSession } from "@/components/genie/genie-session";
import { currentSession } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { conversations } from "@/server/db/schema";
import { viewCart } from "@/server/domain/cart";
import { getProfile, presentProfile } from "@/server/domain/profile";

export const metadata: Metadata = { title: "Genie" };

export default async function GeniePage({ searchParams }: PageProps<"/genie">) {
  const s = await currentSession();
  if (!s) redirect("/login?next=/genie");
  const sp = await searchParams;
  const c = typeof sp.c === "string" && /^[0-9a-f-]{36}$/i.test(sp.c) ? sp.c : null;
  const [profile, cart, convo] = await Promise.all([
    getProfile(s.userId),
    viewCart({ userId: s.userId }),
    c
      ? db
          .select()
          .from(conversations)
          .where(and(eq(conversations.id, c), eq(conversations.userId, s.userId)))
          .limit(1)
          .then((r) => r[0])
      : undefined,
  ]);
  return (
    <GenieSession
      key={convo?.id ?? "new"}
      conversationId={convo?.id ?? null}
      initialMessages={(convo?.messages as UIMessage[]) ?? []}
      initialCart={cart}
      profile={presentProfile(profile)}
      firstName={profile.name?.split(" ")[0] ?? null}
    />
  );
}
