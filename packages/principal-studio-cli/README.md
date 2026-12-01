# @principal-ai/principal-studio-cli

CLI for **Subsystem Models**, **Subsystems Studio**, tours, and agent sessions.

## Install

```bash
npm install -g @principal-ai/principal-studio-cli
```

Or via npx:

```bash
npx @principal-ai/principal-studio-cli --help
```

Bin name: `principal-ai`.

## Commands

| Command | Purpose |
|---|---|
| `subsystem-model` | Create / open / list / get / audit / maintain / propose / accept / reject |
| `open-studio` | Launch or focus Subsystems Studio |
| `tour` | Author / validate / analyze / open introduction tours |
| `topic` | Open a topic in the desktop app, or share one as an expiring browser link (`topic share <id> [--org <org>]`, `topic shared`; also shares the subsystem models and C4 sketches the topic references unless `--no-references`; private testing, needs a listed GitHub login) |
| `c4-sketch` | Share a C4 sketch as an expiring link, or read sketches shared with your GitHub organizations (`share`, `shared`, `unshare`) |
| `opencode` | OpenCode session helpers |
| `agent-sessions` / `agent-session` | Agent session views |

Legacy observability-canvas / `.principal-views` / OTEL validate commands were removed from this package.
