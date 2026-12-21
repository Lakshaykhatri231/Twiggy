import { and, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { conversations } from "@/server/db/schema";
import { TwiggyError } from "@/server/domain/errors";
import { withUser } from "@/server/http/route";

export const GET = withUser<{ id: string }>(async ({ userId, params }) => {
  const [c] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, params.id), eq(conversations.userId, userId)))
    .limit(1);
  if (!c) throw new TwiggyError("NOT_FOUND", "Conversation not found.");
  return { id: c.id, title: c.title, messages: c.messages, state: c.state };
});
