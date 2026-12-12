/**
 * Subsystem Model Types
 *
 * Two layers — do not conflate them:
 *
 * 1. **Portable document** (`SubsystemModelDocument`) — the shareable standard.
 *    Schema: `schemas/subsystem-model.schema.json`
 *    (`https://principal-ai.dev/schemas/subsystem-model.schema.json`).
 *
 * 2. **Hydrated envelope** (`SubsystemModelHydrated`) — portable document plus
 *    host/machine binding (local roots, provenance, store ids, verification).
 *    Used by viewers and stores; not part of the portable standard.
 *
 * Ontology: construct = what a node is, framework + stereotype = which
 * framework pattern it plays, role = where it sits, process = where it runs,
 * module = which source file/module the export belongs to.
 * Package (repo) frames are derived from component `purl` when a graph spans
 * multiple repos — there is no separate `package` field.
 * `symbol` is the code identity; `name` is the display label.
 */

/** What the node IS as a declaration. `module` is not an authored construct —
 *  a module is its own subsystem. `custom_entity` is an authored actor
 *  (Person / agent / queue), not code. */
export type SubsystemConstruct =
  | 'class'
  | 'function'
  | 'method'
  | 'interface'
  | 'type_alias'
  | 'enum'
  | 'store'
  | 'external'
  | 'custom_entity';

/** Where the node sits in the topology, orthogonal to construct. */
export type SubsystemComponentRole = 'entry' | 'service';

/**
 * Actor kind for `construct: custom_entity` (open string).
 * Examples: `Person`, `agent`, `queue`, `slack-channel`.
 * Only meaningful on custom entities.
 */
export type SubsystemEntityKind = string;

/**
 * Framework that owns a stereotype vocabulary (open string).
 * Examples: `react`, `vue`, `nestjs`, `django`, `spring`.
 * Empty when the node is language-only / framework-agnostic.
 */
export type SubsystemFramework = string;

/**
 * Framework-level pattern stamped on a language construct (open string).
 * Examples: `component`, `hook`, `middleware`, `controller`, `guard`.
 * Empty when no framework pattern applies. Pair with `framework` when set.
 */
export type SubsystemStereotype = string;

/**
 * Trail step mechanism — runtime seams with a `file:line` site.
 * Belongs on trail steps; graph edges for these are derived.
 */
export type SubsystemTrailMechanism =
  | 'calls'
  | 'uses'
  | 'feeds'
  | 'produces'
  | 'writes'
  | 'reads'
  | 'watches'
  | 'registers-into';

/**
 * Edge mechanism used by derived display edges / styling. Display edges are
 * derived from trail steps, so this is the trail mechanism.
 */
export type SubsystemEdgeMechanism = SubsystemTrailMechanism;

/**
 * @deprecated No longer used — verification now tracks at the model level
 * via `verifiedAtCommits`. Keeping the type temporarily for migration
 * compatibility; remove once all dependents have updated.
 */
export type SubsystemDeclarationProvenance = 'verified' | 'authored';

/**
 * Provenance for a deprecated component: which commit removed its source, and
 * why. Captured at deprecation time so the model carries its own explanation —
 * the badge that surfaces this must not need a git call to render.
 */
export interface SubsystemComponentRemoval {
  /** Short commit hash of the removal. */
  commit: string;
  /** That commit's subject line, e.g. "Remove topology relations; …". */
  reason?: string;
}

export type SubsystemDeclTokenKind =
  | 'keyword'
  | 'name'
  | 'member'
  | 'type'
  | 'punctuation'
  | 'string'
  | 'newline';

export interface SubsystemDeclToken {
  text: string;
  kind: SubsystemDeclTokenKind;
  /** Optional foreground when pre-tokenized for a theme. */
  color?: string;
}

