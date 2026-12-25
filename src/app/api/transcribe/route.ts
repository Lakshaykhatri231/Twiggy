/** Speech → text for the mic button. Form fields: audio (WAV), lang, heard (the browser's own transcript, used as a backup). */
import { isLanguage } from "@/lib/language";
import { transcribe } from "@/server/agent/voice";
import { rateLimit } from "@/server/auth/rate-limit";
import { limitSpend } from "@/server/auth/spend";
import { TwiggyError } from "@/server/domain/errors";
import { withUser } from "@/server/http/route";

export const maxDuration = 30;

export const POST = withUser(async ({ userId, req }) => {
  await rateLimit(`stt:${userId}`, 20, 60);
  const form = await req.formData().catch(() => {
    throw new TwiggyError("VALIDATION_ERROR", "Send the recording as form data.");
  });
  const audio = form.get("audio");
  const lang = form.get("lang");
  const heard = form.get("heard");
  const wav = audio instanceof Blob && audio.size > 0 ? audio : null;
  if (wav && wav.size > 2 * 1024 * 1024) throw new TwiggyError("VALIDATION_ERROR", "Recording is too long (max 1 minute).");
  if (wav || (typeof heard === "string" && heard.trim())) await limitSpend(req, "voice"); // after the checks: junk must not use up everyone's day
  const text = await transcribe(wav && Buffer.from(await wav.arrayBuffer()), isLanguage(lang) ? lang : "en", typeof heard === "string" ? heard : "");
  if (text === null) throw new TwiggyError("VALIDATION_ERROR", "Voice isn’t available right now. Please type your order.");
  return { text };
});
