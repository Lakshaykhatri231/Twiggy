import type { Metadata } from "next";
import {
  GroupClient,
  type GroupViewData,
} from "@/components/group/group-client";
import { isTwiggyError } from "@/server/domain/errors";
import { groupView, memberRules } from "@/server/domain/groups";
import { groupCaller } from "@/server/http/group";

export const metadata: Metadata = {
  title: "Group order",
  robots: { index: false },
};

export default async function GroupPage({ params }: PageProps<"/g/[token]">) {
  const { token } = await params;
  const loaded = await groupCaller(token)
    .then(async ({ g, me, session, here }) => ({
      view: await groupView(g, me),
      loggedIn: Boolean(session),
      guests: here.map((m) => ({ id: m.id, name: m.displayName, rules: memberRules(m) })),
    }))
    .catch((e) => {
      if (isTwiggyError(e) && e.code === "NOT_FOUND") return null;
      throw e;
    });
  if (loaded)
    return (
      <GroupClient
        token={token}
        initial={loaded.view as GroupViewData}
        loggedIn={loaded.loggedIn}
        guests={loaded.guests}
      />
    );
  return (
    <main className="mx-auto w-full max-w-md px-4 py-16">
      <h1 className="text-2xl font-extrabold tracking-tight">
        This group link doesn’t work
      </h1>
      <p className="mt-2 text-ink-soft">
        Ask the person who shared it to send a new link.
      </p>
    </main>
  );
}
