"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import type { GroupViewData } from "./group-client";

const LABEL: Record<string, string> = {
  veg: "Friends can add egg and non-veg",
  eggetarian: "Friends can add non-veg",
  jain: "Friends can add non-Jain and non-veg",
};

/** The host's choice for one group order. Their allergies always hold, and their own dishes always follow their diet. */
export function FriendsDietSwitch({ token, hostDiet, on, onChange }: { token: string; hostDiet: string; on: boolean; onChange: (v: GroupViewData) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** what turning it off would remove, waiting for the host's answer */
  const [conflict, setConflict] = useState<string | null>(null);
  if (!LABEL[hostDiet]) return null; // the host eats everything: nothing to allow

  async function set(next: boolean, remove = false) {
    setBusy(true);
    setError(null);
    setConflict(null);
    try {
      onChange(await api<GroupViewData>(`/api/groups/${token}/rules`, { method: "POST", json: { friends_any_diet: next, remove_conflicts: remove } }));
    } catch (e) {
      if (e instanceof ApiError && e.code === "DIET_CONFLICT") setConflict(e.message);
      else setError(e instanceof ApiError ? e.message : "That didn’t work. Try again.");
    }
    setBusy(false);
  }

  return (
    <div className="text-sm">
      <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={() => void set(!on)} className="flex w-full items-center justify-between gap-3 text-left disabled:opacity-60">
        <span className="font-medium">{LABEL[hostDiet]}</span>
        <span className={`flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? "bg-leaf-700" : "bg-steel"}`} aria-hidden="true">
          <span className={`size-5 rounded-full bg-white transition-transform ${on ? "translate-x-4" : ""}`} />
        </span>
      </button>
      <p className="mt-1 text-xs text-ink-soft">Your allergies always apply to everyone’s food.</p>
      {conflict && (
        <div role="alert" className="mt-2 rounded-xl bg-mirch-50 px-3 py-2 text-xs text-mirch">
          <p>{conflict}</p>
          <div className="mt-1.5 flex gap-4 font-medium">
            <button type="button" onClick={() => void set(false, true)} className="underline">
              Remove and turn off
            </button>
            <button type="button" onClick={() => setConflict(null)} className="underline">
              Keep it on
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-mirch">{error}</p>}
    </div>
  );
}
