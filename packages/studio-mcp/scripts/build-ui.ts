/**
 * Builds each MCP Apps view in `ui/` into one self-contained HTML file in
 * `dist/`. A view is served as a single `ui://` resource and runs in a
 * sandboxed iframe with no network access, so its script and styles are inlined.
 */
import { mkdir } from "node:fs/promises";

const VIEWS = [{ entry: "ui/c4-sketch.tsx", out: "c4-sketch.html", title: "C4 sketch" }];

const root = new URL("../", import.meta.url).pathname;
await mkdir(`${root}dist`, { recursive: true });

for (const view of VIEWS) {
  const result = await Bun.build({
    entrypoints: [`${root}${view.entry}`],
    target: "browser",
    format: "esm",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  const scripts = result.outputs.filter((output) => output.kind === "entry-point");
  // Stylesheets that dependencies import are emitted beside the script.
  const styles = result.outputs.filter((output) => output.path.endsWith(".css"));
  const extras = result.outputs.filter(
    (output) => output.kind !== "entry-point" && !output.path.endsWith(".css"),
  );
  if (scripts.length !== 1 || extras.length > 0) {
    console.error(
      `[build-ui] ${view.entry}: expected one script, got`,
      result.outputs.map((output) => `${output.kind}:${output.path}`),
    );
    process.exit(1);
  }
  // A literal "</script" inside the bundle would end the inline script early.
  const js = (await scripts[0]!.text()).replace(/<\/script/gi, "<\\/script");
  const css = (await Promise.all(styles.map((output) => output.text())))
    .join("\n")
    .replace(/<\/style/gi, "<\\/style");
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${view.title}</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script type="module">${js}</script>
</body>
</html>
`;
  await Bun.write(`${root}dist/${view.out}`, html);
  console.error(`[build-ui] dist/${view.out} ${(html.length / 1024).toFixed(0)} kB`);
}
