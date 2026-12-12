/**
 * Browser half of `bun run preview:ui`: a minimal MCP Apps host. It frames the
 * view the way a real host does (sandboxed iframe, postMessage bridge) and
 * hands it the tool result the preview server fetched over MCP.
 */
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "light" ? "light" : "dark";
const iframe = document.querySelector("iframe")!;
const status = document.querySelector("#status")!;

const response = await fetch(`/result${location.search}`);
const { sketchId, result } = await response.json();
status.textContent = `get_c4_sketch { sketchId: "${sketchId}" } · ${theme}`;

const bridge = new AppBridge(
  null,
  { name: "studio-mcp-preview", version: "0.1.0" },
  { serverTools: {} },
  { hostContext: { theme, displayMode: "inline" } },
);
bridge.oninitialized = () => {
  void bridge.sendToolInput({ arguments: { sketchId } });
  void bridge.sendToolResult(result);
  offerAgentCalls();
};

/** Calls a tool on the real MCP server, through the preview server's client. */
async function callServer(params: { name: string; arguments?: Record<string, unknown> }) {
  const called = await fetch("/call", { method: "POST", body: JSON.stringify(params) });
  return called.json();
}
// The view's own calls to the server (its command poll) go the same way.
bridge.oncalltool = (params) => callServer(params);

/** Buttons that call `open_c4_sketch_containers`, as the agent in a real host would. */
function offerAgentCalls() {
  const nodes: Array<{ id: string; kind: string }> = result.structuredContent?.sketch?.model?.nodes ?? [];
  const containers = nodes.filter((node) => node.kind === "container").map((node) => node.id);
  const calls: Array<[string, string[]]> = [
    ["open all", containers],
    ["open first", containers.slice(0, 1)],
    ["close all", []],
    ["unknown id", ["no-such-container"]],
  ];
  const output = document.querySelector("#tool-output")!;
  for (const [label, containerIds] of calls) {
    const button = document.createElement("button");
    button.textContent = label;
    button.onclick = async () => {
      const called = await callServer({
        name: "open_c4_sketch_containers",
        arguments: { sketchId, containerIds },
      });
      output.textContent = `${called.isError ? "error: " : ""}${called.content?.[0]?.text ?? ""}`;
    };
    document.querySelector("#tools")!.append(button);
  }
}

// Listen before the view loads, so its handshake is not missed.
await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
// Hosts receive the view as HTML text from resources/read, not as a URL.
iframe.srcdoc = await (await fetch("/view")).text();
