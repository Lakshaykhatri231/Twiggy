/**
 * Genie's reply → expressive speech. Streams raw PCM (24 kHz, mono, 16-bit) so it starts playing early.
 * When no speech model is available it returns the spoken script as JSON and the browser's voice reads it.
 */
import { z } from "zod";
import { LANGUAGES } from "@/lib/language";
import { stripTags, synthesize, writeScript } from "@/server/agent/voice";
import { rateLimit } from "@/server/auth/rate-limit";
import { limitSpend } from "@/server/auth/spend";
import { TwiggyError } from "@/server/domain/errors";
import { json, readJson } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

export const maxDuration = 60;

const Body = z.object({ text: z.string().trim().min(1).max(4000), lang: z.enum(LANGUAGES) });

export const POST = withUser(async ({ userId, req }) => {
  await rateLimit(`tts:${userId}`, 20, 60);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new TwiggyError("VALIDATION_ERROR", "Nothing to say.");
  await limitSpend(req, "voice"); // after the check: junk must not use up everyone's day
  const script = await writeScript(parsed.data.text, parsed.data.lang);
  const audio = await synthesize(script, req.signal);
  if (!audio) return json({ say: stripTags(script.text) });
  return new Response(audio, { headers: { "Content-Type": "audio/pcm", "Cache-Control": "no-store" } });
});
