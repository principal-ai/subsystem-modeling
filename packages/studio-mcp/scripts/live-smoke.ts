/**
 * Quick connectivity check against a running adapter and Studio.
 *   bun run smoke:live
 * Set MCP_URL to point at a different adapter.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const url = process.env.MCP_URL ?? "http://127.0.0.1:3100/mcp";
const client = new Client({ name: "studio-mcp-live-smoke", version: "1.0.0" });

await client.connect(new StreamableHTTPClientTransport(new URL(url)));
try {
  const listed = await client.listTools();
  console.log("tools:", listed.tools.map((tool) => tool.name).join(", "));

  for (const name of ["list_models", "list_repo_owners"]) {
    const result = await client.callTool({ name, arguments: {} });
    const text = (result.content[0] as { text?: string })?.text ?? "";
    console.log(`${name}:`, text.slice(0, 320).replace(/\n/g, " "));
  }
} finally {
  await client.close();
}
