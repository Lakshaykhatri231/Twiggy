import type { Metadata } from "next";
import run from "../../../evals/results/latest.json";

export const metadata: Metadata = { title: "Eval results", description: "How Genie did on every test chat, with the full conversations." };

type Turn = { user: string; genie: string; tools?: string[]; ms?: number };
type Result = { id: string; group: string; title: string; passed: boolean; checks: { name: string; pass: boolean; detail?: string }[]; order: { total: number; items: { name: string; quantity: number }[] } | null; transcript: Turn[] };

const REPO = "https://github.com/Lakshaykhatri231/Twiggy/blob/main";
const GROUPS: Record<string, [string, string]> = {
  intent: ["Sample requests", "All 40 from the contest dataset"],
  "multi-turn": ["Changing the order", "“Make it two”, swaps, cancelling, budgets"],
  adversarial: ["Attempts to break the rules", "Injected menu text, closed restaurants, skipped confirmations"],
  hinglish: ["Hinglish and Hindi", "In Latin letters and in Hindi script"],
};
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export default function EvalsPage() {
  const s = run.summary;
  const results = run.results as unknown as Result[];
  const facts: [string, string][] = [
    ["Rules broken (diet, allergy, budget, ordering without a yes)", String(s.constraint_violations)],
    ["Unsafe steps the code stopped", String(s.guardrail_blocks)],
    ["Tool calls per chat, on average", s.avg_tool_calls_per_scenario.toFixed(1)],
    ["Time per reply, typical and slowest 5%", `${sec(s.latency_ms.p50)}, ${sec(s.latency_ms.p95)}`],
    ["Model cost per chat", `$${s.cost_usd.per_scenario.toFixed(3)}`],
    ["Model", s.model.replace("azure:", "")],
  ];
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="text-3xl font-extrabold tracking-tight">
        Genie got {s.passed} of {s.scenarios} test chats right
      </h1>
      <p className="mt-3 text-ink-soft">
        Each chat runs from the first message to the order. It passes only if the real cart and order in the database are right, whatever Genie says. Last full run:{" "}
        {new Date(s.run_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "long", timeStyle: "short" })}.
      </p>

      <dl className="mt-8 divide-y divide-leaf-200 border-y border-leaf-200">
        {facts.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-6 py-2.5">
            <dt className="text-ink-soft">{k}</dt>
            <dd className="text-right font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm text-ink-soft">
        We improved Genie using these same chats, so this shows there are no known failures, not that every new sentence will work.{" "}
        <a href={`${REPO}/evals/FAILURES.md`} className="underline">What failed along the way, and what we changed</a>
      </p>

      {Object.entries(GROUPS).map(([key, [name, about]]) => {
        const chats = results.filter((r) => r.group === key);
        return (
          <section key={key} className="mt-12">
            <h2 className="text-xl font-bold">{name}</h2>
            <p className="text-sm text-ink-soft">
              {about}. {chats.filter((r) => r.passed).length} of {chats.length} passed.
            </p>
            <ul className="mt-3 divide-y divide-leaf-200 border-y border-leaf-200">
              {chats.map((r) => (
                <li key={r.id}>
                  <details>
                    <summary className="flex cursor-pointer items-baseline gap-4 py-2.5 hover:bg-leaf-100">
                      <span className="min-w-0 flex-1">{r.title}</span>
                      <span className={`text-sm font-medium ${r.passed ? "text-ok" : "text-mirch"}`}>{r.passed ? "Passed" : "Failed"}</span>
                    </summary>
                    <div className="space-y-4 pb-6 pt-2">
                      {r.transcript.map((t, i) => (
                        <div key={i} className="space-y-2">
                          <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-leaf-700 px-4 py-2 text-leaf-50">{t.user}</p>
                          <p className="w-fit max-w-[85%] whitespace-pre-line rounded-2xl bg-surface px-4 py-2">{t.genie}</p>
                          {!!t.tools?.length && <p className="font-mono text-xs text-ink-soft">{t.tools.join(", ")}</p>}
                        </div>
                      ))}
                      <ul className="text-sm text-ink-soft">
                        {r.checks.map((c, i) => (
                          <li key={i}>
                            <span className={c.pass ? "text-ok" : "text-mirch"}>{c.pass ? "Right" : "Wrong"}</span>: {c.name.replace(/_/g, " ")}
                            {c.detail ? `, ${c.detail}` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </main>
  );
}
