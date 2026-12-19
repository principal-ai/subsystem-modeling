# @principal-ai/subsystems-react

React UI for **Subsystem Models**: component graphs, Pierre code views, graphify helpers, and session-event feeds used by Subsystems Studio.

## Install

```bash
npm install @principal-ai/subsystems-react
```

Peer dependency: `@principal-ai/subsystems-core` (>= 0.29.0), plus React 18/19.

## Main exports

- `SubsystemComponentGraph` — interactive subsystem model graph
- Pierre wrappers — `PierreFileView`, `PierreSnippetView`, `PierreTrailCodeView`
- Declaration types — `GraphifyComponentDetail` and its parts, the shapes a model stores for a component's declaration (the name is historical; nothing here reads a Graphify graph)
- `SessionEventFeed` / `SessionEventFeedGrouped` — agent session event feeds
- ELK layout helpers — `computeElkLayout`, `useElkLayout`
