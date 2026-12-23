"use client";

import { useState, type CSSProperties, type ReactNode } from "react";

const HEARD = [
  { said: "kuch teekha", means: "Spicy", detail: "Level 3 of 5 and up" },
  { said: "300 ke andar", means: "₹300 at most", detail: "A hard limit until you change it" },
  { said: "30 minute mein", means: "At your door in 30 minutes", detail: "Cooking and the ride, added up" },
  { said: "bina peanut", means: "No peanut", detail: "Checked in code on every dish" },
];
const AFTER = ["Placed", "Accepted", "Cooking", "On the way", "Delivered"];

/** One stretch of the twig, with a leaf growing to one side. */
function Branch({ side, small, index, children }: { side: "left" | "right"; small?: boolean; index: number; children: ReactNode }) {
  return (
    <li className={`twig-row ${side === "left" ? "twig-left" : ""} ${small ? "twig-small" : ""}`} style={{ "--i": index } as CSSProperties}>
      <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true" className="twig-branch">
        <path d="M0 58C28 56 46 34 100 30" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="twig-leaf">{children}</div>
    </li>
  );
}

/** What happens to one sentence, drawn as a twig. It is cut at the bill: the rest grows only after a yes. */
export function SentenceTwig() {
  const [yes, setYes] = useState(false);
  return (
    <div className="twig" data-yes={yes ? "" : undefined}>
      <p className="twig-sentence" lang="hi-Latn">
        “{HEARD.map((h) => h.said).join(", ")}”
      </p>
      <ol className="twig-rows">
        {HEARD.map((h, i) => (
          <Branch key={h.said} index={i} side={i % 2 ? "left" : "right"}>
            <span className="block text-sm opacity-80" lang="hi-Latn">
              {h.said}
            </span>
            <span className="block text-xl font-bold leading-tight tracking-tight">{h.means}</span>
            <span className="block text-sm">{h.detail}</span>
          </Branch>
        ))}
      </ol>

      <div className="twig-bill">
        <div className="chit px-5 py-5 text-[13px] leading-6">
          <p className="font-semibold">Bill · Dosa Co 25</p>
          <div className="chit-rule my-2" />
          <p className="flex justify-between gap-3">
            <span>1 × Kadai Paneer (Regular)</span>
            <span>272</span>
          </p>
          <div className="chit-rule my-2" />
          <p className="flex justify-between text-[15px] font-semibold">
            <span>To pay</span>
            <span>₹272</span>
          </p>
          <p className="text-[12px] text-[#6b6a60]">~21 min · to Koramangala, Bengaluru</p>
        </div>
      </div>

      <div className="twig-cut">
        {yes ? (
          <button type="button" onClick={() => setYes(false)} className="rounded-full border border-leaf-700 px-6 py-2.5 font-medium text-leaf-700 hover:bg-leaf-100">
            Take it back
          </button>
        ) : (
          <button type="button" onClick={() => setYes(true)} className="rounded-full bg-haldi px-8 py-3 text-lg font-semibold text-[#1b1b17] shadow-lg hover:bg-haldi-deep">
            Yes, place it
          </button>
        )}
        <p className="mt-3 max-w-72 text-center text-sm text-ink-soft" aria-live="polite">
          {yes ? "Now it grows. In the real app you’d follow each step live." : "The twig is cut here. Genie can’t order until you’ve seen the bill and said yes."}
        </p>
      </div>

      <ol className="twig-rows twig-after" aria-label="After your yes">
        {AFTER.map((s, i) => (
          <Branch key={s} index={i} small side={i % 2 ? "left" : "right"}>
            <span className="font-semibold">{s}</span>
          </Branch>
        ))}
      </ol>
    </div>
  );
}
