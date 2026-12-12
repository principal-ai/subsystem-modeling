/**
 * Subsystem component-graph data model + converters.
 *
 * A subsystem snapshot (see the "Subsystem artifact: facets" topic) is captured
 * as component nodes (construct-tagged source units), file refs, integration edges,
 * and entry points. This module defines the minimal document shape for the
 * *graph* facet and converts it to React Flow nodes/edges — packages render as
 * subgraphs, only cross-package edges leave the box, and shared seams
 * (registries/barrels/facades) are edge targets, never member nodes.
 *
 * Document types come from `@principal-ai/subsystems-core` (the portable
 * standard's home); react layers display concerns (edges, regions, layout)
 * on top.
 */

import type { SubsystemProposalAction } from '@principal-ai/subsystems-core';
import type { Edge, MarkerType, Node } from '@xyflow/react';
import { computeElkLayout, calculatePathLength } from '../utils/elkLayout';
import { EDGE_LABEL_SIDE_PADDING, EDGE_ARROW_INSET } from '../utils/edgeLabel';
import type { GraphifyComponentDetail } from '../graphify';
import type {
  SubsystemConstructDeclaration,
} from '@principal-ai/subsystems-core';
import { externalResourceView } from './externalResource';
import { purlOwnerName, purlRepoKey } from './paths';
import { technologyBrand } from './techIcons/brands';
import { NODE_H, NODE_W, OPEN_HEADER_PAD, OPEN_SIDE_PAD } from './containerMetrics';

/**
 * Structured declaration shape — the document's own contract, re-exported from
 * `@principal-ai/subsystems-core`.
 *
 * This used to alias Graphify's `GraphifyComponentDetail`, but the two are not
 * the same thing: a graphify detail is an extraction result and carries
 * call-graph buckets (`callers`/`callees`, class `references` +
 * `instantiations`, type `usedBy` + `implementors`), while a model declaration
 * does not. Aliasing them made react's `SubsystemComponent.declaration` accept
 * fields core never produces, so a core document stopped being assignable to a
 * react component. Importing core's type keeps the two structurally identical
 * by construction instead of by hand-mirroring.
 *
 * `GraphifyComponentDetail` remains the shape of an augmentation / inspection
 * payload — see `declarationFromAugmentation`.
 */
export type { SubsystemConstructDeclaration } from '@principal-ai/subsystems-core';

/**
 * Either declaration contract: a model document's own, or a graphify detail
 * (which an accepted signature augmentation produces). Badge/label helpers and
 * the declaration renderers read only fields the two share, so they accept
 * either. `SubsystemComponent.declaration` is always the document shape — this
 * union exists for code that also handles augmentation-derived declarations.
 */
export type AnyComponentDetail =
  | SubsystemConstructDeclaration
  | GraphifyComponentDetail;

/** One declared parameter in an agent-extracted (augmented) signature. */
export interface SubsystemSignatureParameter {
  /** Parameter name when the language declares one. */
  name?: string;
  /** Declared type as written in source (empty string when untyped). */
  type: string;
  /** True for optional parameters (`?`, defaulted, rest, …). */
  optional?: boolean;
}

/**
 * Language-agnostic declared signature extracted by an agent from source and
 * accepted as a graphify augmentation. Confirms a function/method when Graphify
 * has no usable signature edges. Distinct from `declaration` (the model's own
 * structured shape) and from a graphify-derived signature.
 */
export interface SubsystemSignatureClaim {
  parameters: SubsystemSignatureParameter[];
  returnType?: string;
}

/**
 * Document vocabulary — imported from `@principal-ai/subsystems-core`, the
 * portable standard's home. This package used to define a parallel copy
 * ("self-contained until promoted"); core owns the types now, so react
 * re-exports them by construction instead of hand-mirroring.
 */
import type {
  SubsystemModelDocument,
  SubsystemTrail,
  SubsystemTrailStep,
  SubsystemComponentRole,
  SubsystemTrailMechanism,
  SubsystemEdgeMechanism,
  SubsystemConstruct as SubsystemComponentConstruct,
  SubsystemComponent as CoreSubsystemComponent,
} from '@principal-ai/subsystems-core';
import {
  getSubsystemProcessRegions as coreGetSubsystemProcessRegions,
  getSubsystemModuleRegions as coreGetSubsystemModuleRegions,
} from '@principal-ai/subsystems-core';

export type {
  SubsystemModelDocument,
  SubsystemTrail,
  SubsystemTrailStep,
  SubsystemSiteConstruct,
  SubsystemTargetConstruct,
  SubsystemComponentRole,
  SubsystemFramework,
  SubsystemStereotype,
  SubsystemEntityKind,
  SubsystemTrailMechanism,
  SubsystemEdgeMechanism,
  SubsystemDeclToken,
  SubsystemDeclTokenKind,
  SubsystemDeclarationProvenance,
} from '@principal-ai/subsystems-core';
export type { SubsystemComponentConstruct };
/**
 * A component node — the named unit, construct-tagged; `file` is its location.
 * Core's portable shape plus the one field a model document never carries:
 * `signatureAugmentation` is host-enrichment (populated when serving an
 * enriched graph), never persisted.
 */
export interface SubsystemComponent extends CoreSubsystemComponent {
  /**
   * Accepted agent-extracted signature (from the graphify augmentation store)
   * confirming this function/method when Graphify has no usable signature
   * edges. Populated by the host when serving an enriched graph — never
   * persisted in the model document. Rendered as the declaration when the
   * component has no own `declaration`; no marker distinguishes the source.
   */
  signatureAugmentation?: SubsystemSignatureClaim;
}

/** Which edge source the canvas draws. The two sources are disjoint; a view
 * shows only edges (and their labels) from the selected source.
 * - `graphify`: only graphify-native static edges (`imports`, `contains`, …)
 * - `trails`: only trail step edges (`calls`, `feeds`, …)
 */
export type SubsystemEdgeView = 'graphify' | 'trails';

/**
 * Flow direction of the layered layout.
 *
 * - `horizontal`: layers run left-to-right (ELK `RIGHT`)
 * - `vertical`: layers run top-to-bottom (ELK `DOWN`)
 *
 * Edge-less containment graphs (pure module/process frames) keep their
 * existing DOWN + grid treatment in either mode — there is no flow to orient.
 */
export type SubsystemLayoutDirection = 'horizontal' | 'vertical';

/**
 * Where a display edge came from.
 *
 * - `subsystem` (default): a trail step mechanism verb, colored from
 *   `MECHANISM_COLOR`.
 * - `graphify`: a raw relation read off graphify's static symbol graph
 *   (`imports`, `contains`, `re_exports`, …). These are DERIVED, never authored,
 *   and are colored from `GRAPHIFY_RELATION_COLOR` so a reader can tell a
 *   graphify fact apart from a subsystem claim at a glance.
 */
export type SubsystemEdgeProvenance = 'subsystem' | 'graphify';

/**
 * A graphify-native topology edge — a raw graphify relation that has no
 * subsystem mechanism equivalent.
 *
 * Derived from a graphify run and carry graphify's own (open) verb set. They
 * are a display input only — never written back into a `SubsystemModelDocument`.
 */
export interface SubsystemGraphifyRelation {
  id: string;
  /** Source component alias. */
  from: string;
  /** Target component alias. */
  to: string;
  /** Raw graphify relation verb (e.g. `imports`, `contains`, `re_exports`). */
  relation: string;
  /** Concrete file/symbol refs backing the relation. */
  refs?: string[];
  /**
   * 1-based source line of the relation site. Optional — available on
   * `calls`/`references`-style edges; used to order a symbol-focused view's
   * callees by call site when a host opts into line-ordered layering.
   */
  line?: number;
  /** graphify's provenance tag (`EXTRACTED` / `INFERRED` / `AMBIGUOUS`). */
  confidence?: string;
  /** Reference context on `references` edges (e.g. `return_type`, `field`). */
  context?: string;
}

/**
 * Derived / display graph edge used by renderers. Built from trail steps
 * (and graphify-native relations) — not authored as its own document field.
 * Richer than core's minimal edge: this is the canvas's drawing shape.
 */
export interface SubsystemComponentEdge {
  id: string;
  from: string; // component alias
  to: string; // component alias or external target label
  /**
   * The edge verb. For `provenance: 'subsystem'` (the default) this is a
   * `SubsystemTrailMechanism`; for `provenance: 'graphify'` it is the raw
   * graphify relation. Typed as `string` because the display edge is a derived
   * structure and graphify's verb set is open — the trail vocabulary
   * (`SubsystemTrailMechanism`) stays closed.
   */
  mechanism: string;
  /** Origin of the edge; absent means `'subsystem'`. */
  provenance?: SubsystemEdgeProvenance;
  /** Concrete file/symbol refs backing the edge (the seam). */
  refs?: string[];
  /**
   * 1-based source line of the RELATION SITE — where the edge's verb was
   * observed (e.g. a `calls` edge's call-site line inside the caller), NOT
   * where the target is declared.
   */
  line?: number;
  /** graphify's provenance tag (`EXTRACTED` / `INFERRED` / `AMBIGUOUS`). */
  confidence?: string;
  /** Reference context on `references` edges (e.g. `return_type`, `field`). */
  context?: string;
}

/** Stable id for a derived graph edge from a trail step. */
export function derivedGraphEdgeId(
  from: string,
  to: string,
  mechanism: string,
): string {
  return `${from}--${mechanism}-->${to}`;
}

/** React Flow / canvas edge id for a trail step. */
export function trailStepGraphEdgeId(
  step: Pick<SubsystemTrailStep, 'from' | 'to' | 'mechanism'>,
): string {
  return derivedGraphEdgeId(step.from, step.to, step.mechanism);
}

/**
 * Move one trail from `from` to `to`, returning a new array. Used by the
 * flows panel's drag-to-reorder: the array order is the trails' display
 * order, so a reorder is just an array splice. Out-of-range `from` returns a
 * shallow copy unchanged; `to` is clamped into range.
 */
export function reorderTrails(
  trails: readonly SubsystemTrail[],
  from: number,
  to: number,
): SubsystemTrail[] {
  const next = [...trails];
  if (!Number.isInteger(from) || from < 0 || from >= next.length) return next;
  const target = Math.max(0, Math.min(to, next.length - 1));
  if (target === from) return next;
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(target, 0, moved);
  return next;
}

/**
 * Final index for a drag-reorder given the insertion `boundary` (one of the
 * `n + 1` gaps between rows) and the dragged row's `from` index. Removing the
 * dragged row shifts every boundary after it down one, so a boundary past
 * `from` maps to `boundary - 1`. Feed the result to `reorderTrails` as
 * `to`; a result equal to `from` is a no-op.
 */
export function reorderTargetIndex(boundary: number, from: number): number {
  return boundary - (boundary > from ? 1 : 0);
}

export function deriveGraphEdges(doc: {
  trails?: readonly SubsystemTrail[];
  graphifyRelations?: readonly SubsystemGraphifyRelation[];
}): SubsystemComponentEdge[] {
  const byId = new Map<string, SubsystemComponentEdge>();
  for (const w of doc.trails ?? []) {
    for (const step of w.steps) {
      const id = derivedGraphEdgeId(step.from, step.to, step.mechanism);
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          from: step.from,
          to: step.to,
          mechanism: step.mechanism,
        });
      }
    }
  }
  for (const g of doc.graphifyRelations ?? []) {
    const id = g.id || derivedGraphEdgeId(g.from, g.to, g.relation);
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        from: g.from,
        to: g.to,
        mechanism: g.relation,
        provenance: 'graphify',
        refs: g.refs,
        line: g.line,
        confidence: g.confidence,
        context: g.context,
      });
    }
  }
  return [...byId.values()];
}

/**
 * True when the model has components but no graph structure at all: no
 * trail/graphify edges AND no boundary containment (`module` / `process`)
 * to frame. Those snapshots are a catalog of declarations, not a graph.
 *
 * A model that carries `module` / `process` membership still draws frames even
 * with zero edges — that is static topology, so it is not constructs-only.
 */
export function isConstructsOnlyModel(doc: {
  components: readonly { alias: string; module?: string; process?: string }[];
  trails?: readonly SubsystemTrail[];
  graphifyRelations?: readonly SubsystemGraphifyRelation[];
}): boolean {
  if (doc.components.length === 0) return false;
  const hasBoundary = doc.components.some(
    (c) => (c.module?.trim() ?? '') !== '' || (c.process?.trim() ?? '') !== '',
  );
  if (hasBoundary) return false;
  return deriveGraphEdges({
    trails: doc.trails,
    graphifyRelations: doc.graphifyRelations,
  }).length === 0;
}

/**
 * Derive a consistent display `name` from a code `symbol` + construct.
 *
 * `symbol` is the source of truth (fully-qualified code identity). The name
 * is the symbol itself:
 *  - class/type/function/...  symbol → symbol (e.g. `SessionReader`)
 *  - method                   `Owner.method` → last segment (e.g. `SessionReader.normalize` → `normalize`)
 *  - otherwise                no symbol → fall back to an existing name
 */
