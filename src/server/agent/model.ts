/**
 * The LLM behind Genie. Gemini latency has a long tail (we measured single calls of 30s+
 * against a ~1–4s norm), so requests that haven't produced response headers within
 * LLM_REQUEST_TIMEOUT_MS are aborted and retried once.
 */
import { createGoogleGenerativeAI } from "@ai-sdk/google";

export function modelId() {
  return process.env.LLM_MODEL || "gemini-3.5-flash";
}

/** Gemini 3.x thinking level: minimal | low | medium | high (default minimal: tools + code gates do the heavy lifting). */
export function thinkingLevel() {
  return process.env.LLM_THINKING || "minimal";
}

const TIMEOUT_MS = Number(process.env.LLM_REQUEST_TIMEOUT_MS ?? 25_000);

const fetchWithRetry: typeof fetch = async (input, init) => {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error("LLM request timed out")), TIMEOUT_MS);
    const onAbort = () => ctrl.abort(init?.signal?.reason);
    init?.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await fetch(input, { ...init, signal: ctrl.signal });
      clearTimeout(timer); // headers arrived; streaming body continues under the caller's signal
      // retry transient server errors once; never retry 429 (quota) — it only burns more quota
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

const provider = createGoogleGenerativeAI({ fetch: fetchWithRetry });

export function llm() {
  return provider(modelId());
}

export function googleOptions() {
  const id = modelId();
  return /^gemini-(3|4)/.test(id) ? { google: { thinkingConfig: { thinkingLevel: thinkingLevel() } } } : undefined;
}
