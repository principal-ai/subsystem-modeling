/**
 * The C4 sketch view: the same `C4SketchView` Studio renders, mounted inside an
 * MCP Apps host. The host delivers the `get_c4_sketch` result over postMessage;
 * this file only maps it (and the host's light/dark theme) onto the component.
 *
 * Built into one self-contained HTML file by `scripts/build-ui.ts`.
 */
// Imported as text and injected below so the bundle stays a single script.
import xyflowStyles from "@xyflow/react/dist/style.css" with { type: "text" };

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { App } from "@modelcontextprotocol/ext-apps";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import {
  ThemeProvider,
  iceTangerineTheme,
  slateNeonTheme,
} from "@principal-ade/industry-theme";
// Deep imports: the package barrel also pulls in the code viewer, Prettier and
// Shiki, which this view never renders and which quadruple the bundle.
import { C4SketchView } from "@principal-ai/subsystems-react/dist/subsystem/C4SketchView.js";
import type { C4Sketch } from "@principal-ai/subsystems-react/dist/subsystem/c4Sketch.js";
import type { ViewCommand } from "../src/apps";

/** Inline height; fullscreen fills the viewport instead. */
const INLINE_HEIGHT = 640;

/** How often an open view asks the server for agent commands. */
const POLL_MS = 1000;

type ViewState =
  | { kind: "waiting" }
  | { kind: "error"; message: string }
  | { kind: "sketch"; sketch: C4Sketch };

function isSketch(value: unknown): value is C4Sketch {
  const model = (value as C4Sketch | undefined)?.model;
  return Boolean(model) && Array.isArray(model!.nodes) && Array.isArray(model!.edges);
}

function SketchApp() {
  const [state, setState] = useState<ViewState>({ kind: "waiting" });
  const [dark, setDark] = useState(
    () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true,
  );
  const [fullscreen, setFullscreen] = useState(false);
  // Undefined until the agent sets them: the view owns its open containers.
  const [openContainerIds, setOpenContainerIds] = useState<string[] | undefined>(undefined);

  const { app, error } = useApp({
    appInfo: { name: "studio-c4-sketch", version: "0.1.0" },
    capabilities: {},
    // Handlers must be attached before the handshake, or an early result is missed.
    onAppCreated: (created: App) => {
      created.addEventListener("toolresult", (result) => {
        const sketch = (result.structuredContent as { sketch?: unknown } | undefined)?.sketch;
        if (result.isError || !isSketch(sketch)) {
          const first = result.content?.find((block) => block.type === "text");
          setState({
            kind: "error",
            message: first?.type === "text" ? first.text : "The tool returned no sketch.",
          });
          return;
        }
        setOpenContainerIds(undefined);
        setState({ kind: "sketch", sketch });
      });
      created.addEventListener("toolcancelled", () => {
        setState({ kind: "error", message: "The request was cancelled." });
      });
      created.addEventListener("hostcontextchanged", (context) => {
        if (context.theme) setDark(context.theme === "dark");
        if (context.displayMode) setFullscreen(context.displayMode === "fullscreen");
      });
    },
  });

  // The initial context arrives with the handshake, not as a change event.
  useEffect(() => {
    const context = app?.getHostContext();
    if (context?.theme) setDark(context.theme === "dark");
    if (context?.displayMode) setFullscreen(context.displayMode === "fullscreen");
  }, [app]);

  // The agent cannot call into a view the host has already drawn, so the view
  // asks the server what the agent has queued for this sketch since it opened.
  const sketchId = state.kind === "sketch" ? state.sketch.id : null;
  const polling = useRef(false);
  useEffect(() => {
    if (!app || !sketchId || !app.getHostCapabilities()?.serverTools) return;
    let cursor: number | undefined;
    let stopped = false;
    const poll = async () => {
      if (polling.current) return;
      polling.current = true;
      try {
        const result = await app.callServerTool({
          name: "poll_c4_sketch_view",
          arguments: cursor === undefined ? { sketchId } : { sketchId, after: cursor },
        });
        const polled = result.structuredContent as { latest?: number; commands?: ViewCommand[] } | undefined;
        if (stopped || result.isError || typeof polled?.latest !== "number") return;
        cursor = polled.latest;
        for (const command of polled.commands ?? []) {
          if (command.type === "open-containers") setOpenContainerIds(command.containerIds);
        }
      } catch {
        // The host refused or the server is away; the next tick tries again.
      } finally {
        polling.current = false;
      }
    };
    void poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [app, sketchId]);

  const theme = dark ? slateNeonTheme : iceTangerineTheme;

  useEffect(() => {
    document.body.style.background = theme.colors.background;
    document.body.style.color = theme.colors.text;
    document.body.style.fontFamily = theme.fonts.body;
  }, [theme]);

  const message =
    error?.message ??
    (state.kind === "error" ? state.message : state.kind === "waiting" ? "Loading sketch…" : null);

  return (
    <ThemeProvider theme={theme}>
      <div
        style={{
          height: fullscreen ? "100vh" : INLINE_HEIGHT,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {state.kind === "sketch" && !error ? (
          <C4SketchView
            key={state.sketch.id}
            sketch={state.sketch}
            openContainerIds={openContainerIds}
            onOpenContainerIdsChange={setOpenContainerIds}
            style={{ flex: 1, minHeight: 0 }}
          />
        ) : (
          <div style={{ margin: "auto", padding: 24, opacity: 0.75, fontSize: 14 }}>{message}</div>
        )}
      </div>
    </ThemeProvider>
  );
}

const style = document.createElement("style");
style.textContent = `html,body{margin:0;padding:0}*{box-sizing:border-box}\n${xyflowStyles}`;
document.head.appendChild(style);

createRoot(document.getElementById("root")!).render(<SketchApp />);
