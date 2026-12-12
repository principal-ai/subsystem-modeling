/**
 * Studio MCP server.
 *
 * Streamable HTTP (MCP SDK v2) on 127.0.0.1, serving the Studio HTTP API as
 * tools. Stateless by design: a fresh McpServer is built per request, so any
 * replica can answer any call. The same factory can later be mounted on a
 * Worker with createMcpHandler for a hosted deployment.
 */
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  McpServer,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { createStudioClient, type StudioClient } from "./studio";
import { registerApps, type ViewLoader } from "./apps";
import { registerTools } from "./tools";

/** One server with every tool and view; shared by the HTTP and stdio entry points. */
export function createServer(studio: StudioClient, loadView?: ViewLoader): McpServer {
  const server = new McpServer({ name: "studio-mcp", version: "0.1.0" });
  registerTools(server, studio);
  registerApps(server, studio, loadView);
  return server;
}

export function createFetch(studio: StudioClient, loadView?: ViewLoader) {
  const handler = createMcpHandler(() => createServer(studio, loadView));
  const hosts = localhostAllowedHostnames();
  const origins = localhostAllowedOrigins();

  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/health") {
      return Response.json({ ok: true, studio: studio.baseUrl });
    }
    // The transport endpoint itself performs no Host/Origin checks. Guard here
    // against DNS rebinding, as the MCP spec requires for local HTTP servers.
    const rejected =
      hostHeaderValidationResponse(request, hosts) ??
      originValidationResponse(request, origins);
    if (rejected) return rejected;
    return handler.fetch(request);
  };
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3100);
  const studio = createStudioClient();
  Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch: createFetch(studio),
  });
  console.error(`[studio-mcp] http://127.0.0.1:${port}/mcp -> ${studio.baseUrl}`);
}
