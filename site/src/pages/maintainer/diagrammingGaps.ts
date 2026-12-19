/**
 * Common diagramming gaps — a living list of modeling situations the current
 * vocabulary does not express cleanly, each pointing at the richer diagramming
 * primitive it would need.
 *
 * Kept as plain data (not JSX) on purpose: this module is the durable list an
 * agent can read, and the Diagramming gaps page is one renderer of it.
 */

export type GapStatus = 'covered' | 'partial' | 'open'

export type DiagrammingGap = {
  id: string
  title: string
  /** How it surfaces in a model or an audit. */
  symptom: string
  /** Why the current vocabulary cannot express it cleanly. */
  why: string
  /** How it is handled today. */
  today: string
  /** The richer diagramming primitive this points to. */
  pointsTo: string
  status: GapStatus
  example?: string
}

export const DIAGRAMMING_GAPS: DiagrammingGap[] = [
  {
    id: 'store-behind-accessor',
    title: 'A store behind an accessor (encapsulated state)',
    symptom:
      'A component claims `construct: store`, but its `symbol` resolves to an accessor function (e.g. `getMaintainerProbeRegistry()`); the source declares a `function` and the audit reports a construct mismatch.',
    why:
      'The retained state is a Map created inside a factory and reached only through the accessor. There is no module-level state declaration to anchor to, so the only addressable symbol is the function that mediates it.',
    today:
      'The inferred construct is the declaration’s syntax, which cannot say `store`. An accepted, agent-confirmed construct augmentation confirms `store` when the syntax disagrees.',
    pointsTo:
      'A store anchored to a state location (not a declaration), with the accessor modeled as a separate node joined by `reads` / `writes`.',
    status: 'partial',
    example: `// maintainer-probe.ts
const shared = createMaintainerProbeRegistry()  // ← the state (closure-scoped)
export function getMaintainerProbeRegistry() {  // ← the symbol the model names
  return shared
}`,
  },
  {
    id: 'store-value-type',
    title: 'A store’s value type has nowhere to live',
    symptom:
      'A store holds values of a declared type (`OpencodeLiveFeedState`), but the model can only type its `properties[]`, not the store itself.',
    why:
      '`SubsystemStoreDeclaration` carried `storage` + `properties` with no store-level value type. When the state is one anonymous Map, there was no named property to hang the type on.',
    today:
      '`declaration.valueType` (+ `valueTypeRef`) ships, and the declaration panel renders it. An audit gap (`store_type_undeclared`) flags an in-memory store that declares no type, and the construct-verifier authors it. Still open: whether the type is *true* — property types are compared nowhere.',
    pointsTo:
      'A properties/value-type check lane — the type the source annotates first, an accepted augmentation as the fallback — so a declared type is verified, not just recorded.',
    status: 'partial',
    example: `const feeds = new Map<string, OpencodeLiveFeedState>()
//          └──────── the store's value type ───────┘
// → declaration.valueType, rendered in the click panel`,
  },
  {
    id: 'syntax-vocabulary',
    title: 'Syntax has no vocabulary for store / custom_entity',
    symptom:
      'The parse returns `function`, `unknown`, or `module` for nodes the model calls `store` or `custom_entity`.',
    why:
      'A declaration parses as `class | function | method | type | module | unknown`. Retained state and authored actors (Person / agent / queue) are outside that set: a `const` holding state is `unknown`, and an accessor is a `function`.',
    today:
      'Inference is treated as a hint; agent-confirmed augmentations override both silence and disagreement.',
    pointsTo:
      'Either extraction that surfaces state locations, or accepting these as authored constructs whose confirmation is agent-side.',
    status: 'partial',
  },
  {
    id: 'store-two-nodes',
    title: 'A class-mediated store is two nodes, not one',
    symptom:
      'One node claims `store` while the methods that manage it live on the same class — but the honest model is a store node and a class node.',
    why:
      'The taxonomy says a store is state-only; a class that manages access is a SEPARATE node joined by `reads` / `writes`. Nothing draws or verifies that pair yet.',
    today: 'Usually authored as a single node; the mediator stays implicit.',
    pointsTo:
      'Explicit store ↔ accessor / manager pairing, drawn and verifiable as a pair.',
    status: 'open',
  },
  {
    id: 'closure-local-anchor',
    title: 'State declared inside a closure',
    symptom:
      'A component anchored at a closure-local symbol, such as a `const` inside a factory, used to fail as symbol_unmatched, so no construct check ran.',
    why:
      'Anchoring once went through a code graph that had no node for a `const` inside a function. The audit now parses the file itself, where that declaration is found.',
    today:
      'The symbol anchors exactly, by its own name or qualified by the enclosing function (`createRegistry.entries`). Its construct parses as `unknown`, so it shows as a construct-unclassified gap that an accepted augmentation confirms.',
    pointsTo:
      'Nothing further for anchoring. Confirming the construct is the same augmentation step as any other store.',
    status: 'covered',
  },
]
