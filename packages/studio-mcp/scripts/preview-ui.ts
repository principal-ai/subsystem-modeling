/**
 * Preview an MCP Apps view without an MCP Apps host.
 *
 *   bun run preview:ui            # http://127.0.0.1:3101
 *   ?sketch=<id>&theme=light      # pick a sketch / theme
 *
 * Runs the real server in-process and reads the view and the tool result from
 * it over MCP, so what you see is what a host would be given. Needs Studio
 * running and `bun run build:ui` done first.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { C4_SKETCH_VIEW_URI } from "../src/apps";
import { createFetch } from "../src/index";
import { createStudioClient } from "../src/studio";

const port = Number(process.env.PREVIEW_PORT ?? 3101);
const studio = createStudioClient();
const mcp = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: createFetch(studio) });
const client = new Client({ name: "studio-mcp-preview", version: "0.1.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcp.port}/mcp`)));

const hostBuild = await Bun.build({
  entrypoints: [new URL("../ui/preview-host.ts", import.meta.url).pathname],
  target: "browser",
  format: "esm",
});
if (!hostBuild.success) {
  for (const log of hostBuild.logs) console.error(log);
  process.exit(1);
}
const hostScript = await hostBuild.outputs[0]!.text();

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>studio-mcp view preview</title>
<style>
  body { margin: 0; padding: 16px; font: 13px system-ui, sans-serif; background: #8884; }
  #status, #tool-output { margin-bottom: 8px; font-family: ui-monospace, monospace; }
  #tools { display: flex; gap: 8px; margin-bottom: 8px; }
  iframe { display: block; width: 100%; height: 640px; border: 1px solid #8888; border-radius: 8px; }
</style>
</head>
<body>
<div id="status">connecting…</div>
<div id="tools"></div>
<div id="tool-output"></div>
<iframe sandbox="allow-scripts"></iframe>
<script type="module" src="/host.js"></script>
</body>
</html>`;

Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/") {
        return new Response(page, { headers: { "content-type": "text/html" } });
      }
      if (url.pathname === "/host.js") {
        return new Response(hostScript, { headers: { "content-type": "text/javascript" } });
      }
      if (url.pathname === "/view") {
        const read = await client.readResource({ uri: C4_SKETCH_VIEW_URI });
        const html = (read.contents[0] as { text?: string }).text ?? "";
        return new Response(html, { headers: { "content-type": "text/html" } });
      }
      if (url.pathname === "/result") {
        let sketchId = url.searchParams.get("sketch");
        if (!sketchId) {
          const listed = await studio.listC4Sketches();
          sketchId = listed.sketches[0]?.id ?? null;
        }
        if (!sketchId) return Response.json({ error: "Studio has no C4 sketches." }, { status: 404 });
        const result = await client.callTool({ name: "get_c4_sketch", arguments: { sketchId } });
        return Response.json({ sketchId, result });
      }
      if (url.pathname === "/call" && request.method === "POST") {
        const { name, arguments: args } = (await request.json()) as {
          name: string;
          arguments?: Record<string, unknown>;
        };
        return Response.json(await client.callTool({ name, arguments: args }));
      }
      return new Response("not found", { status: 404 });
    } catch (error) {
      return new Response(error instanceof Error ? error.message : String(error), { status: 500 });
    }
  },
});

console.error(`[studio-mcp] view preview: http://127.0.0.1:${port} -> ${studio.baseUrl}`);
