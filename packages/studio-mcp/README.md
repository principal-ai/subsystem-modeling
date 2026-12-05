# @principal-ai/studio-mcp

A small MCP server that exposes the HTTP API **Subsystems Studio already has** to an agent. It does not change Studio: merged PRs, subsystem models and proposals all come from the same endpoints the Merged PRs tab uses.

## Run locally

```sh
cd packages/studio-mcp
bun install
bun run dev            # http://127.0.0.1:3100/mcp
```

Environment:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3100` | Local MCP port (bound to `127.0.0.1` only) |
| `STUDIO_URL` | — | Full Studio base URL; overrides the port variable |
| `PRINCIPAL_STUDIO_HTTP_PORT` | `3045` | Studio's port (`3045` release, `3046` dev) |
| `STUDIO_TIMEOUT_MS` | `180000` | Per-request timeout; GitHub Search is rate-paced by Studio |

## Tools

| Tool | Reads / writes | Notes |
| --- | --- | --- |
| `list_models` | read | id, title, counts; optional title filter |
| `get_model` | read | full components, trails, declarations, PR associations |
| `list_repo_owners` | read | locally registered owners/repos Studio can see |
| `list_merged_prs` | read | merged PRs + existing model associations; defaults to last 7 days |
| `get_pr_detail` | read | changed files with additions/deletions, capped at 100 changes |
| `list_c4_sketches` | read | id, title, repo keys, counts; optional repo and title filters |
| `get_c4_sketch` | read | full sketch; also an interactive view in MCP Apps hosts (below) |
| `create_proposal` | **write (pending)** | typed changes + rationale; a human accepts in Studio |
| `contextualize-pr` prompt | — | workflow: PR detail → model → small proposals |

The only write is `create_proposal`, and it leaves a **pending** proposal. The accepted model is never edited directly.

## Views (MCP Apps)

`get_c4_sketch` carries `_meta.ui.resourceUri: ui://studio/c4-sketch.html`. A host that supports the MCP Apps extension (`io.modelcontextprotocol/ui`) fetches that resource and shows the sketch as the same canvas Studio draws, inline with the tool result. Other hosts ignore the metadata and read the sketch JSON from the tool's text content.

```sh
bun run build:ui       # ui/c4-sketch.tsx -> dist/c4-sketch.html (one self-contained file)
bun run preview:ui     # http://127.0.0.1:3101  (?sketch=<id>&theme=light)
```

- The view is built, not committed: run `build:ui` before `dev`, or reading the resource fails with a message saying so.
- `preview:ui` is a minimal host: it reads the view and the tool result from the real server over MCP and frames them the way a host does. It needs Studio running.
- The bundle is about 4.7 MB. Nearly all of it is ELK (layout) and `themed-markdown` (the notes overlay), both pulled in by `@principal-ai/subsystems-react`.
- The view makes no network requests, so it declares no CSP domains.

## Connect it to OpenBot

OpenBot must allow loopback MCP servers (development only):

```sh
# in OpenBot's .env
OPENBOT_ALLOW_LOOPBACK_MCP=1
```

Restart OpenBot, then in the app: **Connections → Add server** with `http://127.0.0.1:3100/mcp`, and grant the app to a Bot. Ask the Bot to contextualize one merged PR against one model, then accept or reject the proposals in Studio.

## Verify

```sh
bun run typecheck
bun test          # starts a mock Studio + real MCP client
npx @modelcontextprotocol/inspector --cli --transport http \
  --server-url http://127.0.0.1:3100/mcp --method tools/list
```
