import { isLanguage } from "@/lib/language";
import { refreshBill } from "@/server/agent/live-bill";
import { TwiggyError } from "@/server/domain/errors";
import { readJson } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

/** The cart changed after the bill in this chat was shown: add the new bill to the chat. */
export const POST = withUser<{ id: string }>(async ({ userId, params, req }) => {
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw new TwiggyError("NOT_FOUND", "Conversation not found.");
  const { language } = (await readJson(req)) as { language?: unknown };
  return { messages: await refreshBill(userId, params.id, isLanguage(language) ? language : "en") };
});
