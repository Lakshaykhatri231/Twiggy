import { createUIMessageStream, createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { z } from "zod";
import { clientIp, rateLimit } from "@/server/auth/rate-limit";
import { requireSession } from "@/server/auth/session";
import { runGenieTurn } from "@/server/agent/genie";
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

    let finalize: ((m: UIMessage[]) => Promise<unknown>) | undefined;
    let original: UIMessage[] = [];
    const stream = createUIMessageStream({
      originalMessages: undefined,
      execute: async ({ writer }) => {
        writer.write({ type: "start" });
        const turn = await runGenieTurn({
          userId,
          token,
          baseUrl,
          conversationId: parsed.data.id,
          message,
          emit: (part) => writer.write(part as never),
        });
        finalize = turn.finalize;
        original = turn.messages;
        writer.write({ type: "data-conversation", id: "conversation", data: { id: turn.conversationId } } as never);
        writer.merge(
          toUIMessageStream({
            stream: turn.result.stream,
            sendStart: false,
            originalMessages: turn.messages,
            onEnd: async ({ messages }) => {
              await finalize?.(messages as UIMessage[]);
              finalize = undefined;
            },
          }),
        );
      },
      onError: (e) => {
        console.error("[chat]", e);
        if (isTwiggyError(e)) return e.message;
        return "Genie hit a snag talking to the model. Please try again.";
      },
      onEnd: async ({ messages }) => {
        if (finalize) await finalize(messages.length ? (messages as UIMessage[]) : original);
      },
    });
    return createUIMessageStreamResponse({ stream });
  } catch (e) {
    return errorResponse(e);
  }
}
