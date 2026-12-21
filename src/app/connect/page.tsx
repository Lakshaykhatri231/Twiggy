import type { Metadata } from "next";
import Link from "next/link";
import { CopyBlock } from "@/components/settings/tokens";
import { baseUrlFromHeaders } from "@/server/http/page";

export const metadata: Metadata = { title: "Connect an assistant" };

export default async function ConnectPage() {
  const base = await baseUrlFromHeaders();
  const mcp = `${base}/mcp`;
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10">
      <h1 className="text-3xl font-extrabold tracking-tight">Order from your own assistant</h1>
      <p className="mt-3 text-ink-soft">
        Twiggy is a remote MCP server. Any assistant that speaks MCP can search restaurants, build a cart and order for you, with the same diet,
        allergy and confirmation rules as Genie. Twiggy enforces them on its side, whatever the assistant asks for.
      </p>

      <ol className="mt-10 space-y-10">
        <li>
          <h2 className="text-lg font-bold">Claude.ai, Claude Desktop or ChatGPT (sign in with OAuth)</h2>
          <p className="mt-1 text-sm text-ink-soft">Add a custom connector with this URL, then sign in to Twiggy when asked and allow access.</p>
          <div className="mt-3">
            <CopyBlock label="Connector URL" text={mcp} />
          </div>
        </li>
        <li>
          <h2 className="text-lg font-bold">Cursor, Windsurf, VS Code or any client with headers</h2>
          <p className="mt-1 text-sm text-ink-soft">
            Create an access token in <Link href="/settings" className="underline">Settings</Link>, then add:
          </p>
          <div className="mt-3">
            <CopyBlock label="mcp.json" text={JSON.stringify({ mcpServers: { twiggy: { url: mcp, headers: { Authorization: "Bearer twg_mcp_…" } } } }, null, 2)} />
          </div>
        </li>
        <li>
          <h2 className="text-lg font-bold">MCP Inspector</h2>
          <div className="mt-3">
            <CopyBlock label="Inspector" text={`npx @modelcontextprotocol/inspector --transport http --server-url ${mcp} --header "Authorization: Bearer twg_mcp_…"`} />
          </div>
        </li>
        <li>
          <h2 className="text-lg font-bold">Testing without an account</h2>
          <p className="mt-1 text-sm text-ink-soft">Create a throwaway user with a profile and get a token in one call:</p>
          <div className="mt-3">
            <CopyBlock
              label="Eval token"
              text={`curl -s -X POST ${base}/api/eval/token \\\n  -H 'Content-Type: application/json' \\\n  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`}
            />
          </div>
        </li>
      </ol>

      <h2 className="mt-14 text-lg font-bold">Tools</h2>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        {[
          ["search_restaurants", "Find restaurants and dishes near you, filtered by your diet and allergies"],
          ["get_menu", "A restaurant’s menu, with each dish marked safe or not for you"],
          ["add_to_cart", "Add, change or remove a dish; unsafe dishes are refused"],
          ["view_cart", "What’s in the cart, total and ETA"],
          ["preview_order", "The bill, plus a confirmation id valid for 10 minutes"],
          ["place_order", "Places the order, only with a valid confirmation id"],
          ["track_order", "Live status of an order"],
          ["cancel_order", "Cancel before the kitchen starts cooking"],
        ].map(([t, d]) => (
          <div key={t} className="contents">
            <dt className="font-mono text-[13px]">{t}</dt>
            <dd className="text-ink-soft">{d}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