/**
 * A content-addressed range of source — the model's identity primitive.
 *
 * A span is `startLine` + `endLine` + the hash of the normalized content
 * across that range. Every claim is *anchored* to a span: a component's
 * construct declaration (`declarationSpan`) and a trail step's runtime seam
 * (`span`) are the same shape. `file` / `purl` live on the owner, so a span is
 * a pure range + fingerprint.
 *
 * The hash is the identity: if live content re-hashes to `contentHash`, the
 * anchored code is byte-identical, which is what lets verification reason about
 * constructs rather than line changes.
 */
export interface SubsystemSourceSpan {
  /** 1-based first line of the construct/step within the owner's `file`. */
  startLine: number;
  /** 1-based last line, inclusive. Always `>= startLine`. */
  endLine: number;
  /**
   * SHA-256 of the normalized content across `[startLine, endLine]`, truncated
   * to 32 hex chars. Produced by `hashContentRange`.
   */
  contentHash: string;
}

export interface SubsystemParamInfo {
  name?: string;
  type: string;
  ref?: SubsystemReferenceInfo;
}

export interface SubsystemPropertyInfo {
  name: string;
  type?: string;
  typeRef?: SubsystemReferenceInfo;
  nodeId?: string;
}

export interface SubsystemMethodInfo {
  nodeId: string;
  name: string;
  parameters?: SubsystemParamInfo[];
  returnType?: string;
  returnTypeRef?: SubsystemReferenceInfo;
}

export interface SubsystemReferenceInfo {
  nodeId: string;
  name: string;
  context?: string;
  source_location?: string;
}

export interface SubsystemClassDeclaration {
  kind: 'class';
  methods: SubsystemMethodInfo[];
  properties: SubsystemPropertyInfo[];
  extends: string[];
  implements: string[];
}

export interface SubsystemFunctionDeclaration {
  kind: 'function';
  parameters: SubsystemParamInfo[];
  returnType?: string;
  returnTypeRef?: SubsystemReferenceInfo;
}

export interface SubsystemMethodDeclaration {
  kind: 'method';
  hostClass: string;
  parameters?: SubsystemParamInfo[];
  returnType?: string;
}

/** One generic type parameter, e.g. `T` or `K extends keyof StudioMessages`. */
export interface SubsystemTypeParamInfo {
  name: string;
  /** Constraint written after `extends` (or language equivalent). */
  constraint?: string;
}

/** A callable/function type: `(params) => returnType`. */
export interface SubsystemCallableTypeInfo {
  parameters?: SubsystemParamInfo[];
  returnType?: string;
}

/** One enum member, with its optional literal value. */
export interface SubsystemEnumMemberInfo {
  name: string;
  value?: string;
}

/**
 * Type-family declaration (interface / type alias / enum). Structured buckets
 * cover common shapes; `rhs` is the verbatim escape hatch when none fit.
 */
export interface SubsystemTypeDeclaration {
  kind: 'type';
  properties: SubsystemPropertyInfo[];
  /** Generic type parameters, e.g. `<K extends keyof StudioMessages>`. */
  generics?: SubsystemTypeParamInfo[];
  /** Callable type — `(params) => returnType`. */
  signature?: SubsystemCallableTypeInfo;
  /** Enum members (name, optional literal value). */
  enumMembers?: SubsystemEnumMemberInfo[];
  /** Alias whose RHS is a plain reference, e.g. `ServerSessionRow[]`. */
  aliasOf?: string;
  /** Simple union of alternatives, e.g. `'started' | 'stopped'`. */
  unionOf?: string[];
  /**
   * Verbatim RHS — escape hatch for shapes the structured fields can't
   * express. Wins over every shape above when set.
   */
  rhs?: string;
}

/**
 * Declaration for `construct: external` — a named dependency with no backing
 * source declaration (a remote API, a CLI, a third-party package). Authored,
 * never extracted.
 *
 * `label` is the short name shown in the declaration block; it falls back to the
 * component's `name` when absent, so a record may carry only `attributes`.
 * `attributes` are authored key/value pairs (endpoints, install commands, a db
 * path) rendered beneath the label, mirroring `custom_entity`.
 *
 * Both are optional because a bare "this depends on X" with nothing more to say
 * is a legitimate model — requiring an empty `attributes: []` would be padding
 * for its own sake.
 */
