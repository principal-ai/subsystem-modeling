import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, test } from "bun:test";
import { createFetch } from "./index";
import { createStudioClient } from "./studio";

/** A fake Studio: only the endpoints the tools use, with real HTTP and JSON. */
function mockStudio() {
  const proposals: Array<Record<string, unknown>> = [];
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });

      if (url.pathname === "/api/subsystem-model") {
        return json({ ok: true, graphs: [{ id: "sg-test", title: "Test model", componentCount: 3 }] });
      }
      if (url.pathname === "/api/subsystem-model/sg-test") {
        return json({ id: "sg-test", title: "Test model", components: [] });
      }
      if (url.pathname === "/api/merged-pull-requests/repos") {
        return json({ ok: true, owners: ["acme"], repos: [{ owner: "acme", name: "api", path: "/work/api", url: "https://github.com/acme/api" }] });
      }
      if (url.pathname === "/api/merged-pull-requests") {
        return json({
          ok: true,
          since: url.searchParams.get("since"),
          owners: ["acme"],
          pullRequests: [{ owner: "acme", repo: "api", number: 7, title: "Add endpoint", url: "https://github.com/acme/api/pull/7", author: "ada", mergedAt: "2026-11-20T10:00:00Z", modeled: false }],
        });
      }
      if (/^\/api\/merged-pull-requests\/[^/]+\/[^/]+\/\d+$/.test(url.pathname)) {
        return json({ ok: true, owner: "acme", repo: "api", number: 7, title: "Add endpoint", mergedAt: "2026-11-20T10:00:00Z", files: ["src/api.ts"], changes: [{ path: "src/api.ts", status: "modified", additions: 10, deletions: 2 }], subsystemModels: [] });
      }
      if (url.pathname === "/api/subsystem-model/sg-test/proposals" && request.method === "POST") {
        const body = request.json() as Promise<Record<string, unknown>>;
        return body.then((parsed) => {
          proposals.push(parsed);
          return json({ ok: true, proposal: { id: "p-1", ...parsed } }, 201);
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  return { server, proposals };
}

describe("studio-mcp", () => {
  test("serves tools over Streamable HTTP and writes only pending proposals", async () => {
    const studioServer = mockStudio();
    const studio = createStudioClient({ baseUrl: `http://127.0.0.1:${studioServer.server.port}` });
    const mcp = Bun.serve({ port: 0, fetch: createFetch(studio) });
    const client = new Client({ name: "studio-mcp-smoke", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${mcp.port}/mcp`),
    );

    try {
      await client.connect(transport);

      const tools = await client.listTools();
      const names = tools.tools.map((tool) => tool.name);
      for (const expected of ["list_models", "get_model", "list_repo_owners", "list_merged_prs", "get_pr_detail", "create_proposal"]) {
        expect(names).toContain(expected);
      }

      const models = await client.callTool({ name: "list_models", arguments: { query: "test" } });
      expect(models.isError).not.toBe(true);
      expect(JSON.parse((models.content[0] as { text: string }).text).models[0].id).toBe("sg-test");

      const prs = await client.callTool({ name: "list_merged_prs", arguments: { owner: "acme" } });
      const parsed = JSON.parse((prs.content[0] as { text: string }).text);
      expect(parsed.pullRequests[0].number).toBe(7);
      expect(parsed.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const created = await client.callTool({
        name: "create_proposal",
        arguments: {
          modelId: "sg-test",
          rationale: "Changed path maps to the api component.",
          changes: [{ target: "component", componentAlias: "api", field: "symbol", value: "handler" }],
        },
      });
      expect(created.isError).not.toBe(true);
      expect(studioServer.proposals).toHaveLength(1);
      expect(studioServer.proposals[0]!.author).toBe("openbot-contextualizer");
      expect((studioServer.proposals[0]!.changes as unknown[])[0]).toMatchObject({ field: "symbol" });
    } finally {
      await client.close();
      mcp.stop(true);
      studioServer.server.stop(true);
    }
  });

  test("rejects cross-origin requests to the MCP endpoint", async () => {
    const studioServer = mockStudio();
    const studio = createStudioClient({ baseUrl: `http://127.0.0.1:${studioServer.server.port}` });
    const mcp = Bun.serve({ port: 0, fetch: createFetch(studio) });
    try {
      const response = await fetch(`http://127.0.0.1:${mcp.port}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          origin: "https://evil.example",
        },
        body: "{}",
      });
      expect(response.status).toBe(403);
    } finally {
      mcp.stop(true);
      studioServer.server.stop(true);
    }
  });
});
