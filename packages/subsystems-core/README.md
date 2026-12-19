# @principal-ai/subsystems-core

Subsystem model types/schema and agent-session tooling for Principal AI.

## Entry points

| Import | Use |
|---|---|
| `@principal-ai/subsystems-core` | Browser-safe subsystem model/topic types, reference links + `isSubsystemModelDocument` |
| `@principal-ai/subsystems-core/node` | OpenCode store, agent-session list/fetch/normalize, topic store, fixtures |
| `@principal-ai/subsystems-core/pipeline` | Bun-safe session normalize/accumulate (no `better-sqlite3`) |
| `@principal-ai/subsystems-core/audit` | Node audit engine, component verifier (tree-sitter), Graphify ports, report types, local cache reader |
| `@principal-ai/subsystems-core/graphify` | Pure Graphify graph types + anchor/construct/signature resolution helpers |

`./audit` is the shared implementation behind both the `principal-ai
subsystem-model audit <id>` CLI command and Subsystems Studio. Hosts supply
adapters for the model store, Graphify transport, augmentations, C4 evidence,
source reads, report persistence, and commit provenance; the engine owns the
verification policy, report assembly, and fingerprint. `./graphify` and
`./audit`'s pure policy are browser-safe; `./audit` itself is Node-only
(`node:crypto`, `node:fs`, `web-tree-sitter`).

The Graphify dependency is a port, not a transport: `graphify-provider` defines
the contract, and `createLocalGraphifyAuditProvider` reads the same
`~/.principal/graphify-graphs` HEAD(+dirty) cache layout Studio writes. A host
can substitute a build-capable provider or a future MCP daemon without changing
the engine. Pure verdict/fix/verification rules stay browser-safe via
`./audit/pure` (re-exported from the main entry).

A graph is not required. When none is ready for a repository, the verifier
answers the same questions from the checkout (`audit/verify/source-*.ts`): a
tree-sitter parse of the claimed file gives the symbol's declaration, its kind,
its span and its annotated signature, and `git grep` finds a symbol whose file
has moved. A result checked this way carries `anchor.source: 'source'`. Only a
file with no grammar is left unchecked without a graph.

Studio and the CLI therefore run one audit implementation. Studio keeps its own
Graphify adapter (it can build caches); the CLI reads caches read-only and
reports missing checkouts/caches as explicit unavailable results.

## Schema

Portable document schema: `schemas/subsystem-model.schema.json`

## Topic references

`DraftTopic.references` attaches local topics, C4 sketches, and drawings by ID:

```ts
import {
  formatTopicReferenceLink,
  parseTopicReferenceLink,
  type TopicReference,
} from '@principal-ai/subsystems-core';

const reference: TopicReference = { kind: 'c4-sketch', sketchId: 'c4s-123-abc' };
formatTopicReferenceLink(reference); // principal://c4-sketch/c4s-123-abc
parseTopicReferenceLink('principal://topic/topic-123-abc');
// { kind: 'topic', topicId: 'topic-123-abc' }
parseTopicReferenceLink('principal://drawing/0b6f7c1e');
// { kind: 'drawing', drawingId: '0b6f7c1e' }
```

A drawing ID is the file name, without extension, of a `.excalidraw` file in the
host's drawings folder (the desktop app uses `~/.alexandria/drawings/`). Titles
come from the drawing file's `appState.name` and are resolved by the host.

Create/update accepts `references`; updates replace the whole array (`[]` clears
it). Existing topics may omit the field. References are directional and local-only.
Targets stay separate artifacts; deleting a target leaves a missing reference,
not a cascading deletion. Existing `subsystemModels` associations are unchanged.

Markdown links such as `[Architecture](principal://c4-sketch/c4s-123-abc)`,
`[Whiteboard](principal://drawing/0b6f7c1e)`, and
`[Related](principal://topic/topic-123-abc)` use the same target shapes but are
independent of attachments. Helpers only format/parse hrefs; hosts must allow the
`principal` protocol in Markdown sanitizers and handle resolution, navigation,
target validation, deduplication, and self-reference rejection. Sketch references
do not turn authored hypotheses into evidence.

## Installation

```bash
npm install @principal-ai/subsystems-core
# or
bun add @principal-ai/subsystems-core
```

Peer: `@principal-ai/agent-monitoring` (session pipeline / fixtures).

## License

Apache-2.0