export interface SubsystemExternalDeclaration {
  kind: 'external';
  label?: string;
  attributes?: SubsystemCustomEntityAttribute[];
  /**
   * The concrete thing at a provider this external *is* — a GitHub App, a
   * Stripe webhook endpoint. Absent for a bare "depends on X".
   */
  resource?: SubsystemExternalResource;
}

/**
 * Names one resource at a provider, so a view can say what an external is,
 * link to it, and later join a live observation to it.
 *
 * The same identity an infra resource and a C4 deployment carry: `resourceKey`
 * is `<provider>:<resourceType>:<identifier>` (`github:app:acme-review-bot`),
 * and observations join on it. `provider` and `resourceType` repeat the key's
 * first two parts so a reader never has to parse it; validation holds them
 * equal.
 *
 * Holds no live fact and no secret. Whether the resource exists, and what it
 * is configured to do, is an observation.
 */
export interface SubsystemExternalResource {
  resourceKey: string;
  /** Lowercase provider id: `github`. */
  provider: string;
  /** Provider-scoped type: `app`. */
  resourceType: string;
  /** The provider's own name for the resource — a GitHub App's slug. */
  name: string;
}

export interface SubsystemStoreDeclaration {
  kind: 'store';
  /** Where retained state lives / who mediates access. Authored, never
   *  extracted: `memory` (process-lifetime RAM), `disk` (this process
   *  reads/writes files), or `external` (another system — db/service; carries
   *  no `process`). */
  storage?: 'memory' | 'disk' | 'external';
  /**
   * The type of the retained state itself — a store declares its type the way
   * every other declaration does. A state block names its value type
   * (`Map<string, FeedState>`, `Set<Listener>`); a table names its row/record
   * type. Orthogonal to `storage`: an in-memory store still has a value type.
   *
   * Optional because a store with neither a `valueType` nor named `properties`
   * has no declared type — that is a gap the audit can flag, not an error.
   */
  valueType?: string;
  /** Resolvable target of `valueType` — makes the type navigable like a
   *  property's `typeRef`. */
  valueTypeRef?: SubsystemReferenceInfo;
  properties: SubsystemPropertyInfo[];
}

/** A single authored attribute on a custom entity — free-form key/value. */
export interface SubsystemCustomEntityAttribute {
  key: string;
  value: string;
}

/**
 * Declaration for `construct: custom_entity` (an actor — Person/agent/queue).
 * Authored, never extracted: there is no backing source declaration.
 * `attributes` is authored key/value (e.g. `slack`, `permission`, `level`).
 */
export interface SubsystemCustomEntityDeclaration {
  kind: 'custom_entity';
  attributes: SubsystemCustomEntityAttribute[];
}

/** Structured declaration shape of a construct. */
export type SubsystemConstructDeclaration =
  | SubsystemClassDeclaration
  | SubsystemFunctionDeclaration
  | SubsystemMethodDeclaration
  | SubsystemTypeDeclaration
  | SubsystemExternalDeclaration
  | SubsystemStoreDeclaration
  | SubsystemCustomEntityDeclaration;

/**
 * Where a claim is in its life. Absent means `built`: the code exists, nothing
 * is planned for it, and the claim is verified against it. The `proposed-*`
 * values name what a proposal would do:
 *
 *  - `proposed-add` — planned, not built. The claim keeps its real `construct`
 *    (and `role`, `declaration`, …) so it draws as the thing it will be, but
 *    there is no source yet, so verification skips it.
 *  - `proposed-change` — built, and planned to change. Still verified.
 *  - `proposed-remove` — built, and planned to go. Still verified until it does.
 */
export type SubsystemLifecycleStatus =
  | 'built'
  | 'proposed-add'
  | 'proposed-change'
  | 'proposed-remove';

