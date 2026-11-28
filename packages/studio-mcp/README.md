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
| `create_proposal` | **write (pending)** | typed changes + rationale; a human accepts in Studio |
| `contextualize-pr` prompt | — | workflow: PR detail → model → small proposals |

The only write is `create_proposal`, and it leaves a **pending** proposal. The accepted model is never edited directly.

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
