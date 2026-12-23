"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { nextPath } from "@/lib/next-path";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { method: "POST", json: { email, password } });
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.assign(nextPath(next, window.location.origin));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not log in.");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-sm px-4 py-16">
      <h1 className="text-3xl font-extrabold tracking-tight">Welcome back</h1>
      <form onSubmit={submit} className="mt-8 space-y-4">
        <Field label="Email">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </Field>
        <Field label="Password">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        </Field>
        {error && <p className="rounded-xl bg-mirch-50 text-mirch px-3 py-2 text-sm" role="alert">{error}</p>}
        <Button type="submit" variant="primary" className="w-full py-3" disabled={busy}>
          {busy ? "Logging in…" : "Log in"}
        </Button>
        <p className="text-sm text-ink-soft text-center">
          New here?{" "}
          <Link href="/signup" className="underline" onClick={(e) => {
            const next = new URLSearchParams(window.location.search).get("next");
            if (next) {
              e.preventDefault();
              window.location.assign(`/signup?next=${encodeURIComponent(next)}`);
            }
          }}>
            Create a profile
          </Link>
        </p>
      </form>
    </main>
  );
}
