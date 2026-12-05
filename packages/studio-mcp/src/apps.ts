/**
 * MCP Apps: tools whose result a supporting host renders as an interactive
 * view (the `io.modelcontextprotocol/ui` extension).
 *
 * The view is one self-contained HTML file built by `bun run build:ui` from
 * `ui/`, served here as a `ui://` resource. Hosts without the extension ignore
 * the UI metadata and read the tool's text content as usual.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import type { StudioClient } from "./studio";

export const C4_SKETCH_VIEW_URI = "ui://studio/c4-sketch.html";

/** Reads a built view by file name. Swappable so a Worker can bundle the HTML instead. */
export type ViewLoader = (file: string) => Promise<string>;

const cache = new Map<string, string>();

export const loadBuiltView: ViewLoader = async (file) => {
  const cached = cache.get(file);
  if (cached) return cached;
  const built = Bun.file(new URL(`../dist/${file}`, import.meta.url));
  if (!(await built.exists())) {
    throw new Error(
      `The ${file} view is not built. Run \`bun run build:ui\` in packages/studio-mcp.`,
    );
  }
  const html = await built.text();
  cache.set(file, html);
  return html;
};

export function registerApps(
  server: McpServer,
  studio: StudioClient,
  loadView: ViewLoader = loadBuiltView,
): void {
  registerAppResource(
    server,
    "C4 sketch view",
    C4_SKETCH_VIEW_URI,
    { description: "Interactive canvas for one authored C4 sketch." },
    async () => ({
      contents: [
        {
          uri: C4_SKETCH_VIEW_URI,
          mimeType: RESOURCE_MIME_TYPE,
          // Self-contained: no network access, so no CSP domains are declared.
          text: await loadView("c4-sketch.html"),
        },
      ],
    }),
  );

  registerAppTool(
    server,
    "get_c4_sketch",
    {
      title: "Get C4 sketch",
      description:
        "Read one authored C4 sketch: containers, components, external systems, people and edges. A sketch is an unverified architecture hypothesis, not evidence. Hosts that support MCP Apps also show it as an interactive canvas.",
      inputSchema: z.object({
        sketchId: z.string().min(1).describe("Studio sketch id (c4s-...)."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: C4_SKETCH_VIEW_URI } },
    },
    async ({ sketchId }) => {
      const { sketch } = await studio.getC4Sketch(sketchId);
      return {
        // Text for the model (and for hosts with no view); the same sketch,
        // structured, for the view.
        content: [{ type: "text" as const, text: JSON.stringify(sketch, null, 2) }],
        structuredContent: { sketch },
      };
    },
  );
}
