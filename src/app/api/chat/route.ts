import { and, eq, sql } from "drizzle-orm";
import { consumeStream, createUIMessageStream, createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { z } from "zod";
import { LANGUAGES } from "@/lib/language";
import { rateLimit } from "@/server/auth/rate-limit";
import { limitSpend } from "@/server/auth/spend";
import { requireSession } from "@/server/auth/session";
import { verifyToken } from "@/server/auth/tokens";
import { costUsd, loadConversation, modelId, rememberRules, runGenieTurn, textOf } from "@/server/agent/genie";
import { db } from "@/server/db/client";
import { conversations } from "@/server/db/schema";
import { isTwiggyError, TwiggyError } from "@/server/domain/errors";
import { assertSameOrigin } from "@/server/http/route";
import { appUrl, errorResponse, readJson } from "@/server/http/respond";

export const maxDuration = 120;

const Body = z.object({
  id: z.string().max(64).optional(),
  language: z.enum(LANGUAGES).optional(),
  bill: z.string().max(80).optional(),
  message: z.object({ id: z.string().max(100), role: z.literal("user"), parts: z.array(z.any()).max(10) }).passthrough(),
});

/** Longer than a turn may run, so one that died doesn't block the chat for good. */
const TURN_MS = 125_000;

/** Wait for the turn that is running in this chat, then mark ours, in one statement so that only one can. */
async function takeTurn(chatId: string) {
  for (let waited = 0; ; waited += 500) {
    const now = new Date();
    const since = sql`(${conversations.state}->>'pendingSince')`;
    const [mine] = await db
      .update(conversations)
      .set({ updatedAt: now, state: sql`${conversations.state} || jsonb_build_object('pendingSince', ${now.toISOString()}::text)` })
      .where(and(eq(conversations.id, chatId), sql`(${since} is null or ${since} < ${new Date(now.getTime() - TURN_MS).toISOString()})`))
      .returning({ id: conversations.id });
    if (mine) return;
    if (waited >= 45_000) throw new TwiggyError("CONFLICT", "Genie is still answering your last message in this chat. Try again in a moment.");
    await new Promise((r) => setTimeout(r, 500));
  }
}

function publicError(e: unknown) {
  console.error("[chat]", e);
  if (isTwiggyError(e)) return e.message;
  const msg = String((e as { message?: string })?.message ?? "");
  if (/api key|API_KEY|permission|unauthori[sz]ed/i.test(msg)) return "Genie’s language model isn’t configured on this server (missing or invalid API key).";
  if (/content.?(filter|management)|responsible.?ai|jailbreak/i.test(msg)) return "I can only help with ordering food. Tell me what you feel like eating.";
  if (/quota|rate.?limit|429|resource.?exhausted/i.test(msg)) return "Genie is busy right now (model rate limit). Wait a few seconds and send your message again.";
  return "Genie couldn’t reach the model. Send your message again.";
}

export async function POST(req: Request) {
  try {
    // Browsers use the session cookie; the headless eval runner may use an eval token
    // (POST /api/eval/token) as a bearer instead, so evals can run against the live deployment.
    const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    let userId: string;
    let token: string;
    if (bearer) {
      const t = await verifyToken(bearer, ["eval"]);
      if (!t) throw new TwiggyError("UNAUTHORIZED", "Invalid or expired eval token.");
      ({ userId } = t);
      token = bearer;
    } else {
      assertSameOrigin(req);
      ({ userId, token } = await requireSession());
    }
    await rateLimit(`chat:${userId}`, 30, 60);
    const parsed = Body.safeParse(await readJson(req));
    if (!parsed.success) throw new TwiggyError("VALIDATION_ERROR", "Invalid chat message.");
    // Keep only the text: a file part could make the model SDK fetch any URL from this server, and a tool part is a forged result
    const parts = parsed.data.message.parts.filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => ({ type: "text" as const, text: p.text as string }));
    if (!parts.some((p) => p.text.trim())) throw new TwiggyError("VALIDATION_ERROR", "Type a message first.");
    if (parts.reduce((n, p) => n + p.text.length, 0) > 2000) throw new TwiggyError("VALIDATION_ERROR", "Message too long.");
    await limitSpend(req, "chat"); // after the checks: junk that costs nothing must not use up everyone's day
    const message: UIMessage = { id: parsed.data.message.id, role: "user", parts };
    const baseUrl = process.env.MCP_SELF_URL?.replace(/\/$/, "") ?? appUrl(req);

    // Load first so the UI stream knows the history: then the saved assistant message
    // contains every part (text, tool calls, cart/preview/order cards), not just text.
    // One message at a time in a chat: the second of two would not know an allergy named in the first, and would erase it.
    const { id: chatId } = await loadConversation(userId, parsed.data.id);
    await takeTurn(chatId);
    const convo = await loadConversation(userId, chatId);
    const original = [...((convo.messages as UIMessage[]) ?? []), message].slice(-40);
    // Saved before the answer: someone who leaves the page meanwhile finds their message, and then the answer, on return
    await db
      .update(conversations)
      .set({ messages: original, state: { ...convo.state, pendingSince: new Date().toISOString() }, title: convo.title ?? textOf(message).slice(0, 60), updatedAt: new Date() })
      .where(eq(conversations.id, convo.id));
    let finalize: ((m: UIMessage[]) => Promise<unknown>) | undefined;

    const stream = createUIMessageStream({
      originalMessages: original,
      execute: async ({ writer }) => {
        writer.write({ type: "start" });
        const turn = await runGenieTurn({ userId, token, baseUrl, convo, message, language: parsed.data.language, billSeen: parsed.data.bill, emit: (part) => writer.write(part as never) });
        finalize = turn.finalize;
        writer.merge(
          toUIMessageStream({
            stream: turn.result.stream,
            sendStart: false,
            onError: publicError,
            // per-turn trace for the UI and the eval runner: tokens, cost, tool calls, guardrail blocks
            messageMetadata: ({ part }) => {
              if (part.type !== "finish") return undefined;
              const input = part.totalUsage.inputTokens ?? 0;
              const output = part.totalUsage.outputTokens ?? 0;
              return {
                conversation_id: turn.conversationId,
                model: modelId(),
                input_tokens: input,
                output_tokens: output,
                cost_usd: costUsd(input, output),
                tool_calls: turn.stats.toolCalls,
                blocked: turn.stats.blocked,
                latency_ms: Date.now() - turn.started,
                clarify: turn.clarifyReason ?? null,
              };
            },
          }),
        );
      },
      onError: publicError,
      onEnd: async ({ messages }) => {
        // never let persistence failures tear down the response stream
        if (finalize) await finalize(messages).catch((e) => console.error("[chat] persist failed", e));
        else await rememberRules(convo.state, message).then((state) => db.update(conversations).set({ state: state as unknown as Record<string, unknown> }).where(eq(conversations.id, convo.id))).catch(() => {});
      },
    });
    // consumeStream: the turn runs to its end, and is saved, even if the browser leaves
    return createUIMessageStreamResponse({ stream, consumeSseStream: consumeStream });
  } catch (e) {
    return errorResponse(e);
  }
}
