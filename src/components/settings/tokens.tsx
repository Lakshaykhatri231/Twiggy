"use client";

import { useState } from "react";
import { Button, Input } from "@/components/ui";
import { api } from "@/lib/api";

interface Tok {
  id: string;
  kind: string;
  label: string | null;
  prefix: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "never");

export function CopyBlock({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-xl bg-leaf-800 p-4 pr-20 text-[12.5px] leading-5 text-leaf-50 font-mono" aria-label={label}>
        {text}
      </pre>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="absolute right-2 top-2 rounded-full bg-leaf-50/15 px-3 py-1 text-xs text-leaf-50 hover:bg-leaf-50/25"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function Tokens({ initial, mcpUrl }: { initial: Tok[]; mcpUrl: string }) {
  const [tokens, setTokens] = useState(initial);
  const [label, setLabel] = useState("Claude Desktop");
  const [fresh, setFresh] = useState<string | null>(null);

  async function refresh() {
    setTokens((await api<{ tokens: Tok[] }>("/api/tokens")).tokens);
  }

  const active = tokens.filter((t) => !t.revokedAt && (!t.expiresAt || new Date(t.expiresAt) > new Date()));

  return (
    <div className="space-y-5">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const t = await api<{ token: string }>("/api/tokens", { method: "POST", json: { label } });
          setFresh(t.token);
          await refresh();
        }}
      >
        <label className="flex-1 min-w-48">
          <span className="block text-sm font-medium mb-1">Name this connection</span>
          <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} />
        </label>
        <Button type="submit">Create access token</Button>
      </form>

      {fresh && (
        <div className="rounded-2xl border border-haldi bg-haldi/10 p-4 space-y-3">
          <p className="text-sm font-semibold">Copy this token now. Twiggy stores only a fingerprint of it, so it can’t be shown again.</p>
          <CopyBlock text={fresh} label="New access token" />
          <p className="text-sm font-medium">Claude Desktop, Cursor or Windsurf (mcp.json)</p>
          <CopyBlock
            label="MCP client config"
            text={JSON.stringify({ mcpServers: { twiggy: { url: mcpUrl, headers: { Authorization: `Bearer ${fresh}` } } } }, null, 2)}
          />
          <p className="text-sm font-medium">Clients that only speak stdio</p>
          <CopyBlock
            label="mcp-remote config"
            text={JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", mcpUrl, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${fresh}` } } } }, null, 2)}
          />
          <p className="text-sm font-medium">MCP Inspector</p>
          <CopyBlock label="Inspector command" text={`npx @modelcontextprotocol/inspector --transport http --server-url ${mcpUrl} --header "Authorization: Bearer ${fresh}"`} />
        </div>
      )}

      {active.length > 0 ? (
        <ul className="divide-y divide-leaf-200 border-y border-leaf-200">
          {active.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-3 text-sm">
              <div className="flex-1">
                <p className="font-medium">{t.label ?? (t.kind === "oauth_refresh" ? "Connected app" : "Access token")}</p>
                <p className="text-ink-soft text-xs">
                  {t.prefix}… · created {fmt(t.createdAt)} · last used {fmt(t.lastUsedAt)} · expires {fmt(t.expiresAt)}
                </p>
              </div>
              <Button
                variant="danger"
                onClick={async () => {
                  await api(`/api/tokens/${t.id}`, { method: "DELETE" });
                  await refresh();
                }}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-soft">No assistants are connected to your account.</p>
      )}
    </div>
  );
}