/** What a proposal would do to a claim. */
export type SubsystemProposalAction = 'add' | 'change' | 'remove';

/** The action a claim's `status` proposes, or undefined when it is plainly built. */
export function proposalAction(
  claim: { status?: SubsystemLifecycleStatus } | undefined,
): SubsystemProposalAction | undefined {
  switch (claim?.status) {
    case 'proposed-add':
      return 'add';
    case 'proposed-change':
      return 'change';
    case 'proposed-remove':
      return 'remove';
    default:
      return undefined;
  }
}

/** True when the component is planned but not built — there is no source to check. */
export function isUnbuiltComponent(
  component: Pick<SubsystemComponent, 'status'> | undefined,
): boolean {
  return proposalAction(component) === 'add';
}

/**
 * What a proposal would do to a trail step. The step says so itself, or it
 * follows from its ends: a seam into or out of a component that is not built
 * cannot exist yet (`add`), and one touching a component that is going away
 * goes with it (`remove`). A component that merely changes leaves its seams be.
 */
export function stepProposalAction(
  step: Pick<SubsystemTrailStep, 'from' | 'to' | 'status'>,
  componentByAlias: ReadonlyMap<string, Pick<SubsystemComponent, 'status'>>,
): SubsystemProposalAction | undefined {
  const own = proposalAction(step);
  if (own) return own;
  const ends = [
    proposalAction(componentByAlias.get(step.from)),
    proposalAction(componentByAlias.get(step.to)),
  ];
  if (ends.includes('add')) return 'add';
  if (ends.includes('remove')) return 'remove';
  return undefined;
}

/** True when a trail step is planned but not built — nothing in the code to check. */
export function isUnbuiltStep(
  step: Pick<SubsystemTrailStep, 'from' | 'to' | 'status'>,
  componentByAlias: ReadonlyMap<string, Pick<SubsystemComponent, 'status'>>,
): boolean {
  return stepProposalAction(step, componentByAlias) === 'add';
}

