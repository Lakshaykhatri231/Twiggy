import { desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { conversations } from "@/server/db/schema";
import { withUser } from "@/server/http/route";

export const GET = withUser(async ({ userId }) => {
  const rows = await db
    .select({ id: conversations.id, title: conversations.title, updatedAt: conversations.updatedAt })
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt))
    .limit(20);
  return { conversations: rows };
});
