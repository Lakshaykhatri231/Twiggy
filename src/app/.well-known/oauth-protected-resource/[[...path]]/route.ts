/** RFC 9728 protected-resource metadata for /mcp (served at both the root and the path-aware location). */
import { appUrl } from "@/server/http/respond";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "*" };

export function GET(req: Request) {
  const base = appUrl(req);
  return Response.json(
    {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp"],
      resource_name: "Twiggy",
      resource_documentation: `${base}/connect`,
    },
    { headers: { ...CORS, "Cache-Control": "public, max-age=300" } },
  );
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
