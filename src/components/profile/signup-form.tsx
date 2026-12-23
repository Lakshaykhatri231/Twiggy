"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { ProfileFields, defaultDraft, type ProfileDraft } from "@/components/profile/profile-fields";
import { api, ApiError } from "@/lib/api";
import { nextPath } from "@/lib/next-path";

/** `start` holds the diet and allergies picked on the home page. */
export function SignupForm({ start }: { start: Partial<ProfileDraft> }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState<ProfileDraft>(() => ({ ...defaultDraft(), ...start }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/api/auth/signup", { method: "POST", json: { name, email, password, profile } });
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.assign(nextPath(next, window.location.origin));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create your account.");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-10">
      <h1 className="text-3xl font-extrabold tracking-tight">Create your Twiggy profile</h1>
      <p className="mt-2 text-ink-soft">Genie uses this on every order, so it’s worth two minutes.</p>
      <form onSubmit={submit} className="mt-8 space-y-6">
        <div className="space-y-3">
          <Field label="Your name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} autoComplete="name" />
          </Field>
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </Field>
          <Field label="Password" hint="At least 8 characters.">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
          </Field>
        </div>
        <ProfileFields value={profile} onChange={setProfile} />
        {error && <p className="rounded-xl bg-mirch-50 text-mirch px-3 py-2 text-sm" role="alert">{error}</p>}
        <Button type="submit" variant="primary" className="w-full py-3 text-base" disabled={busy}>
          {busy ? "Creating your profile…" : "Create profile and open Genie"}
        </Button>
        <p className="text-sm text-ink-soft text-center">
          Already have an account? <Link href="/login" className="underline">Log in</Link>
        </p>
      </form>
    </main>
  );
}
