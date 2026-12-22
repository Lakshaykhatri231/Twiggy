/**
 * The LLM behind Genie, switchable by env:
 *   LLM_PROVIDER=google (default) → Gemini via GOOGLE_GENERATIVE_AI_API_KEY, model LLM_MODEL
 *   LLM_PROVIDER=azure            → Azure OpenAI via AZURE_RESOURCE_NAME + AZURE_API_KEY, deployment AZURE_DEPLOYMENT
 *
 * Model latency has a long tail (we measured single Gemini calls of 30s+ against a ~1–4s norm),
 * so requests that haven't produced response headers within LLM_REQUEST_TIMEOUT_MS are aborted
 * and retried once.
 */
import { createAzure } from "@ai-sdk/azure";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

export function provider(): "google" | "azure" {
  return process.env.LLM_PROVIDER === "azure" ? "azure" : "google";
}

export function modelId() {
  if (provider() === "azure") return `azure:${process.env.AZURE_DEPLOYMENT || "gpt-4.1-mini"}`;
  return process.env.LLM_MODEL || "gemini-3.5-flash";
}

/** Gemini 3.x thinking level: minimal | low | medium | high. */
export function thinkingLevel() {
  return process.env.LLM_THINKING || "minimal";
}

const TIMEOUT_MS = Number(process.env.LLM_REQUEST_TIMEOUT_MS ?? 25_000);

const MAX_429_WAIT_MS = 60_000;

/** How long a 429 asks us to wait, if it is a short per-minute limit (Azure sends retry-after-ms / retry-after). */
function retryAfterMs(res: Response): number | null {
  const ms = Number(res.headers.get("retry-after-ms"));
  if (ms > 0) return ms;
  const s = Number(res.headers.get("retry-after"));
  if (s > 0) return s * 1000;
  const reset = Number(res.headers.get("x-ratelimit-reset-tokens") ?? res.headers.get("x-ratelimit-reset-requests"));
  if (reset > 0) return reset * 1000;
  return null;
}

const fetchWithRetry: typeof fetch = async (input, init) => {
  let rateLimitRetries = 0;
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error("LLM request timed out")), TIMEOUT_MS);
    const onAbort = () => ctrl.abort(init?.signal?.reason);
    init?.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await fetch(input, { ...init, signal: ctrl.signal });
      clearTimeout(timer); // headers arrived; the streaming body continues under the caller's signal
      // per-minute rate limits (Azure) say how long to wait: honour that a few times.
      // A 429 with no short retry hint (e.g. Gemini's daily free-tier quota) is returned at once.
      if (res.status === 429 && rateLimitRetries < 4) {
        const wait = retryAfterMs(res);
        if (wait !== null && wait <= MAX_429_WAIT_MS) {
          rateLimitRetries++;
          await res.body?.cancel().catch(() => {});
          await sleep(wait + Math.random() * 500, init?.signal);
          attempt--; // a rate-limit wait doesn't use up the timeout/5xx retry
          continue;
        }
      }
      if (res.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      return res;
    } catch (e) {
      clearTimeout(timer);
      if (init?.signal?.aborted || attempt > 0) throw e;
    } finally {
      init?.signal?.removeEventListener("abort", onAbort);
    }
  }
};

function sleep(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
  });
}

let google: ReturnType<typeof createGoogleGenerativeAI> | null = null;
let azure: ReturnType<typeof createAzure> | null = null;

export function llm(): LanguageModel {
  if (provider() === "azure") {
    azure ??= createAzure({
      resourceName: process.env.AZURE_RESOURCE_NAME,
      apiKey: process.env.AZURE_API_KEY,
      ...(process.env.AZURE_BASE_URL ? { baseURL: process.env.AZURE_BASE_URL } : {}),
      fetch: fetchWithRetry,
    });
    // chat completions: supported by every Azure OpenAI chat deployment
    return azure.chat(process.env.AZURE_DEPLOYMENT || "gpt-4.1-mini");
  }
  google ??= createGoogleGenerativeAI({ fetch: fetchWithRetry });
  return google(modelId());
}

/** Model that accepts audio input for the voice fallback (Gemini only), or null. */
export function audioLlm(): LanguageModel | null {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) return null;
  google ??= createGoogleGenerativeAI({ fetch: fetchWithRetry });
  return google(process.env.LLM_MODEL || "gemini-3.5-flash");
}

export function providerOptions() {
  if (provider() === "google" && /^gemini-(3|4)/.test(modelId())) return { google: { thinkingConfig: { thinkingLevel: thinkingLevel() } } };
  return undefined;
}
