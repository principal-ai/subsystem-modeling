/**
 * Studio MCP server over stdio, for hosts that launch a local server as a
 * command (Claude Desktop, most editors) instead of connecting to a URL.
 *
 *   bun run /path/to/packages/studio-mcp/src/stdio.ts
 *
 * Same tools and views as the HTTP entry point. stdout carries the protocol, so
 * anything for a person goes to stderr.
 */
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./index";
import { createStudioClient } from "./studio";

const studio = createStudioClient();
await createServer(studio).connect(new StdioServerTransport());
console.error(`[studio-mcp] stdio -> ${studio.baseUrl}`);
