"use client";

import { useState } from "react";
import { ProfileFields, type ProfileDraft } from "@/components/profile/profile-fields";
import { Button } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

export function ProfileForm({ initial }: { initial: ProfileDraft }) {
  const [value, setValue] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          await api("/api/profile", { method: "PUT", json: value });
          setMsg({ ok: true, text: "Profile saved. Genie uses it from your next message." });
        } catch (err) {
          setMsg({ ok: false, text: err instanceof ApiError ? err.message : "Couldn’t save your profile." });
        }
        setBusy(false);
      }}
    >
      <ProfileFields value={value} onChange={setValue} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save profile"}
        </Button>
        {msg && (
          <p role="status" className={`text-sm ${msg.ok ? "text-ok" : "text-mirch"}`}>
            {msg.text}
          </p>
        )}
      </div>
    </form>
  );
}
