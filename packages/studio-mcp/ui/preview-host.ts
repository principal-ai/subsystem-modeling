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
  {},
  { hostContext: { theme, displayMode: "inline" } },
);
bridge.oninitialized = () => {
  void bridge.sendToolInput({ arguments: { sketchId } });
  void bridge.sendToolResult(result);
};
bridge.onsizechange = ({ height }) => {
  if (height) iframe.style.height = `${height}px`;
};

// Listen before the view loads, so its handshake is not missed.
await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
// Hosts receive the view as HTML text from resources/read, not as a URL.
iframe.srcdoc = await (await fetch("/view")).text();