export function deriveNameFromSymbol(
  symbol: string | undefined,
  construct: SubsystemComponentConstruct,
  existingName?: string,
  _file?: string,
  stereotype?: string,
): string {
  let name: string | undefined;
  if (symbol && symbol.trim()) {
    name = symbol;
  }
  if (!name) name = existingName ?? 'untitled';

  // Decorations = what the drill-down shows. Executable constructs wear `()`;
  // brace-bodied constructs (interface, type_alias, enum) wear ` {}`. Classes
  // render bare — the construct badge already says "class". Framework
  // stereotypes (e.g. a React component) also render bare.
  // Everything else (class, store, external) renders bare.
  if (stereotype === 'component') {
    return name;
  }
  if ((construct === 'function' || construct === 'method') && !name.endsWith('()')) {
    name = `${name}()`;
  }
  if (
    (construct === 'interface' ||
      construct === 'type_alias' ||
      construct === 'enum') &&
    !name.endsWith('{}')
  ) {
    name = `${name} {}`;
  }
  return name;
}

const CONSTRUCT_PLURALS: Record<string, string> = {
  class: 'classes',
  function: 'functions',
  method: 'methods',
  interface: 'interfaces',
  type_alias: 'type aliases',
  enum: 'enums',
  store: 'stores',
  external: 'externals',
  custom_entity: 'custom entities',
};

/**
 * One-line summary of what a group of declarations contains, e.g.
 * `6 functions · 2 classes`. Used for aggregate frame boxes, which describe
 * their contents (constructs) rather than their container. Empty/blank
 * constructs are ignored. At most three groups; the rest folds into `+N more`.
 */
export function describeConstructBreakdown(constructs: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const raw of constructs) {
    const c = (raw ?? '').trim();
    if (!c) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const parts = ranked.slice(0, 3).map(([c, n]) => {
    if (n === 1) return `1 ${c}`;
    return `${n} ${CONSTRUCT_PLURALS[c] ?? `${c}s`}`;
  });
  if (ranked.length > 3) parts.push(`+${ranked.length - 3} more`);
  return parts.join(' · ') || 'empty';
}

/**
 * Human-readable purl identity — drops the `pkg:<type>/` scheme wrapper and
 * trailing version, keeping the package / owner-repo identity:
 *
 *   pkg:npm/@principal-ai/core         → `@principal-ai/core`
 *   pkg:github/principal-ai/my-repo    → `principal-ai/my-repo`
 *   pkg:npm/left-pad@1.3.0             → `left-pad`
 *   pkg:generic/local--Users-me-my-app → `Users-me-my-app (local)`
 *
 * Local purls encode the absolute path with dashes for slashes, which is not
 * losslessly decodable — shown as-is with a `(local)` marker.
 */