/** A component node — the named unit, construct-tagged. */
export interface SubsystemComponent {
  /**
   * Model-local stable alias. Referenced by trail `from` /
   * `to`; unique per model. Edges point at the alias, not the location — a
   * file move or symbol rename leaves edges intact. Code identity lives on
   * `purl` + `file` + `symbol` and is what composed (multi-model) views
   * join on, not this field.
   */
  alias: string;
  /** Display label. Prefer aligning with `symbol` when present. */
  name: string;
  construct: SubsystemConstruct;
  /** Repo-root-relative source path. */
  file: string;
  /** PURL for repo/package grouping. Multi-repo graphs draw package frames from distinct purl repo keys. */
  purl: string;
  /**
   * App/repo logo shown on the declaration card in place of the GitHub owner
   * avatar (any image URL or data URI). Optional; typically one image stamped
   * across the components of a repo.
   */
  logo?: string;
  purpose?: string;
  role?: SubsystemComponentRole;
  /**
   * Lifecycle of the claim; absent means `built`. `proposed-add` is planned
   * work: `file` and `symbol` say where it is meant to live (either may be
   * empty), and verification skips it. `proposed-change` and `proposed-remove`
   * mark a built component a proposal would alter or delete; both stay
   * verified. Drop the field once the proposal lands.
   */
  status?: SubsystemLifecycleStatus;
  /**
   * The claim was real but its source is gone — deleted or renamed upstream.
   * Verification skips source checks so a model carrying deprecations is no
   * longer wedged on unfixable `missing_file` findings.
   *
   * This is a transitional marker, not a resting state. A cleanup pass removes
   * the component and repairs the trails that referenced it; the field exists so
   * the evidence survives until then. `removedIn` carries the provenance that
   * makes that judgment reviewable.
   */
  deprecated?: boolean;
  /**
   * Why and when this claim's source went away. `commit` is the short hash of
   * the removal; `reason` is that commit's subject, captured at deprecation time
   * so the model's JSON explains itself without a `git show`.
   */
  removedIn?: SubsystemComponentRemoval;
  /**
   * Framework that owns the stereotype (e.g. `react`, `nestjs`).
   * Orthogonal to `construct` — a React component is still `construct: function`.
   */
  framework?: SubsystemFramework;
  /**
   * Framework pattern this declaration plays (e.g. `component`, `hook`).
   * Prefer this over inventing framework-specific constructs.
   */
  stereotype?: SubsystemStereotype;
  process?: string;
  /**
   * Source-module membership — which file/module this export belongs to
   * (e.g. `src/session/transcript.ts`). Nodes sharing a `module` are drawn
   * inside one boundary frame. Prefer this over inventing a module construct:
   * anchor each export as its real construct (`function` / `class` / …) and
   * set `module` so the file reads as a frame, not a node. Orthogonal to
   * `process` (runtime deployment unit).
   */
  module?: string;
  /** Code identity — real declaration in `file` when set. */
  symbol?: string;
  /**
   * Actor kind for `construct: custom_entity` (e.g. `Person`, `agent`,
   * `queue`), rendered as the node badge. Ignored on code constructs.
   */
  entityKind?: SubsystemEntityKind;
  /**
   * Node + declaration accent override (hex). Wins over the construct-derived
   * color. Typically used to theme a custom entity (agent, queue).
   */
  color?: string;
  layer?: number;
  /** Structured declaration shape of the construct (params, members, …). */
  declaration?: SubsystemConstructDeclaration;
  /**
   * @deprecated No longer used — verification now tracks at the model level
   * via `verifiedAtCommits`. Keeping the field temporarily for migration.
   */
  declarationProvenance?: SubsystemDeclarationProvenance;
  tokens?: SubsystemDeclToken[];
  /**
   * The construct's source span (start/end/content hash) — its anchored
   * identity. Distinct from `declaration`, which is the structured shape.
   * Usually captured by verify tooling, not hand-authored.
   */
  declarationSpan?: SubsystemSourceSpan;
}

/**
 * Derived / display graph edge used by renderers. Built from trail
 * steps — not authored as its own document field.
 */
export interface SubsystemComponentEdge {
  id: string;
  from: string;
  to: string;
  mechanism: SubsystemEdgeMechanism;
}

/**
 * The construct that contains a seam site. The site is always in the step's
 * own file/repo (`step.file` / `step.purl`), so it carries only the construct
 * identity and its full declaration range.
 */
export interface SubsystemSiteConstruct {
  /** Caller construct symbol (e.g. `MaintenanceModelList`, `Registry.start`). */
  symbol: string;
  /** Full declaration range of the construct, not just the seam line. */
  span: SubsystemSourceSpan;
  /** Declaration shape, when known (function, method, class, …). */
  construct?: SubsystemConstruct;
}

/**
 * The construct a seam reaches. Unlike `site`, the target can live in another
 * repo, so it carries its own purl + file. `span` is the target declaration
 * range when it resolves; it can be absent for externals or unresolved targets.
 */
export interface SubsystemTargetConstruct {
  /** File-anchored purl of the target repo/file. */
  purl: string;
  file: string;
  /** Callee construct symbol (e.g. `mergeProvenance`, `Store.add`). */
  symbol: string;
  /** Full declaration range of the target, when resolvable. */
  span?: SubsystemSourceSpan;
  /** Declaration shape, when known. */
  construct?: SubsystemConstruct;
}

