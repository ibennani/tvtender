// The MCP endpoint: Streamable HTTP, stateless (every request stands on its own, no session). Off until an admin
// turns it on (Admin → Settings → Assistant); while it is off it answers 404 as if it were not there.
// Auth: `Authorization: Bearer <token>` (src/lib/mcp/tokens.ts). Tools: src/lib/mcp/tools.ts.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { clientIp, publicUrl } from "@/lib/player";
import { mcpEnabled } from "@/lib/mcp/settings";
import { authenticate } from "@/lib/mcp/tokens";
import { registerTools } from "@/lib/mcp/tools";
import { isLimited, rateLimit } from "@/lib/ratelimit";
import { appVersion } from "@/lib/version";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const notFound = () => new Response("Not found", { status: 404, headers: noStore });

export async function POST(req: Request) {
  if (!(await mcpEnabled())) return notFound();
  const ip = clientIp(req);
  // Wrong tokens from one address: refused for ten minutes after 20 of them. Says nothing about whether a token exists.
  if (isLimited(`mcp-auth:${ip}`, 20)) {
    return Response.json({ jsonrpc: "2.0", error: { code: -32029, message: "Too many failed attempts" }, id: null }, { status: 429, headers: { ...noStore, "Retry-After": "600" } });
  }
  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
  const auth = await authenticate(bearer);
  if (!auth) {
    rateLimit(`mcp-auth:${ip}`, 20, 10 * 60_000);
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null },
      { status: 401, headers: { ...noStore, "WWW-Authenticate": 'Bearer realm="tvtender"' } },
    );
  }
  const server = new McpServer({ name: "tvtender", version: appVersion().version });
  registerTools(server, { auth, baseUrl: publicUrl(req) });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}

// Stateless: there is no server-to-client stream to open and no session to end.
export async function GET() {
  if (!(await mcpEnabled())) return notFound();
  return new Response("Method not allowed", { status: 405, headers: { ...noStore, Allow: "POST" } });
}

export async function DELETE() {
  if (!(await mcpEnabled())) return notFound();
  return new Response("Method not allowed", { status: 405, headers: { ...noStore, Allow: "POST" } });
}
