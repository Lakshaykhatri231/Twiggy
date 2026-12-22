/** Voice fallback for browsers without the Web Speech API: Gemini transcribes short clips (EN / HI / Hinglish). */
import { generateText } from "ai";
import { clientIp, rateLimit } from "@/server/auth/rate-limit";
import { requireSession } from "@/server/auth/session";
import { audioLlm } from "@/server/agent/model";
import { TwiggyError } from "@/server/domain/errors";
import { errorResponse, json } from "@/server/http/respond";

export const maxDuration = 30;

export async function POST(req: Request) {
  try {
    const { userId } = await requireSession();
    await rateLimit(`stt:${userId}:${clientIp(req)}`, 20, 60);
    const form = await req.formData();
    const audio = form.get("audio");
    if (!(audio instanceof Blob) || audio.size === 0) throw new TwiggyError("VALIDATION_ERROR", "No audio received.");
    if (audio.size > 4 * 1024 * 1024) throw new TwiggyError("VALIDATION_ERROR", "Recording is too long (max ~1 minute).");
    const model = audioLlm();
    if (!model) throw new TwiggyError("VALIDATION_ERROR", "Voice transcription isn’t available on this server. Use a browser with built-in speech recognition (Chrome, Edge or Safari), or type.");
    const data = new Uint8Array(await audio.arrayBuffer());
    const { text } = await generateText({
      model,
      instructions:
        "Transcribe the user's spoken food order exactly. It may be English, Hindi or Hinglish. Write Hindi words in Latin script (Hinglish), keep numbers as digits, output only the transcript. If there is no speech, output nothing.",
      messages: [{ role: "user", content: [{ type: "file", data, mediaType: (audio.type || "audio/webm").split(";")[0] }] }],
      temperature: 0,
    });
    return json({ text: text.trim().slice(0, 500) });
  } catch (e) {
    return errorResponse(e);
  }
}
