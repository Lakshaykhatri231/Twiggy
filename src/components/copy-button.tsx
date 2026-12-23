"use client";

import { useRef, useState } from "react";

/** A link with a copy button that says whether it worked. */
export function CopyLink({ url, label }: { url: string; label: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    // navigator.clipboard only exists on https and localhost, and the browser may refuse it
    let ok = await (navigator.clipboard?.writeText(url).then(() => true, () => false) ?? false);
    if (!ok) {
      field.current?.select();
      ok = document.execCommand("copy");
    }
    setState(ok ? "copied" : "failed");
    if (ok) setTimeout(() => setState("idle"), 2000);
  }

  return (
    <>
      <div className="mt-2 flex gap-2">
        <input ref={field} readOnly value={url} className="min-w-0 flex-1 rounded-lg border border-leaf-200 bg-surface px-2 py-1 text-xs" onFocus={(e) => e.target.select()} aria-label={label} />
        <button type="button" onClick={() => void copy()} className="min-w-18 rounded-full bg-leaf-700 px-3 text-xs text-leaf-50">
          {state === "copied" ? "Copied ✓" : "Copy"}
        </button>
      </div>
      <p role="status" className={state === "failed" ? "mt-1 text-xs text-mirch" : "sr-only"}>
        {state === "copied" ? "Link copied" : state === "failed" ? "Your browser blocked copying. The link is selected: copy it yourself." : ""}
      </p>
    </>
  );
}