export interface SubsystemTrailStep {
  /** Source component alias. */
  from: string;
  /** Target component alias. */
  to: string;
  /** Runtime seam label (Set B). */
  mechanism: SubsystemTrailMechanism;
  file: string;
  /**
   * The step's source span — the call-site range and its content hash. The
   * trail-step counterpart of a component's `declarationSpan`, but
   * **hand-authored**: nothing derives it (construct spans come from graphify
   * + tree-sitter; step spans do not). `file` + `symbol` locate the frame; the
   * span pins that frame's exact seam range. Absent means the seam is
   * unverified and the Trails view has no line to highlight.
   */
  span?: SubsystemSourceSpan;
  /**
   * The construct containing the seam site, with its full declaration range.
   * Required when `mechanism` is `calls`: the caller frame must be housed by
   * the `from` component. For `uses` and data/event seams it is the via-site
   * evidence and remains optional.
   */
  site?: SubsystemSiteConstruct;
  /**
   * The construct the seam reaches. Distinct from `to` (a component alias):
   * the target can be a method on a modeled component, or a construct that is
   * not a node at all. Optional; populated from accepted call-site evidence.
   */
  target?: SubsystemTargetConstruct;
  /**
   * File-anchored purl of the seam site (e.g.
   * `pkg:github/owner/name#path/to/file.ts`), mirroring component `purl`.
   * Required: readers resolve the checkout from this instead of guessing
   * the repo from the step's endpoint components.
   */
  purl: string;
  /**
   * Frame name for this step — the function/method on the stack at the site.
   * Required: the Trails list shows this instead of a bare
   * mechanism + filename fallback.
   */
  symbol: string;
  /**
   * Lifecycle of the seam; absent means `built`. Mark a step `proposed-add`
   * for a planned seam between two built components, `proposed-remove` for one
   * a proposal would cut. A step that touches a `proposed-add` component is
   * itself an addition without saying so (and one touching a `proposed-remove`
   * component a removal). Verification skips added steps, and an added `calls`
   * step need not carry a `site`.
   */
  status?: SubsystemLifecycleStatus;
  /**
   * Free-text note anchored to this step's site line. Optional — informative
   * only, never verified against source; viewers surface it via the codeview's
   * annotation column.
   */
  annotation?: string;
}

/** Ordered runtime trail (one named behavior story). */
export interface SubsystemTrail {
  id: string;
  title: string;
  steps: SubsystemTrailStep[];
}

/**
 * Portable subsystem model — the shareable standard.
 * No host paths, provenance, document-level repo, store ids, or verification.
 * Repo identity lives on each component's `purl`.
 */
/**
 * A pinned commit for one referenced repo. Keyed by `purlRepoKey` (the purl
 * with its fragment stripped). Commit-only — a dirty tree has no reproducible
 * name and is never recorded as a coordinate.
 */
export type PurlCommit = string;

/** Maximum length of a model's authored description (short sidebar blurb). */
export const SUBSYSTEM_MODEL_DESCRIPTION_MAX = 200;

export interface SubsystemModelDocument {
  /**
   * Optional pointer to the JSON Schema that describes this file. Lets editors
   * give autocomplete and validation when the field is set.
   */
  $schema?: string;

  title: string;
  /**
   * Short description shown at the top of a model's sidebar. At most
   * {@link SUBSYSTEM_MODEL_DESCRIPTION_MAX} characters; hosts reject longer
   * values and point authors at `notes` instead.
   */
  description?: string;
  /**
   * Extended Markdown notes about the model. The sidebar shows the short
   * `description` (or a clamped preview of these notes when it is absent);
   * `More` opens the full document in an Overview overlay.
   */
  notes?: string;
  components: SubsystemComponent[];
  /** Runtime trails (ordered steps with sites). */
  trails?: SubsystemTrail[];
  /**
   * The commit each referenced repo was at when the model was created. The
   * coordinate system for every `file:line` in the document: without it, a
   * line pointer is ambiguous across commits. Immutable after create.
   */
  createdAtCommits?: Record<string, PurlCommit>;
  /**
   * The commit each referenced repo was at when a full audit last passed
   * against a clean referenced state. Absent until an audit earns it.
   */
  verifiedAtCommits?: Record<string, PurlCommit>;
}

/**
 * Hydrated model: portable document + store metadata.
 * Shape used after a host accepts/persists a model for viewing on a machine.
 * Local path binding is resolved from Alexandria (via each component's purl)
 * and repo identity is derived from purls — neither is stored here.
 */
