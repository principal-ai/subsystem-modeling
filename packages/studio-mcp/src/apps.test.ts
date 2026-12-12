import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { describe, expect, test } from "bun:test";
import { C4_SKETCH_VIEW_URI } from "./apps";
import { createFetch } from "./index";
import { createStudioClient } from "./studio";

const SKETCH = {
  id: "c4s-test",
  title: "Test sketch",
  repoKeys: ["pkg:github/acme/api"],
  model: {
    view: "container",
    nodes: [{ kind: "container", id: "container:api", label: "API", containerKind: "application" }],
    edges: [],
  },
  createdAt: "2026-11-20T10:00:00Z",
  updatedAt: "2026-11-20T10:00:00Z",
};

/** A fake Studio serving only the sketch endpoints. */
function mockStudio() {
  return Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/api/c4-sketches") {
        const repo = url.searchParams.get("repo");
        const sketches = [
          { id: "c4s-test", title: "Test sketch", repoKeys: SKETCH.repoKeys },
          { id: "c4s-other", title: "Other", repoKeys: ["pkg:github/acme/web"] },
        ].filter((sketch) => !repo || sketch.repoKeys.includes(repo));
        return Response.json({ ok: true, sketches });
      }
      if (url.pathname === "/api/c4-sketches/c4s-test") {
        return Response.json({ ok: true, sketch: SKETCH });
      }
      return Response.json({ ok: false, error: "Sketch not found" }, { status: 404 });
    },
  });
}

async function connect(loadView = async () => "<!doctype html><p>view</p>") {
  const studioServer = mockStudio();
  const studio = createStudioClient({ baseUrl: `http://127.0.0.1:${studioServer.port}` });
  const mcp = Bun.serve({ port: 0, fetch: createFetch(studio, loadView) });
  const client = new Client({ name: "studio-mcp-apps-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcp.port}/mcp`)));
  return {
    client,
    async close() {
      await client.close();
      mcp.stop(true);
      studioServer.stop(true);
    },
  };
}

describe("studio-mcp apps", () => {
  test("get_c4_sketch points at a ui:// view and returns the sketch for model and view", async () => {
    const { client, close } = await connect();
    try {
      const { tools } = await client.listTools();
      const tool = tools.find((candidate) => candidate.name === "get_c4_sketch");
      expect((tool?._meta as { ui?: { resourceUri?: string } }).ui?.resourceUri).toBe(C4_SKETCH_VIEW_URI);

      const result = await client.callTool({ name: "get_c4_sketch", arguments: { sketchId: "c4s-test" } });
      expect(result.isError).not.toBe(true);
      expect(JSON.parse((result.content[0] as { text: string }).text).id).toBe("c4s-test");
      expect(result.structuredContent).toEqual({ sketch: SKETCH });
    } finally {
      await close();
    }
  });

  test("serves the view as an MCP Apps HTML resource", async () => {
    const { client, close } = await connect();
    try {
      const { resources } = await client.listResources();
      expect(resources.map((resource) => resource.uri)).toContain(C4_SKETCH_VIEW_URI);

      const read = await client.readResource({ uri: C4_SKETCH_VIEW_URI });
      expect(read.contents[0]).toMatchObject({
        uri: C4_SKETCH_VIEW_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: "<!doctype html><p>view</p>",
      });
    } finally {
      await close();
    }
  });

  test("an unknown sketch is a tool error, not a crash", async () => {
    const { client, close } = await connect();
    try {
      const result = await client.callTool({ name: "get_c4_sketch", arguments: { sketchId: "c4s-missing" } });
      expect(result.isError).toBe(true);
      expect((result.content[0] as { text: string }).text).toContain("404");
    } finally {
      await close();
    }
  });

  test("the agent's container command reaches a view that was already open", async () => {
    const { client, close } = await connect();
    try {
      const { tools } = await client.listTools();
      const poll = tools.find((candidate) => candidate.name === "poll_c4_sketch_view");
      expect((poll?._meta as { ui?: { visibility?: string[] } }).ui?.visibility).toEqual(["app"]);

      const call = (name: string, args: Record<string, unknown>) =>
        client.callTool({ name, arguments: args });
      // A view opens: it learns where the queue stands and replays nothing.
      const opened = await call("poll_c4_sketch_view", { sketchId: "c4s-test" });
      const { latest } = opened.structuredContent as { latest: number };
      expect(opened.structuredContent).toEqual({ latest, commands: [] });

      const asked = await call("open_c4_sketch_containers", {
        sketchId: "c4s-test",
        containerIds: ["container:api"],
      });
      expect(asked.isError).not.toBe(true);

      const next = await call("poll_c4_sketch_view", { sketchId: "c4s-test", after: latest });
      expect(next.structuredContent).toEqual({
        latest: latest + 1,
        commands: [{ seq: latest + 1, type: "open-containers", containerIds: ["container:api"] }],
      });
      const idle = await call("poll_c4_sketch_view", { sketchId: "c4s-test", after: latest + 1 });
      expect((idle.structuredContent as { commands: unknown[] }).commands).toEqual([]);
    } finally {
      await close();
    }
  });

  test("an unknown container is refused and queues nothing", async () => {
    const { client, close } = await connect();
    try {
      const before = await client.callTool({ name: "poll_c4_sketch_view", arguments: { sketchId: "c4s-test" } });
      const refused = await client.callTool({
        name: "open_c4_sketch_containers",
        arguments: { sketchId: "c4s-test", containerIds: ["container:nope"] },
      });
      expect(refused.isError).toBe(true);
      expect((refused.content[0] as { text: string }).text).toContain("container:api");
      const after = await client.callTool({ name: "poll_c4_sketch_view", arguments: { sketchId: "c4s-test" } });
      expect(after.structuredContent).toEqual(before.structuredContent);
    } finally {
      await close();
    }
  });

  test("list_c4_sketches filters by repo and title", async () => {
    const { client, close } = await connect();
    try {
      const byRepo = await client.callTool({
        name: "list_c4_sketches",
        arguments: { repo: "pkg:github/acme/web" },
      });
      expect(JSON.parse((byRepo.content[0] as { text: string }).text).sketches.map((s: { id: string }) => s.id)).toEqual(["c4s-other"]);

      const byTitle = await client.callTool({ name: "list_c4_sketches", arguments: { query: "test" } });
      expect(JSON.parse((byTitle.content[0] as { text: string }).text).total).toBe(1);
    } finally {
      await close();
    }
  });
});
