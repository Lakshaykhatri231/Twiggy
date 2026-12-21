import { createUIMessageStream, createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { z } from "zod";
import { rateLimit } from "@/server/auth/rate-limit";
import { requireSession } from "@/server/auth/session";
import { loadConversation, runGenieTurn } from "@/server/agent/genie";
import { isTwiggyError, TwiggyError } from "@/server/domain/errors";
import { assertSameOrigin } from "@/server/http/route";
import { appUrl, errorResponse, readJson } from "@/server/http/respond";

export const maxDuration = 60;

const Body = z.object({
  id: z.string().max(64).optional(),
  message: z.object({ id: z.string().max(100), role: z.literal("user"), parts: z.array(z.any()).max(10) }).passthrough(),
});

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const { userId, token } = await requireSession();
    await rateLimit(`chat:${userId}`, 30, 60);
    const parsed = Body.safeParse(await readJson(req));
    if (!parsed.success) throw new TwiggyError("VALIDATION_ERROR", "Invalid chat message.");
    const message = parsed.data.message as unknown as UIMessage;
    const baseUrl = process.env.MCP_SELF_URL?.replace(/\/$/, "") ?? appUrl(req);

    // Load first so the UI stream knows the history: then the saved assistant message
    // contains every part (text, tool calls, cart/preview/order cards), not just text.
    const convo = await loadConversation(userId, parsed.data.id);
    const original = [...((convo.messages as UIMessage[]) ?? []), message].slice(-40);
    let finalize: ((m: UIMessage[]) => Promise<unknown>) | undefined;

    const stream = createUIMessageStream({
      originalMessages: original,
      execute: async ({ writer }) => {
        writer.write({ type: "start" });
        const turn = await runGenieTurn({ userId, token, baseUrl, convo, message, emit: (part) => writer.write(part as never) });
        finalize = turn.finalize;
        writer.merge(toUIMessageStream({ stream: turn.result.stream, sendStart: false }));
      },
      onError: (e) => {
        console.error("[chat]", e);
        if (isTwiggyError(e)) return e.message;
        return "Genie couldn’t reach the model. Send your message again.";
      },
      onEnd: async ({ messages }) => {
        await finalize?.(messages);
      },
    });
    return createUIMessageStreamResponse({ stream });
  } catch (e) {
    return errorResponse(e);
  }
}
