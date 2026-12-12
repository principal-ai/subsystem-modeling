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

/** Something the agent asked every open view of one sketch to do. */
export interface ViewCommand {
  seq: number;
  type: "open-containers";
  containerIds: string[];
}

const COMMANDS_KEPT = 50;

/**
 * Commands waiting for open views, per sketch. A host gives the agent no way to
 * call into a view it has already drawn, so the agent's tool leaves a command
 * here and each open view collects it with `poll_c4_sketch_view`. In memory
 * only: a view that opens later starts from the latest `seq`, not from history.
 */
const viewCommands = new Map<string, { latest: number; commands: ViewCommand[] }>();

function queueViewCommand(sketchId: string, command: Omit<ViewCommand, "seq">): ViewCommand {
  const queue = viewCommands.get(sketchId) ?? { latest: 0, commands: [] };
  const queued = { ...command, seq: queue.latest + 1 };
  queue.latest = queued.seq;
  queue.commands = [...queue.commands, queued].slice(-COMMANDS_KEPT);
  viewCommands.set(sketchId, queue);
  return queued;
}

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

  server.registerTool(
    "open_c4_sketch_containers",
    {
      title: "Open containers in a shown C4 sketch",
      description:
        "Expands the given containers in a C4 sketch view that get_c4_sketch has already shown, so the user sees the components inside them without a new view being drawn. Pass an empty list to collapse them all. Open views update within about a second.",
      inputSchema: z.object({
        sketchId: z.string().min(1).describe("Studio sketch id (c4s-...)."),
        containerIds: z.array(z.string()).describe("Ids of the containers to show expanded."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ sketchId, containerIds }) => {
      const { sketch } = await studio.getC4Sketch(sketchId);
      const containers = (sketch.model.nodes as Array<{ id: string; kind?: string }>)
        .filter((node) => node.kind === "container")
        .map((node) => node.id);
      const unknown = containerIds.filter((id) => !containers.includes(id));
      if (unknown.length > 0) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Not a container in this sketch: ${unknown.join(", ")}. Containers: ${containers.join(", ")}`,
            },
          ],
        };
      }
      queueViewCommand(sketchId, { type: "open-containers", containerIds });
      return {
        content: [
          {
            type: "text" as const,
            text: containerIds.length
              ? `Asked open views of this sketch to expand ${containerIds.join(", ")}.`
              : "Asked open views of this sketch to collapse every container.",
          },
        ],
      };
    },
  );

  registerAppTool(
    server,
    "poll_c4_sketch_view",
    {
      title: "Poll C4 sketch view commands",
      description:
        "For the C4 sketch view only: the commands queued for a sketch since `after`. Without `after` it returns only the latest sequence number, which is where a newly opened view starts.",
      inputSchema: z.object({
        sketchId: z.string().min(1),
        after: z.number().int().min(0).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      // Hidden from the model: only the view calls it.
      _meta: { ui: { resourceUri: C4_SKETCH_VIEW_URI, visibility: ["app"] } },
    },
    async ({ sketchId, after }) => {
      const queue = viewCommands.get(sketchId);
      const latest = queue?.latest ?? 0;
      const commands =
        after === undefined ? [] : (queue?.commands ?? []).filter((command) => command.seq > after);
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ latest, commands }) }],
        structuredContent: { latest, commands },
      };
    },
  );
}