export interface SubsystemModelHydrated extends SubsystemModelDocument {
  /** Store-assigned id when persisted. */
  id?: string;
  createdAt?: string;
  updatedAt?: string;
  /** Host verification result; shape is host-defined. */
  verification?: unknown;
}

/**
 * Type guard: true when the value plausibly conforms to a portable
 * subsystem model. Shallow check — full validation belongs to the schema /
 * host validator.
 */
export function isSubsystemModelDocument(value: unknown): value is SubsystemModelDocument {
  if (!value || typeof value !== 'object') return false;
  const v = value as {
    title?: unknown;
    components?: unknown;
  };
  return typeof v.title === 'string' && Array.isArray(v.components);
}

/**
 * Keep only portable fields — drop host bindings / store metadata if a
 * hydrated record is passed in. Use before writing a gist or any other
 * share surface that must stay schema-clean.
 */
export function toPortableDocument(
  doc: SubsystemModelDocument,
): SubsystemModelDocument {
  const out: SubsystemModelDocument = {
    title: doc.title,
    components: doc.components,
  };
  if (doc.$schema) out.$schema = doc.$schema;
  if (doc.description) out.description = doc.description;
  if (doc.notes) out.notes = doc.notes;
  if (doc.trails) out.trails = doc.trails;
  if (doc.createdAtCommits) out.createdAtCommits = doc.createdAtCommits;
  if (doc.verifiedAtCommits) out.verifiedAtCommits = doc.verifiedAtCommits;
  return out;
}

/** Stable id for a derived graph edge from a trail step. */
export function derivedGraphEdgeId(
  from: string,
  to: string,
  mechanism: SubsystemEdgeMechanism,
): string {
  return `${from}--${mechanism}-->${to}`;
}

/**
 * A derived boundary region — one per distinct non-empty grouping field on
 * the document's components, in first-appearance order. Pure data: viewers
 * add their own frame vocabulary (kinds, node ids) on top.
 */
export interface SubsystemRegionGroup {
  /** The trimmed field value, e.g. `principal-studio/host`. */
  key: string;
  /** Display label; the region grouping uses the key itself. */
  label: string;
  /** Component aliases carrying this key, in document order. */
  memberAliases: string[];
}

/**
 * Derive process boundary regions — one per distinct non-empty `process`
 * value, in first-appearance order. The rollup boundary verification reads:
 * a process key is a deployment-unit claim, and every claim is a boundary
 * someone can accept a container for.
 */
export function getSubsystemProcessRegions(
  doc: { readonly components: readonly SubsystemComponent[] },
): SubsystemRegionGroup[] {
  const byProcess = new Map<string, string[]>();
  for (const c of doc.components) {
    const p = c.process?.trim();
    if (!p) continue;
    const list = byProcess.get(p) ?? [];
    list.push(c.alias);
    byProcess.set(p, list);
  }
  return [...byProcess.entries()].map(([key, memberAliases]) => ({
    key,
    label: key,
    memberAliases,
  }));
}

/**
 * Derive module boundary regions — one per distinct non-empty `module`
 * value, in first-appearance order. Label is the module path (file).
 */
export function getSubsystemModuleRegions(
  doc: { readonly components: readonly SubsystemComponent[] },
): SubsystemRegionGroup[] {
  const byModule = new Map<string, string[]>();
  for (const c of doc.components) {
    const m = c.module?.trim();
    if (!m) continue;
    const list = byModule.get(m) ?? [];
    list.push(c.alias);
    byModule.set(m, list);
  }
  return [...byModule.entries()].map(([key, memberAliases]) => ({
    key,
    label: key,
    memberAliases,
  }));
}

/**
 * Build display edges for the graph canvas from trail steps
 * (deduped by from/to/mechanism).
 */
export function deriveGraphEdges(doc: {
  trails?: SubsystemTrail[];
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
  return [...byId.values()];
}