export function formatPurl(purl: string): string {
  const match = /^pkg:[^/#?]+\/(.+)$/.exec(purl);
  if (!match) return purl;
  let identity = match[1].split(/[?#]/)[0];
  const at = identity.indexOf('@');
  if (at > 0) identity = identity.slice(0, at); // trailing @version
  if (identity.startsWith('local--')) {
    return `${identity.slice('local--'.length)} (local)`;
  }
  return identity;
}

// ---------------------------------------------------------------------------
// React Flow conversion
// ---------------------------------------------------------------------------

export type SubsystemGraphNodeType = 'subsystem-component' | 'subsystem-group';

/**
 * One boundary region — process (runtime), module (source file), or package
 * (repo identity from `purl`). Nodes without that membership sit outside
 * those frames. Package frames are derived from `purl` (no separate field);
 * they only appear when the graph spans multiple repos (by default).
 */
export interface SubsystemProcessRegion {
  /** Discriminator — which field / identity produced this region. */
  kind: 'process' | 'module' | 'directory' | 'package';
  /** The `process` / `module` value, or purl repo key for packages. */
  key: string;
  /** Display label for the boundary frame. */
  label: string;
  /** Component ids that are members of this region. */
  memberAliases: string[];
  /**
   * Presentation override: `'package'` draws the frame with package chrome —
   * rounded, dashed, transparent — instead of the solid runtime chrome
   * process frames carry. For a process region the host judged code
   * organisation (a library, an area, a proposal) rather than an accepted
   * deployment unit. Presentation only: `kind`, node id, issue targeting and
   * membership still read the claim as a process region.
   */
  chrome?: 'package';
  /**
   * The technology the boundary is built with (Bun, React, Postgres…), for the
   * frame's technology row — the same slot a C4 container card fills. Host-
   * supplied through `BoundaryFrameOptions.regionDetails`, or derived from the
   * members' `framework` when the host says nothing.
   */
  technology?: string;
  /** One-line responsibility, the way C4 asks every container to state one. */
  description?: string;
  /**
   * A process frame's sort — application or data store — which picks the kind
   * glyph on its header. Defaults to `application`.
   */
  containerKind?: 'application' | 'data-store';
}

/**
 * Host-supplied C4 facts about a boundary region, keyed by region key in
 * `BoundaryFrameOptions.regionDetails`. Everything is optional: a host that
 * accepted a C4 container for a process passes what the container states.
 */
export type SubsystemRegionDetails = Pick<
  SubsystemProcessRegion,
  'technology' | 'description' | 'containerKind'
>;

/**
 * Whether a frame draws as a container *card* — header rows (label, kind glyph,
 * technology, member count), filled body — rather than as a bare dashed frame
 * with a path badge. Process and package boundaries are containers in the C4
 * sense; module and directory frames are code folders and keep the badge.
 */
export function isCardFrame(
  region: Pick<SubsystemProcessRegion, 'kind' | 'chrome'>,
): boolean {
  return region.kind === 'process' || region.kind === 'package' || region.chrome === 'package';
}

/**
 * The technology a region is built with, read off its members when the host
 * states none: the most common member `framework` we hold an official mark for.
 * A region whose members name no known framework stays unstated, so the header
 * falls back to the kind rather than inventing a technology.
 */
export function deriveRegionTechnology(
  members: readonly Pick<SubsystemComponent, 'framework'>[],
): string | undefined {
  const counts = new Map<string, number>();
  for (const m of members) {
    const brand = technologyBrand(m.framework);
    if (!brand) continue;
    counts.set(brand.name, (counts.get(brand.name) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

/** Options for which boundary frames are kept. */
export interface BoundaryFrameOptions {
  /**
   * Keep 1-member process / module / package frames. Default false
   * (singleton rule — frames need 2+ members).
   */
  showSingletonFrames?: boolean;
  /**
   * When package frames are drawn from component `purl`s.
   * - `multi-repo` (default): only when 2+ distinct repo purls
   * - `always`: frame every multi-member package even in a single-repo graph
   * - `never`: no package frames
   */
  packageFrames?: 'multi-repo' | 'always' | 'never';
  /**
   * How module frames group.
   * - `exact` (default): one frame per distinct `module` string.
   * - `path`: derive directory frames from the path segments of each
   *   component's `module`, and nest module frames under the directories that
   *   contain them. Directory frames are interposed between process/package
   *   and module frames.
   */
  moduleNesting?: 'exact' | 'path';
  /**
   * Process keys whose frames draw package chrome (rounded, dashed) instead
   * of runtime chrome (square, solid) — the host's judgment that these claims
   * group code organisation (a library, an area, a proposal), not an accepted
   * deployment unit. Typically derived from the accepted C4 element set: a
   * process no container or external backs is code, not a box. Presentation
   * only — region identity and issue targeting are unchanged.
   */
  codeProcessKeys?: ReadonlySet<string>;
  /**
   * C4 facts for boundary regions, keyed by region key (the `process` value or
   * the package purl key): technology, description, container sort. A card
   * frame draws them in its header the way a C4 container card does. Regions
   * not named here derive a technology from their members' `framework` and
   * otherwise state nothing.
   */
  regionDetails?: Readonly<Record<string, SubsystemRegionDetails>>;
}
/** React Flow id for a process boundary group node. */
export function processGroupNodeId(processKey: string): string {
  return `process:${processKey}`;
}

/** React Flow id for a module boundary group node. */
export function moduleGroupNodeId(moduleKey: string): string {
  return `module:${moduleKey}`;
}

/** React Flow id for a directory boundary group node (path-derived nesting). */
export function directoryGroupNodeId(dirKey: string): string {
  return `directory:${dirKey}`;
}

/** Normalize a module path to forward slashes, no trailing slash or `./`. */
function normalizeModulePath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\.\//, '');
}

/** Parent directory of a path-like key, or `''` when it has no slash. */
function parentDirectory(path: string): string {
  const norm = normalizeModulePath(path);
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '' : norm.slice(0, idx);
}

export const MODULE_BADGE_INSET = 12;
const MODULE_BADGE_CHAR_WIDTH = 12.5;
const MODULE_BADGE_CHROME = 16;
const MODULE_FRAME_BORDER = 4;

export function moduleBadgeLabel(path: string, availableWidth = 0): string {
  if (path.length * MODULE_BADGE_CHAR_WIDTH + MODULE_BADGE_CHROME <= availableWidth) {
    return path;
  }
  const parts = path.split(/[\\/]/).filter((part) => part !== '' && part !== '.');
  if (parts.length <= 2) return path;
  return `${parts[0]}/…/${parts[parts.length - 1]}`;
}

/**
 * Hover form of the badge: the collapsed `first/…/last` plus as many trailing
 * path segments as fit in `availableWidth`. Greedily pulls segments off the
 * tail so hovering reveals the path without ever distorting the glyphs or
 * spilling past the frame's inner width. Falls back to the full path (no
 * collapse) if everything fits.
 */
export function moduleBadgeHoverLabel(path: string, availableWidth = 0): string {
  if (path.length * MODULE_BADGE_CHAR_WIDTH + MODULE_BADGE_CHROME <= availableWidth) {
    return path;
  }
  const parts = path.split(/[\\/]/).filter((part) => part !== '' && part !== '.');
  if (parts.length <= 2) return path;
  let tailStart = parts.length - 1;
  while (tailStart > 1) {
    const candidate = `${parts[0]}/…/${parts.slice(tailStart - 1).join('/')}`;
    if (candidate.length * MODULE_BADGE_CHAR_WIDTH + MODULE_BADGE_CHROME <= availableWidth) {
      tailStart -= 1;
    } else {
      break;
    }
  }
  return `${parts[0]}/…/${parts.slice(tailStart).join('/')}`;
}

/** Estimated render width (px) of the badge for `path` in the badge font. */
export function moduleBadgeWidth(path: string): number {
  return Math.ceil(path.length * MODULE_BADGE_CHAR_WIDTH + MODULE_BADGE_CHROME);
}

export function moduleMinWidthForBadge(path: string): number {
  const collapsed = moduleBadgeLabel(path);
  // `…` renders ~1.4× a regular char in the bold badge font — account for it
  // so a path that just crosses the fit threshold doesn't collapse in vain.
  const expanded = path[0] === '…' ? 0 : 1;
  const glyphWidth = collapsed.length * MODULE_BADGE_CHAR_WIDTH + 4 * expanded;
  return Math.ceil(
    glyphWidth + MODULE_BADGE_CHROME + MODULE_BADGE_INSET * 2 + MODULE_FRAME_BORDER,
  );
}

/**
 * Min frame width so a **non-collapsing** boundary badge (process / package)
 * fits inside with padding at both ends. Process badges are centred on the top
 * edge and never collapse, so the full label must clear `MODULE_BADGE_INSET` on
 * each side; ELK receives this as the frame's `minWidth`.
 */
export function boundaryMinWidthForBadge(label: string): number {
  return Math.ceil(
    moduleBadgeWidth(label) + MODULE_BADGE_INSET * 2 + MODULE_FRAME_BORDER,
  );
}

/** React Flow id for a package (repo) boundary group node. */
export function packageGroupNodeId(packageKey: string): string {
  return `package:${packageKey}`;
}

/** React Flow id for a boundary group of any kind. */
export function boundaryGroupNodeId(region: Pick<SubsystemProcessRegion, 'kind' | 'key'>): string {
  if (region.kind === 'module') return moduleGroupNodeId(region.key);
  if (region.kind === 'directory') return directoryGroupNodeId(region.key);
  if (region.kind === 'package') return packageGroupNodeId(region.key);
  return processGroupNodeId(region.key);
}

/**
 * Repo/package key used for package frames — `purl` with fragment stripped.
 * Externals and custom entities are not package-frame members.
 */
export function componentPackageKey(
  c: Pick<SubsystemComponent, 'purl' | 'construct'>,
): string | undefined {
  if (c.construct === 'external' || c.construct === 'custom_entity') return undefined;
  const key = purlRepoKey(c.purl);
  if (!key || key === 'external') return undefined;
  return key;
}

function packageRegionLabel(packageKey: string): string {
  return purlOwnerName(packageKey) ?? formatPurl(packageKey);
}

/**
 * Derive process boundary regions — one per distinct non-empty `process`
 * value, in first-appearance order. Wraps core's rollup, adding the frame
 * `kind` the canvas reads.
 */
export function getSubsystemRegions(
  doc: Pick<SubsystemModelDocument, 'components'>,
): SubsystemProcessRegion[] {
  return coreGetSubsystemProcessRegions(doc).map((r) => ({
    ...r,
    kind: 'process' as const,
  }));
}

/**
 * Derive module boundary regions — one per distinct non-empty `module`
 * value, in first-appearance order. Label is the module path (file).
 * Wraps core's rollup, adding the frame `kind` the canvas reads.
 */
export function getSubsystemModuleRegions(
  doc: Pick<SubsystemModelDocument, 'components'>,
): SubsystemProcessRegion[] {
  return coreGetSubsystemModuleRegions(doc).map((r) => ({
    ...r,
    kind: 'module' as const,
  }));
}

/**
 * Derive package (repo) boundary regions from component `purl`s — one per
 * distinct repo key. Does not apply multi-repo / singleton filters; callers
 * decide via {@link buildBoundaryLayoutGroups}.
 */
export function getSubsystemPackageRegions(
  doc: Pick<SubsystemModelDocument, 'components'>,
): SubsystemProcessRegion[] {
  const byPackage = new Map<string, string[]>();
  for (const c of doc.components) {
    const key = componentPackageKey(c);
    if (!key) continue;
    const list = byPackage.get(key) ?? [];
    list.push(c.alias);
    byPackage.set(key, list);
  }
  return [...byPackage.entries()].map(([key, memberAliases]) => ({
    kind: 'package' as const,
    key,
    label: packageRegionLabel(key),
    memberAliases,
  }));
}

/**
 * One compound frame for ELK / React Flow — modules nest under processes,
 * processes under packages, when membership is shared.
 */
export interface BoundaryLayoutGroup {
  id: string;
  memberAliases: string[];
  /** When set, this group is a child of another boundary group. */
  parentId?: string;
  region: SubsystemProcessRegion;
}

function keepRegion(
  r: SubsystemProcessRegion,
  showSingletons: boolean,
): boolean {
  return showSingletons || r.memberAliases.length >= 2;
}

/**
 * Build the package → process → module → leaf group tree for layout.
 *
 * Package frames come from `purl` (no separate component field). By default
 * they only appear when the graph spans 2+ distinct repos. Multi-member
 * modules nest under a process when every member shares that process;
 * processes nest under a package the same way.
 */
export function buildBoundaryLayoutGroups(
  doc: Pick<SubsystemModelDocument, 'components'>,
  opts: BoundaryFrameOptions = {},
): BoundaryLayoutGroup[] {
  if (opts.moduleNesting === 'path') {
    return buildBoundaryLayoutGroupsByPath(doc, opts);
  }
  const showSingletons = opts.showSingletonFrames === true;
  const packageMode = opts.packageFrames ?? 'multi-repo';
  const byAlias = new Map(doc.components.map((c) => [c.alias, c]));

  const allPackages = getSubsystemPackageRegions(doc);
  const packageEligible =
    packageMode === 'always'
      ? true
      : packageMode === 'never'
        ? false
        : allPackages.length >= 2;
  const packages = packageEligible
    ? allPackages.filter((r) => keepRegion(r, showSingletons))
    : [];
  const keptPackageKeys = new Set(packages.map((r) => r.key));

  const modules = getSubsystemModuleRegions(doc).filter((r) =>
    keepRegion(r, showSingletons),
  );
  const processes = getSubsystemRegions(doc).filter((r) =>
    keepRegion(r, showSingletons),
  );
  const keptProcessKeys = new Set(processes.map((r) => r.key));

  // Leaves owned by a multi-member module belong to that module's frame
  // exclusively. Multi-member modules are always built by ELK (never skipped
  // as singletons), so letting a process/package group also list them
  // directly would parent the same leaf twice and ELK throws
  // ("value already present"). Mixed-process modules (common in composed
  // graphs, where models frame one file under different processes) never
  // nest — without this claim they land in both frames.
  //
  // Singletons deliberately do NOT claim, `showSingletonFrames` or not: a
  // one-member process spans exactly one package and a one-member module
  // sits in exactly one process, so each always nests, and the enclosing
  // frame's own `claimed`/`nestedModuleKeys` filter already excludes the
  // leaf. Claiming as well would only strip those leaves from a package's
  // direct leaves for no gain.
  const claimedByModule = new Set<string>();
  for (const r of modules) {
    if (r.memberAliases.length >= 2) {
      for (const alias of r.memberAliases) claimedByModule.add(alias);
    }
  }
  // Same rule one level up: a leaf owned by a multi-member process frame
  // must not also sit directly in a package frame. (Singleton processes
  // never claim — see above.)
  const claimedByProcess = new Set<string>();
  for (const r of processes) {
    if (r.memberAliases.length >= 2) {
      for (const alias of r.memberAliases) claimedByProcess.add(alias);
    }
  }

  const moduleGroups: BoundaryLayoutGroup[] = modules.map((r) => {
    const processesOfMembers = new Set<string>();
    const packagesOfMembers = new Set<string>();
    for (const alias of r.memberAliases) {
      const c = byAlias.get(alias);
      const p = c?.process?.trim();
      if (p) processesOfMembers.add(p);
      const pkg = c ? componentPackageKey(c) : undefined;
      if (pkg) packagesOfMembers.add(pkg);
    }
    let parentId: string | undefined;
    if (processesOfMembers.size === 1) {
      const p = [...processesOfMembers][0]!;
      if (keptProcessKeys.has(p)) parentId = processGroupNodeId(p);
    }
    if (!parentId && packagesOfMembers.size === 1) {
      const pkg = [...packagesOfMembers][0]!;
      if (keptPackageKeys.has(pkg)) parentId = packageGroupNodeId(pkg);
    }
    return {
      id: moduleGroupNodeId(r.key),
      memberAliases: [...r.memberAliases],
      parentId,
      region: r,
    };
  });

  const processGroups: BoundaryLayoutGroup[] = processes.map((r) => {
    const processId = processGroupNodeId(r.key);
    const nestedModules = moduleGroups.filter((m) => m.parentId === processId);
    const nestedModuleKeys = new Set(nestedModules.map((m) => m.region.key));
    const directLeaves = r.memberAliases.filter((alias) => {
      if (claimedByModule.has(alias)) return false;
      const mod = byAlias.get(alias)?.module?.trim();
      if (!mod) return true;
      return !nestedModuleKeys.has(mod);
    });

    const packagesOfMembers = new Set<string>();
    for (const alias of r.memberAliases) {
      const c = byAlias.get(alias);
      const pkg = c ? componentPackageKey(c) : undefined;
      if (pkg) packagesOfMembers.add(pkg);
    }
    let parentId: string | undefined;
    if (packagesOfMembers.size === 1) {
      const pkg = [...packagesOfMembers][0]!;
      if (keptPackageKeys.has(pkg)) parentId = packageGroupNodeId(pkg);
    }

    return {
      id: processId,
      memberAliases: [...nestedModules.map((m) => m.id), ...directLeaves],
      parentId,
      region: r,
    };
  });

  const packageGroups: BoundaryLayoutGroup[] = packages.map((r) => {
    const packageId = packageGroupNodeId(r.key);
    const nestedProcesses = processGroups.filter((p) => p.parentId === packageId);
    const nestedModules = moduleGroups.filter((m) => m.parentId === packageId);
    const claimed = new Set<string>();
    for (const p of nestedProcesses) {
      for (const alias of p.region.memberAliases) claimed.add(alias);
    }
    for (const m of nestedModules) {
      for (const alias of m.region.memberAliases) claimed.add(alias);
    }
    const directLeaves = r.memberAliases.filter(
      (alias) =>
        !claimed.has(alias) &&
        !claimedByModule.has(alias) &&
        !claimedByProcess.has(alias),
    );
    return {
      id: packageId,
      memberAliases: [
        ...nestedProcesses.map((p) => p.id),
        ...nestedModules.map((m) => m.id),
        ...directLeaves,
      ],
      region: r,
    };
  });

  return [...moduleGroups, ...processGroups, ...packageGroups];
}

/**
 * The card frames (process / package) that hold any of `aliases`, plus every
 * card ancestor a nested module needs opened to become visible. This is the
 * set a trail focus opens, so a picked flow reads as its components rather
 * than a row of folded boxes.
 */
export function cardFramesForAliases(
  doc: Pick<SubsystemModelDocument, 'components'>,
  aliases: ReadonlySet<string>,
  opts: BoundaryFrameOptions = {},
): Set<string> {
  const groups = buildBoundaryLayoutGroups(doc, opts);
  const byId = new Map(groups.map((g) => [g.id, g]));
  const open = new Set<string>();
  for (const group of groups) {
    if (!group.memberAliases.some((alias) => aliases.has(alias))) continue;
    if (isCardFrame(group.region)) open.add(group.id);
    let parentId = group.parentId;
    while (parentId) {
      const parent = byId.get(parentId);
      if (!parent) break;
      if (isCardFrame(parent.region)) open.add(parent.id);
      parentId = parent.parentId;
    }
  }
  return open;
}

/**
 * Path-nesting variant of {@link buildBoundaryLayoutGroups}.
 *
 * Adds directory frames derived from each component's `module` path segments
 * (`src/session/transcript.ts` → `src` → `src/session` → module frame) and
 * nests module frames under the deepest directory that contains them. Directory
 * frames are kept when they hold 2+ leaves (or `showSingletonFrames`). Process
 * and package frames nest above directories exactly as before.
 *
 * Module frames are unchanged (one per exact `module` string); leaves still
 * parent to their module frame in `convertSubsystemToNodes`.
 */
export function buildBoundaryLayoutGroupsByPath(
  doc: Pick<SubsystemModelDocument, 'components'>,
  opts: BoundaryFrameOptions = {},
): BoundaryLayoutGroup[] {
  const showSingletons = opts.showSingletonFrames === true;
  const packageMode = opts.packageFrames ?? 'multi-repo';
  const byAlias = new Map(doc.components.map((c) => [c.alias, c]));

  const allPackages = getSubsystemPackageRegions(doc);
  const packageEligible =
    packageMode === 'always'
      ? true
      : packageMode === 'never'
        ? false
        : allPackages.length >= 2;
  const packages = packageEligible
    ? allPackages.filter((r) => keepRegion(r, showSingletons))
    : [];
  const keptPackageKeys = new Set(packages.map((r) => r.key));

  const processes = getSubsystemRegions(doc).filter((r) =>
    keepRegion(r, showSingletons),
  );
  const keptProcessKeys = new Set(processes.map((r) => r.key));

  const modules = getSubsystemModuleRegions(doc).filter((r) =>
    keepRegion(r, showSingletons),
  );

  // Directory nesting is SCOPED to the enclosing process (else package, else
  // root), so module grouping stays subordinate to process boundaries. A
  // folder that spans two processes is split per process rather than becoming
  // a frame that belongs to neither — which would leave the process frames
  // childless and drop them. Composite key = `${scopeKey}\0${path}`.
  const scopeKeyFor = (c: SubsystemComponent): string => {
    const p = c.process?.trim();
    if (p && keptProcessKeys.has(p)) return `p:${p}`;
    const pkg = componentPackageKey(c);
    if (pkg && keptPackageKeys.has(pkg)) return `k:${pkg}`;
    return 'root';
  };
  const scopeParentId = (scopeKey: string): string | undefined => {
    if (scopeKey.startsWith('p:')) return processGroupNodeId(scopeKey.slice(2));
    if (scopeKey.startsWith('k:')) return packageGroupNodeId(scopeKey.slice(2));
    return undefined;
  };
  const dirGroupId = (scopeKey: string, path: string): string =>
    scopeKey === 'root'
      ? directoryGroupNodeId(path)
      : `directory:${scopeKey}::${path}`;

  const dirMembers = new Map<string, Set<string>>();
  const dirPathOf = new Map<string, string>();
  const dirScopeOf = new Map<string, string>();
  for (const c of doc.components) {
    const m = c.module?.trim();
    if (!m) continue;
    const scope = scopeKeyFor(c);
    let d = parentDirectory(m);
    while (d) {
      const ck = `${scope}\0${d}`;
      const set = dirMembers.get(ck) ?? new Set<string>();
      set.add(c.alias);
      dirMembers.set(ck, set);
      dirPathOf.set(ck, d);
      dirScopeOf.set(ck, scope);
      d = parentDirectory(d);
    }
  }
  const keptDirs = new Set<string>();
  for (const [ck, members] of dirMembers) {
    if (members.size >= 2 || showSingletons) keptDirs.add(ck);
  }

  // Files sitting directly in each directory (drives chain compaction below).
  const directFileCount = new Map<string, number>();
  for (const c of doc.components) {
    const m = c.module?.trim();
    if (!m) continue;
    const d = parentDirectory(m);
    if (!d) continue;
    const ck = `${scopeKeyFor(c)}\0${d}`;
    directFileCount.set(ck, (directFileCount.get(ck) ?? 0) + 1);
  }
  const nearestKeptDirCk = (ck: string): string | undefined => {
    const scope = dirScopeOf.get(ck)!;
    let a = parentDirectory(dirPathOf.get(ck)!);
    while (a) {
      const cand = `${scope}\0${a}`;
      if (keptDirs.has(cand)) return cand;
      a = parentDirectory(a);
    }
    return undefined;
  };
  // Compact single-child directory chains within a scope, mirroring the file
  // tree: `app` → `app/book` renders one `app/book` frame, not `app` wrapping
  // `book`.
  let compacting = true;
  while (compacting) {
    compacting = false;
    const childDirsOf = new Map<string, string[]>();
    for (const ck of keptDirs) {
      const a = nearestKeptDirCk(ck);
      if (!a) continue;
      const list = childDirsOf.get(a) ?? [];
      list.push(ck);
      childDirsOf.set(a, list);
    }
    for (const ck of [...keptDirs]) {
      if (
        (childDirsOf.get(ck) ?? []).length === 1 &&
        (directFileCount.get(ck) ?? 0) === 0
      ) {
        keptDirs.delete(ck);
        compacting = true;
      }
    }
  }
  const dirLabel = (ck: string): string => {
    const path = dirPathOf.get(ck)!;
    const ancestor = nearestKeptDirCk(ck);
    return ancestor ? path.slice(dirPathOf.get(ancestor)!.length + 1) : path;
  };

  const moduleRegionByKey = new Map(modules.map((r) => [r.key, r]));
  // A module's scope is uniform across its members (else undefined → root), so
  // a module straddling processes is never forced into one.
  const moduleScope = new Map<string, string | undefined>();
  for (const r of modules) {
    const scopes = new Set<string>();
    for (const a of r.memberAliases) {
      const c = byAlias.get(a);
      if (c) scopes.add(scopeKeyFor(c));
    }
    moduleScope.set(r.key, scopes.size === 1 ? [...scopes][0] : undefined);
  }
  const moduleDirCk = (moduleKey: string): string | undefined => {
    const scope = moduleScope.get(moduleKey);
    if (scope === undefined) return undefined;
    let d = parentDirectory(moduleKey);
    while (d) {
      const cand = `${scope}\0${d}`;
      if (keptDirs.has(cand)) return cand;
      d = parentDirectory(d);
    }
    return undefined;
  };

  const sharedPackageParent = (
    memberAliases: readonly string[],
  ): string | undefined => {
    const seen = new Set<string>();
    for (const alias of memberAliases) {
      const c = byAlias.get(alias);
      const pkg = c ? componentPackageKey(c) : undefined;
      if (pkg) seen.add(pkg);
    }
    if (seen.size !== 1) return undefined;
    const pkg = [...seen][0]!;
    return keptPackageKeys.has(pkg) ? packageGroupNodeId(pkg) : undefined;
  };

  const moduleGroups: BoundaryLayoutGroup[] = modules.map((r) => {
    const ck = moduleDirCk(r.key);
    const parentId = ck
      ? dirGroupId(dirScopeOf.get(ck)!, dirPathOf.get(ck)!)
      : scopeParentId(moduleScope.get(r.key) ?? 'root');
    // Relative label when nested: `app/book/actions.ts` under `app/book`
    // reads as `actions.ts`. At the root the full module path stays.
    const label = ck ? r.key.slice(dirPathOf.get(ck)!.length + 1) : r.label;
    return {
      id: moduleGroupNodeId(r.key),
      memberAliases: [...r.memberAliases],
      parentId,
      region: { ...r, label },
    };
  });

  const dirGroups: BoundaryLayoutGroup[] = [...keptDirs].map((ck) => {
    const scope = dirScopeOf.get(ck)!;
    const path = dirPathOf.get(ck)!;
    const ancestor = nearestKeptDirCk(ck);
    const parentId = ancestor
      ? dirGroupId(dirScopeOf.get(ancestor)!, dirPathOf.get(ancestor)!)
      : scopeParentId(scope);
    // Immediate children: subdirectories and module frames parented here.
    // Only child *group ids* go in the layout member list — a group's
    // descendant leaves belong to its child groups alone, or ELK sees the
    // same leaf in two compound parents and rejects the layout.
    const childDirCks = [...keptDirs].filter((d) => nearestKeptDirCk(d) === ck);
    const childModuleKeys = modules
      .filter((m) => moduleDirCk(m.key) === ck)
      .map((m) => m.key);
    const claimed = new Set<string>();
    for (const d of childDirCks) {
      for (const a of dirMembers.get(d) ?? []) claimed.add(a);
    }
    for (const mk of childModuleKeys) {
      for (const a of moduleRegionByKey.get(mk)?.memberAliases ?? []) claimed.add(a);
    }
    const directLeaves = [...(dirMembers.get(ck) ?? [])].filter(
      (a) => !claimed.has(a),
    );
    const region: SubsystemProcessRegion = {
      kind: 'directory',
      key: path,
      label: dirLabel(ck),
      memberAliases: [...(dirMembers.get(ck) ?? [])],
    };
    return {
      id: dirGroupId(scope, path),
      memberAliases: [
        ...childDirCks.map((d) => dirGroupId(dirScopeOf.get(d)!, dirPathOf.get(d)!)),
        ...childModuleKeys.map(moduleGroupNodeId),
        ...directLeaves,
      ],
      parentId,
      region,
    };
  });

  const frameGroups = [...dirGroups, ...moduleGroups];

  // Aliases owned by a module frame (singleton or not) must not become direct
  // leaves of an enclosing process/package frame.
  const moduleMemberAliases = new Set<string>();
  for (const r of modules) for (const a of r.memberAliases) moduleMemberAliases.add(a);

  const processGroups: BoundaryLayoutGroup[] = processes.map((r) => {
    const processId = processGroupNodeId(r.key);
    const nested = frameGroups.filter((g) => g.parentId === processId);
    const claimed = new Set<string>();
    for (const g of nested) for (const a of g.region.memberAliases) claimed.add(a);
    const directLeaves = r.memberAliases.filter(
      (alias) => !claimed.has(alias) && !moduleMemberAliases.has(alias),
    );
    return {
      id: processId,
      memberAliases: [...nested.map((g) => g.id), ...directLeaves],
      parentId: sharedPackageParent(r.memberAliases),
      region: r,
    };
  });

  const processMemberAliases = new Set<string>();
  for (const r of processes) for (const a of r.memberAliases) processMemberAliases.add(a);

  const packageGroups: BoundaryLayoutGroup[] = packages.map((r) => {
    const packageId = packageGroupNodeId(r.key);
    const nested = [...processGroups, ...frameGroups].filter(
      (g) => g.parentId === packageId,
    );
    const claimed = new Set<string>();
    for (const g of nested) for (const a of g.region.memberAliases) claimed.add(a);
    const directLeaves = r.memberAliases.filter(
      (alias) =>
        !claimed.has(alias) &&
        !moduleMemberAliases.has(alias) &&
        !processMemberAliases.has(alias),
    );
    return {
      id: packageId,
      memberAliases: [...nested.map((g) => g.id), ...directLeaves],
      region: r,
    };
  });

  return [...frameGroups, ...processGroups, ...packageGroups];
}

export interface SubsystemGraphNodeData extends Record<string, unknown> {
  component: SubsystemComponent;
  /** Set while a file is open in the drawer: true if this node's component
   *  lives in that file (spotlighted), false otherwise (dimmed). Absent when
   *  no file is open — render neutrally. */
  fileMatch?: boolean;
  /** True while this node is on an opened-but-unselected flow. */
  dimmed?: boolean;
  /** Host-local proposal: the component box is awaiting confirmation. */
  proposed?: boolean;
  /**
   * What a proposal would do to this component — add, change or remove it. Sets the badge's
   * wording and colour. Defaults from the component's model `status`, else `add` when
   * `proposed` is set.
   */
  proposal?: SubsystemProposalAction;
  /** Host-local working indicator: the agent is working on this component. */
  working?: boolean;
  /** Host-local removal ghost: the component was removed but stays dimmed in place. */
  removed?: boolean;
  /**
   * What the host says is happening to this component, drawn as the corner badge (green +,
   * red −, yellow dot) used on trails. Defaults from `removed` (removed). A proposed component
   * wears the PROPOSED badge instead, so it gets no change marker unless the host sets one.
   */
  change?: 'added' | 'removed' | 'changed';
  /** Diagnostics badge — see `SubsystemNodeIssue`. Absent when no findings. */
  issue?: SubsystemNodeIssue;
  /**
   * Preferred rank among same-layer nodes (lower = earlier along the cross
   * axis). Set by the layout from trail order; ELK may still deviate to avoid
   * crossings.
   */
  layoutOrder?: number;
}

/**
 * The per-construct verification ladder, in order. A finding's rung is the
 * earliest step it fails: file → symbol → declaration → type → signature.
 */
export type SubsystemIssueRung =
  | 'file'
  | 'symbol'
  | 'declaration'
  | 'type'
  | 'signature';

/**
 * Per-node diagnostics badge — the issue overlay (severity ring +
 * earliest-rung corner chip). The graph derives one per component from the
 * audit issues whose component target resolves to that node. Absent when the
 * node has no rung-mapped findings.
 */
export interface SubsystemNodeIssue {
  /** Worst severity on the node — `error` (contradicts source) beats `info`. */
  severity: 'error' | 'info';
  /**
   * Earliest failing rung across the node's findings. Absent when none of the
   * node's findings sit on the construct ladder — a rung-less finding (e.g. a
   * process gap) carries its audit `kind` instead.
   */
  rung?: SubsystemIssueRung;
  /**
   * The audit kind of the node's finding when that finding has no construct
   * rung: the chip wears the kind's icon (`ISSUE_KIND_ICON`) rather than a
   * rung's. Set only when `rung` is absent — a rung finding is more specific
   * about where the construct fails, so it wins the chip.
   */
  kind?: string;
  /** Total findings on this node. */
  count: number;
}

/**
 * Per-frame diagnostics badge — a finding about the BOUNDARY itself (its
 * containment / nesting), not about any member construct. Separate from
 * `SubsystemNodeIssue` because these have no construct rung to report: the
 * fault is the region's shape, which is also why it badges the frame rather
 * than a leaf. `kind` selects the icon (see `ISSUE_KIND_ICON`).
 */
export interface SubsystemRegionIssue {
  /** Worst severity across the region's findings — `error` beats `info`. */
  severity: 'error' | 'info';
  /** The kind that supplies the badge icon. */
  kind: string;
  /** Total findings on this region. */
  count: number;
}

export interface SubsystemGroupNodeData extends Record<string, unknown> {
  region: SubsystemProcessRegion;
  /** True while the region's members are dimmed by flow focus. */
  dimmed?: boolean;
  /** Host-supplied frame color override; falls back to the derived color. */
  color?: string;
  /** Boundary diagnostics badge — see `SubsystemRegionIssue`. */
  issue?: SubsystemRegionIssue;
  /**
   * Drawn as a closed container card: members folded away, lines rolled up onto
   * it. Set by the layout when the frame is in `collapsedGroupIds`.
   */
  collapsed?: boolean;
  /** Open or close this frame — the header's grow/shrink affordance. */
  onToggleCollapse?: () => void;
}

export type SubsystemGraphNode =
  | Node<SubsystemGraphNodeData, 'subsystem-component'>
  | Node<SubsystemGroupNodeData, 'subsystem-group'>;

export interface SubsystemGraphEdgeData extends Record<string, unknown> {
  /** The edge verb (subsystem mechanism, or raw graphify relation). */
  mechanism: string;
  /** Origin of the edge; absent means `'subsystem'`. */
  provenance?: SubsystemEdgeProvenance;
  refs?: string[];
  /** 1-based source line of the relation site (graphify edges when known). */
  line?: number;
  /** graphify's provenance tag (`EXTRACTED` / `INFERRED` / `AMBIGUOUS`). */
  confidence?: string;
  /** Reference context on `references` edges (e.g. `return_type`, `field`). */
  context?: string;
  /** True while another edge is selected — render this edge (and its label)
   *  dimmed to focus the selected relationship. */
  dimmed?: boolean;
  /** Host-local previous state of a changed/removed step. Still laid out and
   *  focused with its replacement, but rendered as a dim dashed ghost. */
  ghost?: boolean;
  /** Host-local step change awaiting confirmation. Laid out and focused with
   *  the existing step, but rendered as a proposal-colored dashed edge. */
  proposed?: boolean;
  /** Colour for a proposed edge whose action is known (add / change / remove);
   *  absent means the generic proposal colour. */
  proposalColor?: string;
  /**
   * How many edges this line stands for, when a collapsed frame rolled them up
   * (one line per source/target/mechanism). Absent on an ordinary edge.
   */
  rolledUp?: number;
  /** Ids of the edges a rolled-up line stands for, so trail-step highlighting
   *  can still light the line when one of them is the focused step. */
  rolledUpIds?: string[];
  /** ELK-computed label midpoint (from the actual edge path, not node centers). */
  labelX?: number;
  labelY?: number;
  /** Polyline length in flow-space units (for capping screen-space label size). */
  pathLength?: number;
  /** ELK-computed SVG edge path (overrides React Flow's default path). */
  elkPath?: string;
  /**
   * ELK-computed route waypoints (absolute flow coords) for this edge. Kept so
   * the camera can include the whole routed line — not just the endpoint nodes
   * — when framing a focused step, which otherwise clips edges that bulge out
   * around their endpoints.
   */
  elkPathPoints?: { x: number; y: number }[];
}

export type SubsystemGraphEdge = Edge<SubsystemGraphEdgeData>;

/** Runtime vocabulary of trail step mechanisms — mirrors `SubsystemTrailMechanism`. */
export const SUBSYSTEM_TRAIL_MECHANISMS = [
  'calls',
  'uses',
  'feeds',
  'produces',
  'writes',
  'reads',
  'watches',
  'registers-into',
] as const satisfies readonly SubsystemTrailMechanism[];

const TRAIL_MECHANISM_SET: ReadonlySet<string> = new Set(
  SUBSYSTEM_TRAIL_MECHANISMS,
);

/** True when a mechanism belongs to the trail step vocabulary. */
export function isTrailMechanism(
  mechanism: string,
): mechanism is SubsystemTrailMechanism {
  return TRAIL_MECHANISM_SET.has(mechanism);
}

export const MECHANISM_COLOR: Record<SubsystemEdgeMechanism, string> = {
  calls: '#22c55e', // green
  uses: '#e3b341', // gold
  feeds: '#4ec9b0', // teal — data-flow into a processor
  produces: '#a78bfa', // violet — emits an output type
  writes: '#e8853a', // orange — mutates retained state
  reads: '#0ea5e9', // sky — pulls from retained state
  watches: '#9ca3af', // gray — observes, owns nothing
  'registers-into': '#ff6b35', // orange
};

/**
 * Host-local proposal chrome. A proposal is agent/UI state, not a mechanism,
 * so it must not borrow a mechanism or warning hue. This is a deeper standard
 * purple: clear of `writes` orange (the old collision), and darker than the
 * light `produces` violet so the two still separate at a glance.
 */
export const HOST_PROPOSAL_COLOR = '#9333ea';

export const MECHANISM_STYLE: Record<SubsystemEdgeMechanism, 'solid' | 'dashed' | 'dotted'> = {
  calls: 'solid',
  uses: 'solid',
  feeds: 'solid',
  produces: 'solid',
  writes: 'solid',
  reads: 'solid',
  watches: 'dashed',
  'registers-into': 'dashed',
};

/** Fallback hue for a mechanism outside the closed palette (defensive — the
 *  vocabulary is closed, so this only guards an unexpected verb from rendering
 *  an undefined stroke). */
export const MECHANISM_FALLBACK_COLOR = '#888888';

/**
 * graphify-native relation hues — a palette deliberately SEPARATE from
 * `MECHANISM_COLOR`.
 *
 * graphify edges are derived from a static symbol graph, not authored subsystem
 * semantics, so they get their own (cooler, desaturated) family and their own
 * stroke treatment. Keeping the hue variables separate means a graphify fact
 * can never be mistaken for a subsystem claim, and a new graphify verb can
 * never accidentally inherit a mechanism hue.
 *
 * Keyed by graphify's relation verbs. Open-ended: graphify adds verbs, so an
 * unlisted verb falls back to `GRAPHIFY_RELATION_FALLBACK_COLOR`.
 */
export const GRAPHIFY_RELATION_COLOR: Record<string, string> = {
  contains: '#5c6b7a', // slate — structural containment
  defines: '#6e7d8c', // steel — defines a member
  imports: '#4c7fb5', // steel blue — module import
  imports_from: '#6699cc', // lighter steel blue
  re_exports: '#7b7fd4', // indigo — barrel re-export
  dynamic_import: '#4f9aa8', // steel cyan — lazy import
  indirect_call: '#8494a4', // grey — non-direct call
  calls: '#3f9e78', // muted green — call-graph edge
  uses: '#b0924e', // muted gold
  references: '#5f7fa6', // dusty blue
  extends: '#8c74b0', // muted violet
  inherits: '#7a68a6', // muted violet (darker)
  implements: '#a4739e', // muted mauve
  method: '#a4739e', // muted mauve
  decorator: '#b57fa0', // muted rose
  rationale_for: '#bda15e', // muted ochre
  semantically_similar_to: '#9a80bf', // muted lavender
};

/** Fallback hue for a graphify verb absent from `GRAPHIFY_RELATION_COLOR`. */
export const GRAPHIFY_RELATION_FALLBACK_COLOR = '#7d8794';

/**
 * graphify-native edges share one stroke treatment so provenance still reads
 * even where a hue happens to sit near a mechanism hue. Mirrors the
 * `MECHANISM_STYLE` value space.
 */
export const GRAPHIFY_RELATION_STYLE: 'solid' | 'dashed' | 'dotted' = 'dashed';

/** Resolve an edge's stroke color from its provenance + verb. */
export function edgeColor(
  edge: Pick<SubsystemComponentEdge, 'mechanism' | 'provenance'>,
): string {
  if (edge.provenance === 'graphify') {
    return (
      GRAPHIFY_RELATION_COLOR[edge.mechanism] ?? GRAPHIFY_RELATION_FALLBACK_COLOR
    );
  }
  return (
    MECHANISM_COLOR[edge.mechanism as SubsystemEdgeMechanism] ??
    MECHANISM_FALLBACK_COLOR
  );
}

/** Resolve an edge's dash treatment from its provenance + verb. */
export function edgeStrokeStyle(
  edge: Pick<SubsystemComponentEdge, 'mechanism' | 'provenance'>,
): 'solid' | 'dashed' | 'dotted' {
  if (edge.provenance === 'graphify') return GRAPHIFY_RELATION_STYLE;
  return MECHANISM_STYLE[edge.mechanism as SubsystemEdgeMechanism] ?? 'solid';
}

/**
 * Region colors for process boundaries in the aggregate graph. Kept separate
 * from MECHANISM_COLOR on purpose: that palette encodes edge semantics on thin
 * arrowed strokes, this one encodes containment on wide filled regions, and a
 * shared hue would make the two readings ambiguous.
 */
export const BOUNDARY_COLOR: readonly string[] = [
  '#6c9eff', // blue
  '#3fb8a0', // teal
  '#8fbf5f', // green
  '#d9a441', // amber
  '#d67ab1', // magenta
  '#9d7fe0', // violet
  '#e8705f', // coral
  '#4fb0d4', // sky
  '#c2a83c', // olive
  '#a876c8', // orchid
  '#d1487f', // crimson
  '#a3c94f', // lime
];

/** Stable 32-bit hash (FNV-1a plus a final mix) so low bits still spread. */
function hashBoundaryKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return h >>> 0;
}

/**
 * Assign each process boundary key a color from BOUNDARY_COLOR.
 *
 * A bare `hash % palette.length` collides constantly once a repo has more than
 * a handful of processes — unrelated boundaries end up the same hue, which
 * defeats the point of coding them at all. So the hash only picks the
 * *preferred* slot and collisions probe forward to the next free one, with
 * keys visited in sorted order to keep the result deterministic. Distinct
 * boundaries therefore never share a color unless the key count exceeds the
 * palette, and past that point the least-used hue wins rather than an
 * arbitrary one, so the busiest boundaries keep unique colors longest.
 *
 * Assignment depends on the key set, so filtering the graph can reshuffle
 * hues. That is the deliberate trade: the legend is always on screen, whereas
 * a stable-but-colliding mapping is unreadable.
 */
export function assignBoundaryColors(keys: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const owners = new Map<string, number>();
  for (const key of [...keys].sort()) {
    if (out.has(key)) continue;
    const start = hashBoundaryKey(key) % BOUNDARY_COLOR.length;
    let picked: string | undefined;
    for (let i = 0; i < BOUNDARY_COLOR.length; i++) {
      const candidate = BOUNDARY_COLOR[(start + i) % BOUNDARY_COLOR.length]!;
      if (owners.get(candidate)) continue;
      picked = candidate;
      break;
    }
    // Palette exhausted: share the least-used hue, ties going to the earlier
    // slot so the result stays deterministic.
    if (!picked) {
      picked = BOUNDARY_COLOR.reduce((a, b) =>
        (owners.get(a) ?? 0) <= (owners.get(b) ?? 0) ? a : b,
      )!;
    }
    owners.set(picked, (owners.get(picked) ?? 0) + 1);
    out.set(key, picked);
  }
  return out;
}

/** Low-alpha fill for a boundary region, from its assigned color. */
export function boundaryFill(color: string, alpha = '1f'): string {
  return `${color}${alpha}`;
}

/** Mechanism → [description, verifiable-with-graphify]. Drives the "not
 *  directly verifiable" styling of edge labels. */
export const MECHANISM_DESCRIPTIONS: [SubsystemEdgeMechanism, string, boolean][] = [
  ['calls', 'function/method call (call graph edge)', true],
  ['uses', 'general dependency (import, call, or reference)', false],
  ['feeds', 'data flow: output feeds into input', false],
  ['produces', 'data flow: produces / outputs', false],
  ['writes', 'state access: mutates retained state', true],
  ['reads', 'state access: reads retained state', true],
  ['watches', 'observes retained state without owning it', false],
  ['registers-into', 'registration pattern', false],
];

/**
 * Single border/badge color for directory (folder) frames. Folders read as one
 * kind of container, so they share a neutral hue rather than hashing per-path
 * like modules / processes / packages. Host `boundaryColors` still overrides.
 */
export const FOLDER_FRAME_COLOR = '#7aa2d4';

/**
 * True when a boundary frame names a folder. `directory` frames always are.
 * A `module` frame is a folder when its key looks like a directory path — the
 * last segment has no file extension (the model has no explicit file/folder
 * flag, so this is a heuristic; `Dockerfile`-style extensionless files read as
 * folders).
 */
export function isFolderFrame(
  region: { kind: string; key: string } | undefined,
): boolean {
  if (!region) return false;
  if (region.kind === 'directory') return true;
  if (region.kind !== 'module') return false;
  const last = region.key.split('/').pop() ?? '';
  return last !== '' && !last.includes('.');
}

/** Package color palette (derived deterministically from the package name). */
export function packageColor(name: string): string {
  const palette = [
    '#0893d2',
    '#4ec9b0',
    '#ff6b35',
    '#b48ead',
    '#e3b341',
    '#5aa9e6',
  ];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}

/** Color per semantic role — applied ONLY to the role badge (top-right tab on
 *  nodes that carry a role). The node border stays construct-colored. Note:
 *  `service` currently equals the old class hex; harmless while role badges
 *  are the only surface using it, but pick a distinct value if roles ever
 *  take over node borders. */
export const ROLE_COLOR: Record<SubsystemComponentRole, string> = {
  entry: '#c0c0c0', // silver — boundary element
  service: '#0893d2', // blue — external system
};

/**
 * Brand color for the left construct/stereotype badge when a framework owns
 * the label (e.g. a React `UI component`). Node border stays construct-colored.
 */
export const FRAMEWORK_BADGE_COLOR: Record<string, string> = {
  react: '#61dafb', // React cyan
};

export const ROLE_LABEL: Record<SubsystemComponentRole, string> = {
  entry: 'entry',
  service: 'service',
};

/**
 * Border accent for `deprecated: true` — the claim was real, its source is gone.
 * A desaturated slate rather than true silver: role badges already own silver
 * (`ROLE_COLOR.entry`), and a retired claim should not read as a boundary
 * element. Transitional state — a cleanup pass removes the node.
 */
export const DEPRECATED_COLOR = '#6b7280'; // slate — retired, awaiting removal

/** Right-badge label + accent for `deprecated: true`; null when not deprecated. */
export function deprecatedBadgeLabel(component: { deprecated?: boolean }): string | null {
  return component.deprecated === true ? 'deprecated' : null;
}

export function deprecatedBadgeColor(component: {
  deprecated?: boolean;
}): string | null {
  return component.deprecated === true ? DEPRECATED_COLOR : null;
}

/**
 * Top-right badge label: the role, when set. Returns null otherwise.
 */
export function rightBadgeLabel(component: {
  role?: SubsystemComponentRole;
}): string | null {
  if (component.role != null) return ROLE_LABEL[component.role];
  return null;
}

/** Color for the top-right role badge. */
export function rightBadgeColor(component: {
  role?: SubsystemComponentRole;
}): string | null {
  if (component.role != null) return ROLE_COLOR[component.role];
  return null;
}

/** Display label per store `storage` backing. */
export const STORAGE_LABEL: Record<string, string> = {
  memory: 'memory',
  disk: 'disk',
  external: 'db',
};

/** Right-badge accent per store `storage` backing — retention reads as its
 *  own hue so memory / disk / db are scannable from far on a canvas. */
export const STORAGE_COLOR: Record<string, string> = {
  memory: '#5aa9e6', // sky — process-lifetime RAM
  disk: '#e3b341', // amber — this process on the filesystem
  external: '#c46fd8', // violet — mediated by another system (db/service)
};

function storeStorage(component: {
  declaration?: AnyComponentDetail;
}): string | undefined {
  return component.declaration?.kind === 'store'
    ? component.declaration.storage
    : undefined;
}

/** Top-right storage badge for `construct: 'store'` nodes with an authored
 *  `storage` declaration — how the retained state is backed. Sits beside the
 *  role badge (storage is orthogonal to topology). Null otherwise. */
export function storageBadgeLabel(component: {
  construct: SubsystemComponentConstruct;
  declaration?: AnyComponentDetail;
}): string | null {
  if (component.construct !== 'store') return null;
  const storage = storeStorage(component);
  return storage ? (STORAGE_LABEL[storage] ?? storage) : null;
}

export function storageBadgeColor(component: {
  construct: SubsystemComponentConstruct;
  declaration?: AnyComponentDetail;
}): string | null {
  if (component.construct !== 'store') return null;
  const storage = storeStorage(component);
  return storage ? (STORAGE_COLOR[storage] ?? null) : null;
}

/**
 * Primary badge text for a node: prefer framework stereotype over the
 * language construct so a React UI unit reads as "component" / "hook"
 * rather than "function". When both framework and stereotype are set,
 * show `framework · stereotype` (e.g. `react · hook`) — except a React
 * component, which reads `UI component` beside the React mark. A custom
 * entity wears its `entityKind` (Person/agent/queue) as the badge. An external
 * that names a resource of a kind we know reads as that kind (`GitHub App`)
 * rather than `external`.
 */
export function constructBadgeLabel(component: {
  construct: SubsystemComponentConstruct;
  framework?: string;
  stereotype?: string;
  entityKind?: string;
  declaration?: AnyComponentDetail;
}): string {
  if (component.construct === 'custom_entity' && component.entityKind) {
    return component.entityKind;
  }
  const resourceNoun = externalResourceView(component)?.descriptor?.noun;
  if (resourceNoun) return resourceNoun;
  const constructLabel =
    component.construct === 'type_alias'
      ? 'type alias'
      : component.construct === 'custom_entity'
        ? 'custom entity'
        : component.construct;
  if (component.stereotype && component.framework) {
    // The React mark already names the framework, so its component reads as
    // what it is. Other React stereotypes (a hook is not UI) keep the pair.
    if (component.framework === 'react' && component.stereotype === 'component') {
      return 'UI component';
    }
    return `${component.framework} · ${component.stereotype}`;
  }
  if (component.stereotype) return component.stereotype;
  return constructLabel ?? '';
}

/**
 * Left-badge accent: framework brand when the badge shows a framework
 * stereotype (e.g. React cyan for a React `UI component`); otherwise null so
 * the caller falls back to construct color. Border stays construct-colored.
 */
export function constructBadgeColor(component: {
  framework?: string;
  stereotype?: string;
}): string | null {
  if (component.framework == null || component.stereotype == null) return null;
  return FRAMEWORK_BADGE_COLOR[component.framework] ?? null;
}

/** Default CSS floor for component nodes (padding aside). */
export const NODE_CSS_MIN_WIDTH = 200;
/** @deprecated Retained for deep-import compatibility; the new layout uses inline rows. */
export const BADGE_EDGE_INSET = 5;
/** Measured component-node height: primary icon row, name, and optional identity. */
export const COMPONENT_NODE_HEIGHT = 96;
/** Height of an in-node secondary badge, and the flex gap above its row. */
export const SECONDARY_BADGE_HEIGHT = 22;
const SECONDARY_ROW_GAP = 8;
/** Horizontal padding (16px per side) plus the widest border (4px). */
const NODE_HORIZONTAL_CHROME = 36;
/** Primary icon slot and the gap before its inline label. */
const PRIMARY_ICON_SLOT = 24;
const PRIMARY_LABEL_GAP = 6;
/** The open-resource button at the end of the primary row. */
export const PRIMARY_OPEN_BUTTON_SIZE = 22;
/** Secondary icon, label gap, and box chrome (padding + border). */
const SECONDARY_ICON_SIZE = 14;
const SECONDARY_LABEL_GAP = 5;
const SECONDARY_BOX_CHROME = 20;
const SECONDARY_BADGE_GAP = 6;
/** Approx monospace uppercase advance incl. letter-spacing. */
const BADGE_CHAR_WIDTH = 8.5;

/** Estimated rendered width of a secondary text badge, including its box. */
export function estimateBadgeLabelWidth(label: string): number {
  return (label?.length ?? 0) * BADGE_CHAR_WIDTH + SECONDARY_BOX_CHROME;
}

/** Vertical chrome above the title: border (2px × 2), top padding, icon row, gap. */
const NODE_TITLE_TOP = 4 + 14 + 24 + 8;
/** Title line box (16px × 1.2) and its widest plausible glyph advance. */
const TITLE_LINE_HEIGHT = 19.2;
const TITLE_CHAR_WIDTH = 9.7;
/** Identity line under the title: flex gap, 1px margin, 12px text line. */
const IDENTITY_LINE_HEIGHT = 8 + 1 + 15;
/** Breathing room under a node's last row (title, identity line or badges). */
const NODE_BOTTOM_PAD = 12;

/** True when the node draws its code identity as a second line under the title. */
export function showsIdentityLine(component: {
  construct: SubsystemComponentConstruct;
  symbol?: string;
  name?: string;
  file?: string;
  stereotype?: string;
}): boolean {
  if (!component.symbol) return false;
  const displayName = deriveNameFromSymbol(
    component.symbol,
    component.construct,
    component.name,
    component.file,
    component.stereotype,
  );
  return component.symbol !== displayName.replace(/ ?\{\}$/, '').replace(/\(\)$/, '');
}

/**
 * Height of a component node: sized to its rows — title lines, the identity
 * line when shown, and the secondary badge row (storage, role, deprecation)
 * when it carries any — with a little room under the last one, and never
 * shorter than `COMPONENT_NODE_HEIGHT`. So a one-line title keeps the standard
 * height, and a title that wraps grows the node instead of crowding its bottom
 * edge. `width` is the node's laid-out width, used to estimate the wrap.
 */
export function componentNodeHeight(
  component: Parameters<typeof nodeMinWidthForBadges>[0] &
    Parameters<typeof showsIdentityLine>[0],
  width?: number,
): number {
  const hasSecondary =
    storageBadgeLabel(component) != null ||
    rightBadgeLabel(component) != null ||
    deprecatedBadgeLabel(component) != null;
  const displayName = deriveNameFromSymbol(
    component.symbol,
    component.construct,
    component.name,
    component.file,
    component.stereotype,
  );
  // Padding plus the widest border on both sides (4px when selected), so a
  // title that only just fits a 2px-bordered node is still counted as wrapping.
  const inner = (width ?? nodeMinWidthForBadges(component)) - (32 + 8);
  const titleLines = Math.max(
    1,
    Math.ceil((displayName.length * TITLE_CHAR_WIDTH) / Math.max(1, inner)),
  );
  const content =
    NODE_TITLE_TOP +
    titleLines * TITLE_LINE_HEIGHT +
    (showsIdentityLine(component) ? IDENTITY_LINE_HEIGHT : 0) +
    (hasSecondary ? SECONDARY_ROW_GAP + SECONDARY_BADGE_HEIGHT : 0);
  return Math.max(COMPONENT_NODE_HEIGHT, Math.ceil(content + NODE_BOTTOM_PAD));
}

/**
 * Minimum node width for the new icon-plus-label layout. The primary row and
 * secondary cluster are separate rows, so their widths are independent
 * constraints rather than one combined left/right pair.
 */
export function nodeMinWidthForBadges(component: {
  construct: SubsystemComponentConstruct;
  framework?: string;
  stereotype?: string;
  role?: SubsystemComponentRole;
  deprecated?: boolean;
  entityKind?: string;
  declaration?: AnyComponentDetail;
}): number {
  const primaryLabel = constructBadgeLabel(component);
  const primaryTextWidth = Math.max(0, estimateBadgeLabelWidth(primaryLabel) - SECONDARY_BOX_CHROME);
  // Reserved whenever the resource has a page, whether or not the host can
  // open one: the layout must not depend on a callback.
  const openButtonWidth = externalResourceView(component)?.links.length
    ? PRIMARY_LABEL_GAP + PRIMARY_OPEN_BUTTON_SIZE
    : 0;
  const primaryWidth = PRIMARY_ICON_SLOT + PRIMARY_LABEL_GAP + primaryTextWidth + openButtonWidth;
  const secondaryLabels = [
    storageBadgeLabel(component),
    rightBadgeLabel(component),
    deprecatedBadgeLabel(component),
  ].filter((label): label is string => label != null);
  const secondaryWidth = secondaryLabels.reduce(
    (width, label) =>
      width +
      SECONDARY_BADGE_GAP +
      SECONDARY_ICON_SIZE +
      SECONDARY_LABEL_GAP +
      Math.max(0, estimateBadgeLabelWidth(label) - SECONDARY_BOX_CHROME) +
      SECONDARY_BOX_CHROME,
    0,
  );
  return Math.max(
    NODE_CSS_MIN_WIDTH,
    primaryWidth + NODE_HORIZONTAL_CHROME,
    secondaryWidth + NODE_HORIZONTAL_CHROME,
  );
}

/**
 * Convert a subsystem graph document into React Flow nodes. Components that
 * carry a `module` get a `parentId` pointing at their module frame
 * (`module:<path>`); otherwise a `process` stamps `process:<process>`.
 * Package (`purl`) parents are stamped later in `buildSubsystemGraph` only
 * when package frames are kept. Module frames may nest under process →
 * package. The initial grid clusters by `module ?? process ?? purl`; ELK
 * then refines with compound layout.
 */
export function convertSubsystemToNodes(
  doc: Pick<SubsystemModelDocument, 'components' | 'trails'>,
  opts: { maxNodeWidth?: number } = {},
): SubsystemGraphNode[] {
  const { maxNodeWidth } = opts;
  // Cluster for the pre-ELK grid: module (source file) → process (runtime)
  // → purl (package identity).
  const byPkg = new Map<string, SubsystemComponent[]>();
  for (const c of doc.components) {
    const regionKey = c.module ?? c.process ?? c.purl;
    const list = byPkg.get(regionKey) ?? [];
    list.push(c);
    byPkg.set(regionKey, list);
  }

  const nodes: SubsystemGraphNode[] = [];
  const COLS = 2;
  const COL_W = 240;
  const ROW_H = 150;
  const PAD = 30;
  const GROUP_GAP = 60;

  let cursorY = PAD;
  for (const comps of byPkg.values()) {
    const rows = Math.ceil(comps.length / COLS);
    const heightPx = ROW_H * rows;

    comps.forEach((c, i) => {
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      // Estimate rendered node width from the longest text line so ELK reserves
      // the right space (names can wrap, so we cap at the configurable max).
      const text = [c.symbol, c.name, c.file?.split('/').pop() ?? '']
        .filter((t): t is string => !!t)
        .sort((a, b) => b.length - a.length)[0];
      const cap = maxNodeWidth ?? 300;
      const textWidth = Math.min(cap, Math.max(60, (text?.length ?? 10) * 8));
      // Account for the primary icon row, secondary badge cluster, and the
      // node's horizontal padding/border so ELK ports match rendered bounds.
      const cssMinWidth = nodeMinWidthForBadges(c);
      const cssPadding = 32; // 16px horizontal padding per side
      const cssBorder = 4; // 2px border each side
      const rawWidth = Math.max(cssMinWidth, textWidth + cssPadding + cssBorder);
      const nodeWidth = Math.max(cssMinWidth, Math.min(cap, rawWidth));
      const moduleKey = c.module?.trim();
      const processKey = c.process?.trim();
      const parentId = moduleKey
        ? moduleGroupNodeId(moduleKey)
        : processKey
          ? processGroupNodeId(processKey)
          : undefined;
      nodes.push({
        id: c.alias,
        type: 'subsystem-component',
        ...(parentId ? { parentId } : {}),
        position: { x: PAD + col * COL_W, y: cursorY + row * ROW_H },
        width: nodeWidth,
        height: componentNodeHeight(c, nodeWidth),
        data: { component: c },
      });
    });
    cursorY += heightPx + PAD * 2 + GROUP_GAP;
  }
  return nodes;
}

/**
 * Convert boundary regions into React Flow parent (group) nodes. Nesting
 * (package → process → module) is stamped via `parentId` on groups.
 * Positions/sizes are placeholders — ELK compound layout overwrites them.
 */
export function convertSubsystemToGroups(
  doc: Pick<SubsystemModelDocument, 'components'>,
  opts: BoundaryFrameOptions = {},
): SubsystemGraphNode[] {
  return buildBoundaryLayoutGroups(doc, opts).map((g) => ({
    id: g.id,
    type: 'subsystem-group' as const,
    position: { x: 0, y: 0 },
    width: 400,
    height: 300,
    ...(g.parentId ? { parentId: g.parentId } : {}),
    data: { region: g.region },
  }));
}

/**
 * Rank node ids for same-layer ordering: every alias in first-appearance order
 * across the trails' steps (`from` before `to`, trail by trail), then any
 * remaining id in the order given. Ids the trails name but the graph lacks are
 * skipped so ranks stay dense.
 */
export function trailLayoutOrder(
  trails: readonly SubsystemTrail[] | undefined,
  nodeIds: readonly string[],
): Map<string, number> {
  const known = new Set(nodeIds);
  const order = new Map<string, number>();
  const rank = (alias: string) => {
    // A target that is not a component is drawn as an `external:` stub.
    const id = known.has(alias) ? alias : `external:${alias}`;
    if (known.has(id) && !order.has(id)) order.set(id, order.size);
  };
  for (const trail of trails ?? []) {
    for (const step of trail.steps) {
      rank(step.from);
      rank(step.to);
    }
  }
  for (const id of nodeIds) rank(id);
  return order;
}

/**
 * Convert a subsystem graph document into React Flow edges. Edges whose target
 * is an external label (not a component alias) point at a synthetic stub so the
 * relationship is visible without a member node.
 */
export function convertSubsystemToEdges(
  doc: Pick<SubsystemModelDocument, 'components' | 'trails'>,
  graphifyRelations: readonly SubsystemGraphifyRelation[] = [],
): SubsystemGraphEdge[] {
  const compAliases = new Set(doc.components.map((c) => c.alias));
  const edges: SubsystemGraphEdge[] = [];

  for (const e of deriveGraphEdges({ ...doc, graphifyRelations })) {
    const color = edgeColor(e);
    const style = edgeStrokeStyle(e);
    // If `to` is a real component, connect directly; otherwise point at a stub node.
    const isExternal = !compAliases.has(e.to);
    const targetId = isExternal ? `external:${e.to}` : e.to;

    edges.push({
      id: e.id,
      source: e.from,
      target: targetId,
      data: {
        mechanism: e.mechanism,
        provenance: e.provenance,
        refs: e.refs,
        line: e.line,
        confidence: e.confidence,
        context: e.context,
      },
      type: 'subsystem-edge',
      // The value of `MarkerType.ArrowClosed`, written out so this module only
      // takes types from the graph library and can run without it.
      markerEnd: { type: 'arrowclosed' as MarkerType.ArrowClosed, color, width: 32, height: 32 },
      style: { color, stroke: color, strokeDasharray: style === 'dashed' ? '6 4' : undefined },
      // `label` feeds ELK's label-space reservation only; the visible label is
      // rendered by the custom SubsystemEdge as an HTML overlay.
      label: e.mechanism,
      // Mechanism label rendered via the custom SubsystemEdge (an HTML overlay
      // above the SVG edges, so it can't be hidden behind other edge lines).
    });
  }
  return edges;
}

/** Stable key for layout-affecting graph fields (ignores declarationSpan, etc.). */
export function subsystemGraphLayoutKey(
  doc: Pick<SubsystemModelDocument, 'components' | 'trails'> & {
    graphifyRelations?: readonly SubsystemGraphifyRelation[];
  },
): string {
  const components = doc.components
    .map(({ alias, purl, name, symbol, construct, file, purpose, process, module }) =>
      [alias, purl, name, symbol ?? '', construct, file, purpose ?? '', process ?? '', module ?? ''].join('\0'))
    .sort()
    .join('\n');
  const edgeKey = deriveGraphEdges(doc)
    .map(({ id, from, to, mechanism }) => [id, from, to, mechanism].join('\0'))
    .sort()
    .join('\n');
  return `${components}|${edgeKey}`;
}

/**
 * ELK `elk.direction` for a requested flow direction.
 *
 * Edge-less containment graphs have no flow to orient: a RIGHT layout stacks
 * disconnected top-level frames in one long vertical column, while DOWN places
 * those sibling frames along the horizontal axis and stacks each frame's
 * members vertically. That containment treatment wins in both modes.
 */
export function elkDirectionFor(
  layoutDirection: SubsystemLayoutDirection,
  hasEdges: boolean,
): 'RIGHT' | 'DOWN' {
  if (!hasEdges) return 'DOWN';
  return layoutDirection === 'vertical' ? 'DOWN' : 'RIGHT';
}

/**
 * Fold the collapsed boundary frames down to cards.
 *
 * A collapsed frame stops being an ELK parent and becomes a leaf the size of a
 * container card (`NODE_W` × `NODE_H`). Its members — and every frame nested
 * inside it — leave the graph, and the edges that touched them are re-targeted
 * at the card: one line per (source, target, mechanism), so a frame with a
 * dozen calls into another reads as one `calls` line rather than a dozen. A
 * line that starts and ends inside the same collapsed frame folds into nothing.
 *
 * Only card frames (process / package) collapse; a module or directory id in
 * `collapsedIds` is ignored. A frame nested inside a collapsed frame is swallowed
 * by it, whatever its own state — the outer card is the only thing drawn.
 *
 * Pure: hands back new arrays and leaves the inputs alone.
 */
export function collapseBoundaryGroups(
  nodes: readonly SubsystemGraphNode[],
  edges: readonly SubsystemGraphEdge[],
  groups: readonly BoundaryLayoutGroup[],
  collapsedIds: ReadonlySet<string>,
): {
  nodes: SubsystemGraphNode[];
  edges: SubsystemGraphEdge[];
  groups: BoundaryLayoutGroup[];
  /** The regions folded to cards, for callers that list every region drawn. */
  collapsedRegions: SubsystemProcessRegion[];
} {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const childrenOf = new Map<string, BoundaryLayoutGroup[]>();
  for (const g of groups) {
    if (!g.parentId) continue;
    const list = childrenOf.get(g.parentId) ?? [];
    list.push(g);
    childrenOf.set(g.parentId, list);
  }
  const isInsideCollapsed = (g: BoundaryLayoutGroup): boolean => {
    let p = g.parentId ? byId.get(g.parentId) : undefined;
    while (p) {
      if (collapsedIds.has(p.id) && isCardFrame(p.region)) return true;
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    return false;
  };
  // The outermost collapsed card frames: the ones actually drawn as cards.
  const roots = groups.filter(
    (g) => collapsedIds.has(g.id) && isCardFrame(g.region) && !isInsideCollapsed(g),
  );
  if (roots.length === 0) {
    return { nodes: [...nodes], edges: [...edges], groups: [...groups], collapsedRegions: [] };
  }

  // alias (or swallowed group id) → the card that now stands for it.
  const foldedInto = new Map<string, string>();
  const removedGroupIds = new Set<string>();
  for (const root of roots) {
    const stack = [root];
    while (stack.length > 0) {
      const g = stack.pop()!;
      removedGroupIds.add(g.id);
      foldedInto.set(g.id, root.id);
      for (const alias of g.memberAliases) foldedInto.set(alias, root.id);
      for (const child of childrenOf.get(g.id) ?? []) stack.push(child);
    }
  }

  const keptGroups: BoundaryLayoutGroup[] = groups
    .filter((g) => !removedGroupIds.has(g.id))
    .map((g) => {
      // A kept frame that held members of a collapsed card now holds the card.
      const members: string[] = [];
      const seen = new Set<string>();
      for (const alias of g.memberAliases) {
        const id = foldedInto.get(alias) ?? alias;
        if (seen.has(id)) continue;
        seen.add(id);
        members.push(id);
      }
      return { ...g, memberAliases: members };
    });

  const cards: SubsystemGraphNode[] = roots.map((root) => ({
    id: root.id,
    type: 'subsystem-group' as const,
    position: { x: 0, y: 0 },
    width: NODE_W,
    height: NODE_H,
    ...(root.parentId && !removedGroupIds.has(root.parentId) ? { parentId: root.parentId } : {}),
    data: { region: root.region, collapsed: true },
    draggable: false,
  }));
  const keptNodes = nodes.filter((n) => !foldedInto.has(n.id));

  // Re-target and fold the edges. First occurrence keeps its id when neither
  // endpoint moved, so an untouched edge stays addressable by its original id
  // (trail-step highlighting keys off it).
  const folded = new Map<string, SubsystemGraphEdge>();
  const out: SubsystemGraphEdge[] = [];
  for (const e of edges) {
    const source = foldedInto.get(e.source) ?? e.source;
    const target = foldedInto.get(e.target) ?? e.target;
    if (source === target && (foldedInto.has(e.source) || foldedInto.has(e.target))) continue;
    const moved = source !== e.source || target !== e.target;
    if (!moved) {
      out.push(e);
      continue;
    }
    const mechanism = e.data?.mechanism ?? 'uses';
    const key = `${source}\0${target}\0${mechanism}`;
    const existing = folded.get(key);
    if (existing) {
      const refs = [...(existing.data?.refs ?? []), ...(e.data?.refs ?? [])];
      const prev = existing.data as SubsystemGraphEdgeData;
      existing.data = {
        ...prev,
        refs: refs.length > 0 ? [...new Set(refs)] : undefined,
        rolledUp: (prev.rolledUp ?? 1) + 1,
        rolledUpIds: [...(prev.rolledUpIds ?? []), e.id],
      };
      continue;
    }
    const rolled: SubsystemGraphEdge = {
      ...e,
      id: derivedGraphEdgeId(source, target, mechanism as SubsystemEdgeMechanism),
      source,
      target,
      data: { ...(e.data as SubsystemGraphEdgeData), rolledUp: 1, rolledUpIds: [e.id] },
    };
    folded.set(key, rolled);
    out.push(rolled);
  }

  return {
    nodes: [...keptNodes, ...cards],
    edges: out,
    groups: keptGroups,
    collapsedRegions: roots.map((r) => r.region),
  };
}
/**
 * Build the full React Flow graph (nodes + edges) using **ELK auto-layout** to
 * position every node (including external stub targets), so the graph is
 * layered with minimized crossings.
 */
export async function buildSubsystemGraph(
  doc: Pick<SubsystemModelDocument, 'components' | 'trails'>,
  opts: {
    maxNodeWidth?: number;
    showEdgeLabels?: boolean;
    measuredWidths?: Map<string, number>;
    measuredHeights?: Map<string, number>;
    /** graphify-native relations to merge into the display graph, drawn with
     *  the separate graphify palette. Display-only; never authored. */
    graphifyRelations?: readonly SubsystemGraphifyRelation[];
    /**
     * Order same-layer nodes by `component.line` (ascending) instead of ELK's
     * crossing-minimizer. Only meaningful when components carry a `line` — and
     * callers are expected to stamp `line` with the RELEVANT site for their
     * graph (e.g. a symbol-focused view stamps each callee with the center's
     * call-site line, not the callee's declaration line).
     * @default false
     */
    orderByLine?: boolean;
    /**
     * Flow direction of the layered layout. `horizontal` (default) lays layers
     * left-to-right, `vertical` top-to-bottom. Edge-less containment graphs
     * keep their DOWN + grid treatment either way.
     * @default 'horizontal'
     */
    layoutDirection?: SubsystemLayoutDirection;
    /**
     * Boundary group node ids (see `boundaryGroupNodeId`) drawn collapsed — as a
     * container card with its members folded away and their lines rolled up
     * onto it. Only card frames (process / package) collapse. With
     * `cardFramesCollapsed`, the set lists the frames drawn *open* instead.
     */
    collapsedGroupIds?: ReadonlySet<string>;
    /** Start every card frame collapsed; `collapsedGroupIds` then names the exceptions. */
    cardFramesCollapsed?: boolean;
  } & BoundaryFrameOptions = {},
): Promise<{
  nodes: SubsystemGraphNode[];
  edges: SubsystemGraphEdge[];
  regions: SubsystemProcessRegion[];
  /**
   * Absolute flow-coord rect per node id (leaves + groups), same space as each
   * edge's `elkPathPoints`. Lets the camera union node rects with a routed edge
   * without mixing React Flow's parent-relative child positions in.
   */
  absoluteRects: Map<string, { x: number; y: number; width: number; height: number }>;
}> {
  const {
    maxNodeWidth,
    showEdgeLabels,
    measuredWidths,
    measuredHeights,
    showSingletonFrames,
    packageFrames,
    moduleNesting,
    graphifyRelations,
    orderByLine = false,
    layoutDirection = 'horizontal',
    codeProcessKeys,
    regionDetails,
    collapsedGroupIds,
    cardFramesCollapsed = false,
  } = opts;
  const frameOpts: BoundaryFrameOptions = {
    showSingletonFrames,
    packageFrames,
    moduleNesting,
  };
  const nodes = convertSubsystemToNodes(doc, { maxNodeWidth });
  const edges = convertSubsystemToEdges(doc, graphifyRelations);
  // Nested boundary tree: package → process → module → leaves.
  const layoutGroups = buildBoundaryLayoutGroups(doc, frameOpts);
  // Demote host-judged code regions after grouping (both nesting variants
  // return through this call), keeping `kind` intact so ids and issue
  // targeting still read the process claim.
  if (codeProcessKeys?.size) {
    for (const g of layoutGroups) {
      if (g.region.kind === 'process' && codeProcessKeys.has(g.region.key)) {
        g.region = { ...g.region, chrome: 'package' };
      }
    }
  }
  // Card frames carry C4 facts in their header. The host's word wins; a region
  // it says nothing about reads its technology off its members.
  {
    const componentByAlias = new Map(doc.components.map((c) => [c.alias, c]));
    for (const g of layoutGroups) {
      if (!isCardFrame(g.region)) continue;
      const details = regionDetails?.[g.region.key];
      const technology =
        details?.technology ??
        deriveRegionTechnology(
          g.region.memberAliases
            .map((alias) => componentByAlias.get(alias))
            .filter((c): c is SubsystemComponent => c != null),
        );
      g.region = {
        ...g.region,
        ...(technology != null && { technology }),
        ...(details?.description != null && { description: details.description }),
        ...(details?.containerKind != null && { containerKind: details.containerKind }),
      };
    }
  }
  const regionIds = new Set(layoutGroups.map((g) => g.id));
  const byAlias = new Map(doc.components.map((c) => [c.alias, c]));

  // Resolve leaf parentIds against kept frames: module → process → package.
  // Stamp package parents here (not in convertSubsystemToNodes) so single-repo
  // graphs never provisionally parent under a package that will be dropped.
  for (const n of nodes) {
    if (n.type !== 'subsystem-component') continue;
    const parentId = (n as { parentId?: string }).parentId;
    if (parentId && regionIds.has(parentId)) continue;
    const comp = (n.data as SubsystemGraphNodeData).component ?? byAlias.get(n.id);
    const processKey = comp?.process?.trim();
    const processId = processKey ? processGroupNodeId(processKey) : undefined;
    if (processId && regionIds.has(processId)) {
      (n as { parentId?: string }).parentId = processId;
      continue;
    }
    const packageKey = comp ? componentPackageKey(comp) : undefined;
    const packageId = packageKey ? packageGroupNodeId(packageKey) : undefined;
    if (packageId && regionIds.has(packageId)) {
      (n as { parentId?: string }).parentId = packageId;
      continue;
    }
    if (parentId) delete (n as { parentId?: string }).parentId;
  }

  // External edge targets that aren't real components → create stub nodes so
  // cross-package edges have something to land on.
  const realAliases = new Set(doc.components.map((c) => c.alias));
  const externalIds: string[] = [];
  for (const e of deriveGraphEdges({ ...doc, graphifyRelations })) {
    if (!realAliases.has(e.to)) {
      const extId = `external:${e.to}`;
      if (!externalIds.includes(extId)) externalIds.push(extId);
    }
  }
  for (const extId of externalIds) {
      const label = extId.replace(/^external:/, '');
      const extTextWidth = Math.min(300, Math.max(150, label.length * 8));
      nodes.push({
        id: extId,
        type: 'subsystem-component',
        position: { x: 0, y: 0 },
        width: Math.max(150, extTextWidth + 24),
      height: 60,
      data: {
        component: {
          alias: extId,
          name: label,
          construct: 'external',
          purl: 'external',
          file: '',
          purpose: 'cross-package integration target (not a member node)',
        },
      },
      draggable: false,
    });
  }

  // Apply measured dimensions (second pass) so ELK gets the real node sizes.
  if (measuredWidths && measuredWidths.size > 0) {
    for (const n of nodes) {
      const mw = measuredWidths.get(n.id);
      if (mw) n.width = mw;
    }
  }
  if (measuredHeights && measuredHeights.size > 0) {
    for (const n of nodes) {
      const mh = measuredHeights.get(n.id);
      if (mh) n.height = mh;
    }
  }

  // Fold the collapsed frames to cards before layout: their members leave the
  // graph and their lines roll up onto the card, so ELK lays out what is drawn.
  let collapsedRegions: SubsystemProcessRegion[] = [];
  const toggled = collapsedGroupIds ?? new Set<string>();
  const collapsedSet = new Set(
    layoutGroups
      .filter((g) => isCardFrame(g.region) && toggled.has(g.id) !== cardFramesCollapsed)
      .map((g) => g.id),
  );
  if (collapsedSet.size > 0) {
    const folded = collapseBoundaryGroups(nodes, edges, layoutGroups, collapsedSet);
    nodes.splice(0, nodes.length, ...folded.nodes);
    edges.splice(0, edges.length, ...folded.edges);
    layoutGroups.splice(0, layoutGroups.length, ...folded.groups);
    collapsedRegions = folded.collapsedRegions;
  }
  const regions = [...layoutGroups.map((g) => g.region), ...collapsedRegions];

  // Same-layer order follows the trails: a component ranks by the first step
  // that mentions it, so a trail reads top-to-bottom (or left-to-right) as it
  // fans out. Components no trail touches follow in declaration order.
  const order = trailLayoutOrder(doc.trails, nodes.map((n) => n.id));
  for (const n of nodes) {
    const rank = order.get(n.id);
    if (rank !== undefined) (n.data as SubsystemGraphNodeData).layoutOrder = rank;
  }

  // ELK auto-layout: nested compound parents (process → module → leaves).
  let placedNodes = nodes;
  let labelPositions = new Map<string, { x: number; y: number }>();
  let elkPathStrings = new Map<string, string>();
  let elkPathPoints = new Map<string, { x: number; y: number }[]>();
  let absoluteRects = new Map<
    string,
    { x: number; y: number; width: number; height: number }
  >();
  if (nodes.length > 0) {
    try {
      const result = await computeElkLayout(nodes, edges, {
        routingStyle: 'orthogonal',
        // Edge-driven graphs flow left-to-right (or top-to-bottom when the
        // host asks for a vertical layout). With no edges (pure containment,
        // e.g. the static-topology layer) a RIGHT layout stacks disconnected
        // top-level frames in one vertical column; DOWN makes the layered pass
        // place those sibling frames along the horizontal axis while each
        // frame's members stack vertically. There is no flow to orient there,
        // so the containment treatment wins in both modes.
        direction: elkDirectionFor(layoutDirection, edges.length > 0),
        // Edge-less containment: fold the root frames into a column-major grid
        // so the shape reads closer to square than one long strip.
        reflowGrid: edges.length === 0,
        nodeSpacing: 60,
        edgeSpacing: 30,
        edgeNodeSpacing: 60,
        // With labels on, ELK's CENTER_LAYER strategy applies this spacing on
        // both sides of the label layer, so it IS the per-side clearance — the
        // label box itself is reserved separately in elkLayout. A large value
        // here would be counted twice. Labels off → ordinary layer gap.
        interLayerSpacing: showEdgeLabels === false ? 120 : EDGE_LABEL_SIDE_PADDING,
        endpointInset: EDGE_ARROW_INSET,
        preserveNodePositions: false,
        orderByLine,
        edgeLabels: showEdgeLabels === false ? { enabled: false } : { enabled: true, placement: 'CENTER' },
        groups: layoutGroups.map((g) =>
          isCardFrame(g.region)
            ? {
                id: g.id,
                memberIds: g.memberAliases,
                parentId: g.parentId,
                // A card frame wraps its label to two lines, so it needs no more
                // width than the container card it is drawn as.
                minWidth: NODE_W,
                // Reserve the header rows above the members and the card inset
                // around them — the same chrome a grown C4 container reserves,
                // so ELK's fit already clears it.
                padTop: OPEN_HEADER_PAD,
                padBottom: OPEN_SIDE_PAD,
                padX: OPEN_SIDE_PAD,
              }
            : {
                id: g.id,
                memberIds: g.memberAliases,
                parentId: g.parentId,
                // Modules collapse a long path to `first/…/last`, so they only
                // need room for the collapsed badge.
                minWidth: moduleMinWidthForBadge(g.region.label),
              },
        ),
        // Honour `showSingletonFrames`: a one-member process or module is
        // still a real boundary. `buildBoundaryLayoutGroups` already made
        // those regions claim their members, so keeping them here cannot
        // double-parent a leaf.
        keepSingletonGroups: showSingletonFrames === true,
      });
      const builtGroupIds = new Set(result.groupBounds.keys());
      // Parents before children — package, then process, then module frames.
      const packageGroupNodes: SubsystemGraphNode[] = [];
      const processGroupNodes: SubsystemGraphNode[] = [];
      const moduleGroupNodes: SubsystemGraphNode[] = [];
      for (const g of layoutGroups) {
        const bounds = result.groupBounds.get(g.id);
        if (!bounds) continue;
        const parentId =
          g.parentId && builtGroupIds.has(g.parentId) ? g.parentId : undefined;
        const group: SubsystemGraphNode = {
          id: g.id,
          type: 'subsystem-group',
          position: { x: bounds.x, y: bounds.y },
          width: Math.max(200, bounds.width),
          height: Math.max(160, bounds.height),
          ...(parentId ? { parentId } : {}),
          data: { region: g.region },
        };
        if (g.region.kind === 'package') packageGroupNodes.push(group);
        else if (g.region.kind === 'process') processGroupNodes.push(group);
        else moduleGroupNodes.push(group);
      }
      // Clear leaf parentIds that point at groups ELK dropped (components and
      // collapsed cards alike).
      for (const n of result.nodes as SubsystemGraphNode[]) {
        if (n.type !== 'subsystem-component' && !(n.data as SubsystemGroupNodeData).collapsed) continue;
        const parentId = (n as { parentId?: string }).parentId;
        if (parentId && !builtGroupIds.has(parentId)) {
          delete (n as { parentId?: string }).parentId;
        }
      }
      placedNodes = [
        ...packageGroupNodes,
        ...processGroupNodes,
        ...moduleGroupNodes,
        ...(result.nodes as SubsystemGraphNode[]),
      ];
      labelPositions = result.edgeLabelPositions;
      elkPathStrings = result.edgePaths;
      elkPathPoints = result.edgePathPoints;
      absoluteRects = result.absoluteRects;
    } catch (err) {
      // Fall back to the (unpositioned) grid if ELK is unavailable — still
      // emit multi-member frames so parentId targets exist.
      console.warn('[subsystem-graph] ELK layout failed, using manual positions:', err);
      const packageGroupNodes: SubsystemGraphNode[] = [];
      const processGroupNodes: SubsystemGraphNode[] = [];
      const moduleGroupNodes: SubsystemGraphNode[] = [];
      for (const g of layoutGroups) {
        const group: SubsystemGraphNode = {
          id: g.id,
          type: 'subsystem-group',
          position: { x: 0, y: 0 },
          width: Math.max(
            400,
            g.region.kind === 'module' || g.region.kind === 'directory'
              ? moduleMinWidthForBadge(g.region.label)
              : boundaryMinWidthForBadge(g.region.label),
          ),
          height: 300,
          ...(g.parentId ? { parentId: g.parentId } : {}),
          data: { region: g.region },
        };
        if (g.region.kind === 'package') packageGroupNodes.push(group);
        else if (g.region.kind === 'process') processGroupNodes.push(group);
        else moduleGroupNodes.push(group);
      }
      placedNodes = [
        ...packageGroupNodes,
        ...processGroupNodes,
        ...moduleGroupNodes,
        ...nodes,
      ];
    }
  }

  // Stamp ELK-computed label midpoints onto edge data so the overlay can
  // position labels at the actual path midpoint (not the node-center midpoint).
  for (const e of edges) {
    const pos = labelPositions.get(e.id);
    if (pos) {
      const d = (e as SubsystemGraphEdge).data as SubsystemGraphEdgeData;
      d.labelX = pos.x;
      d.labelY = pos.y;
    }
    const elkP = elkPathStrings.get(e.id);
    if (elkP) {
      const d = (e as SubsystemGraphEdge).data as SubsystemGraphEdgeData;
      d.elkPath = elkP;
    }
    const pts = elkPathPoints.get(e.id);
    if (pts && pts.length > 1) {
      const d = (e as SubsystemGraphEdge).data as SubsystemGraphEdgeData;
      d.pathLength = calculatePathLength(pts);
      d.elkPathPoints = pts;
    }
  }

  // ELK can return an edge with no sections without throwing, which nothing
  // else reports.
  const unrouted = unroutedEdgeIds(edges);
  if (unrouted.length > 0) {
    console.warn(
      `[subsystem-graph] ${unrouted.length}/${edges.length} edge(s) have no ELK path and will not render:`,
      unrouted,
    );
  }

  return { nodes: placedNodes, edges, regions, absoluteRects };
}

/**
 * Ids of shown edges that ELK left without a path. `SubsystemEdge` draws
 * `elkPath` with no fallback, so these edges are invisible on the canvas.
 * Hidden edges are skipped: they would not render either way.
 */
export function unroutedEdgeIds(
  edges: readonly { id: string; hidden?: boolean; data?: unknown }[],
): string[] {
  return edges
    .filter((e) => !e.hidden && !(e.data as SubsystemGraphEdgeData | undefined)?.elkPath)
    .map((e) => e.id);
}
