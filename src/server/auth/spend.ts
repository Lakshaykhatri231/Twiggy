import { TwiggyError } from "../domain/errors";
import { clientIp, rateLimit } from "./rate-limit";

const max = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const DAY = 86_400;

/**
 * Chat, speech and transcription cost real money, and test users are free to make. So besides the limit per user
 * there is one per address and one for everybody together. /mcp and /api/eval/token cost nothing and are not counted.
 */
export async function limitSpend(req: Request, kind: "chat" | "voice") {
  const ip = clientIp(req);
  const [minute, day, all] = kind === "chat" ? [max("CHAT_PER_IP_MINUTE", 60), max("CHAT_PER_IP_DAY", 1000), max("CHAT_PER_DAY", 4000)] : [40, 400, max("VOICE_PER_DAY", 2000)];
  await rateLimit(`${kind}-ip:${ip}`, minute, 60);
  await rateLimit(`${kind}-ip-day:${ip}`, day, DAY);
  await rateLimit(`${kind}-all`, all, DAY).catch((e) => {
    console.error(`[spend] daily ${kind} limit of ${all} reached`);
    throw e instanceof TwiggyError ? new TwiggyError("RATE_LIMITED", kind === "chat" ? "Genie has reached today's limit. You can still order from the restaurant pages." : "Voice has reached today's limit. Please type instead.") : e;
  });
}
