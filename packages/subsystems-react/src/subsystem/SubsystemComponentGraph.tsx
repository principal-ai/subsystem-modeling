/**
 * SubsystemComponentGraph — a clickable, read-only React Flow component graph
 * for a subsystem snapshot.
 *
 * Nodes are positioned with ELK auto-layout (layered, minimized crossings,
 * process-aware compound groups). Components sharing a `process` render
 * inside one labeled boundary frame; nodes without one sit outside every
 * boundary. Clicking a component invokes `onSelect`.
 *
 * When the model has components but no topology or trail edges, the
 * canvas is a constructs catalog (list + signature) instead of a graph.
 *
 * This is a focused fork of the package's `GraphRenderer` pipeline (same ELK
 * edge routing, delayed fitView, Background/Controls/MiniMap, node/edge type
 * injection, onNodeClick) adapted to the subsystem model — read-only.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  useViewport,
  getViewportForBounds,
  type NodeTypes,
  type EdgeTypes,
  type Node,
  type Edge,
  type NodeMouseHandler,
  type NodeChange,
  type EdgeChange,
  applyNodeChanges,
} from '@xyflow/react';
import { useTheme } from '@principal-ade/industry-theme';
import { SUBSYSTEM_MODEL_DESCRIPTION_MAX, proposalAction, stepProposalAction } from '@principal-ai/subsystems-core';
import { ArrowDown, ArrowRight, Boxes, Files, Route, Unlink, X } from 'lucide-react';
import {
  buildSubsystemGraph,
  componentPackageKey,
  deriveGraphEdges,
  buildBoundaryLayoutGroups,
  cardFramesForAliases,
  isCardFrame,
  isConstructsOnlyModel,
  packageColor,
  moduleGroupNodeId,
  processGroupNodeId,
  isTrailMechanism,
  edgeColor,
  HOST_PROPOSAL_COLOR,
  MECHANISM_DESCRIPTIONS,
  subsystemGraphLayoutKey,
  trailStepGraphEdgeId,
  unroutedEdgeIds,
  type SubsystemComponentEdge,
  type SubsystemComponent,
  type SubsystemEdgeProvenance,
  type SubsystemEdgeView,
  type SubsystemLayoutDirection,
  type SubsystemGraphifyRelation,
  type SubsystemGroupNodeData,
  type SubsystemNodeIssue,
  type SubsystemProcessRegion,
  type SubsystemRegionDetails,
  type SubsystemRegionIssue,
  type SubsystemTrail,
  type SubsystemTrailStep,
} from './model';
import { ConstructsCatalog } from './ConstructsCatalog';
import { ContainersPanel, type ContainerListItem } from './ContainersPanel';
import { technologyBrand } from './techIcons';
import type { SubsystemOpenFileOptions } from './sourceSpan';
import {
  SubsystemAgentsPanel,
  type SubsystemAgentsPanelProps,
} from './AgentsPanel';
import {
  MaintainLivePanel,
  type MaintainLivePanelProps,
} from '../components/maintain-events/MaintainLivePanel';
import type { TrailSymbolQuery } from '../pierre/PierreTrailCodeView';
import type { SubsystemOpenExternalRequest } from './nodes';
import { SubsystemComponentNode, SubsystemGroupNode, SubsystemEdge, SUBSYSTEM_CALLBACKS, hexWithAlpha, EDGE_DIM_ALPHA, fileMatchForNode, flowElementVisibility, flowNodeVisibility } from './nodes';
import { SubsystemDiagnosticToggle, type SubsystemDiagnostic } from './DiagnosticToggle';
import {
  SubsystemIssueList,
  issueCategory,
  issueKindOrder,
  issueRung,
  ISSUE_KIND_ICON,
  ISSUE_RUNG_ORDER,
  type SubsystemIssueListProps,
  type SubsystemIssue,
  type SubsystemIssueCategory,
} from './IssueList';
import { GraphLayoutCover } from './GraphLayoutCover';
import { SubsystemFileTree } from './SubsystemFileTree';
import { buildTrailSidebarScope, type TrailSidebarScope } from './trailSidebarScope';
import { GRAPH_CANVAS_CLASS, GRAPH_NAV_PROPS, STATIC_NAV_PROPS, GraphChrome, GraphLayerStyle, LAYOUT_FLIP_CLASS, LAYOUT_FLIP_EDGE_MS, LAYOUT_FLIP_NODE_MS } from './graphChrome';
import { ComponentDeclaration } from './ComponentDeclaration';
import type { ComponentVerificationState } from './ComponentDeclaration';
import type { DeclarationSymbolRef, SymbolInspection } from './symbolRefs';
import { FileDrawer, FILE_DRAWER_HEIGHT_MS } from './FileDrawer';
import { GraphWithSidebar } from './GraphWithSidebar';
import { StackedTrailPanel } from './StackedTrailPanel';
import { ShareButton } from './ShareButton';
import { DescriptionOverlay } from './DescriptionOverlay';
import { DescriptionPreview } from './DescriptionPreview';
import type { GraphSidebarTab } from './GraphSidebar';
import {
  TrailsPanel,
  TRAIL_PLAY_PAUSE_MS,
  TRAIL_HOVER_PREVIEW_MS,
  type TrailsStepChange,
} from './TrailsPanel';
import { emphasisKey, variationStepNumber, type StepEmphasisMap } from './stepEmphasis';
import { proposalActionColor, type TrailChange } from './TrailIcon';
import {
  EDGE_LABEL_WIDTH,
  EDGE_LABEL_HEIGHT,
  EDGE_LABEL_FONT_SIZE,
  EDGE_LABEL_CLOUD_PATH,
  EDGE_LABEL_CLOUD_EXTRA_TOP,
} from '../utils/edgeLabel';
import { graphGeometryBounds } from '../utils/elkLayout';

/** Context passed to `renderTrailViewer` when a flow/step is focused. */
export interface TrailViewerContext {
  trail: SubsystemTrail;
  /** Focused step index; `null` means the whole flow (no specific step). */
  stepIndex: number | null;
  /** Open a step's full source file over the trail drawer (keeps snippets mounted). */
  onOpenFile: (path: string, opts?: SubsystemOpenFileOptions) => void;
  /**
   * Resolve a token in a step's snippet to a construct the step touches (its
   * `from`/`to` component), returning that component's alias. `null` when the
   * token names no touched construct. Forward to the code view so constructs
   * read as clickable.
   */
  resolveSymbol?: (query: TrailSymbolQuery) => string | null;
  /** A clicked construct token — open that construct's declaration line. */
  onSymbolClick?: (symbol: string, query: TrailSymbolQuery) => void;
  /**
   * Report which step scrolling has brought to the top of the code view, so the
   * drawer can track the viewport instead of only the selected step. Forward
   * the code view's scroll callback here.
   */
  onVisibleStepChange?: (index: number) => void;
}

/** Identifiers a token could match to name this component as a construct. */
function constructIdentifiers(comp: SubsystemComponent): string[] {
  const ids = new Set<string>();
  if (comp.name) ids.add(comp.name);
  if (comp.symbol) {
    ids.add(comp.symbol);
    for (const part of comp.symbol.split('.')) {
      if (part) ids.add(part);
    }
  }
  return [...ids];
}

type DrawerTarget =
  | { kind: 'file'; file: string; startLine?: number; endLine?: number }
  | { kind: 'trail'; trailId: string; stepIndex: number | null };

/**
 * Per-model UI state persisted to `localStorage`, keyed by `persistKey`.
 * Stores the trail working set (which flows are expanded and which
 * flow/step is selected) and which diagnostics tab is showing, so
 * tabbing away from a model and back lands you where you left off. Transient
 * things (hover, drag, camera) are not saved.
 */
interface PersistedViewState {
  expandedTrails?: string[];
  focusedTrailId?: string | null;
  sidebarTrailId?: string | null;
  focusedStepIndex?: number | null;
  /** Sidebar width moved to the shared GraphWithSidebar chrome (persisted
   *  under `principal.subsystems.sidebarWidth.<persistKey>`); reading the old
   *  field still restores a width saved before that move. */
  sidebarWidth?: number;
  diagnosticsTab?: 'issues' | 'agents';
  /** Flow direction chosen with the canvas toggle, restored on the next visit. */
  layoutDirection?: SubsystemLayoutDirection;
  /** Whether card frames default to closed, and the frames toggled away from that default. */
  framesCollapsed?: boolean;
  toggledFrames?: string[];
}

const VIEW_STATE_PREFIX = 'principal.subsystems.viewState.';

function readViewState(key: string | undefined): PersistedViewState {
  if (!key || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(VIEW_STATE_PREFIX + key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as PersistedViewState)
      : {};
  } catch {
    return {};
  }
}

function writeViewState(
  key: string | undefined,
  patch: PersistedViewState,
): void {
  if (!key || typeof window === 'undefined') return;
  try {
    const merged = { ...readViewState(key), ...patch };
    window.localStorage.setItem(VIEW_STATE_PREFIX + key, JSON.stringify(merged));
  } catch {
    // Best-effort: private mode / quota — view state is non-critical.
  }
}

/**
 * Whether an edge is one of `set`. A line a collapsed frame rolled up stands in
 * for each edge it absorbed, so it matches when any of those ids is in the set.
 */
function edgeMatches(set: ReadonlySet<string>, e: Edge): boolean {
  if (set.has(e.id)) return true;
  const ids = (e.data as { rolledUpIds?: string[] } | undefined)?.rolledUpIds;
  return ids?.some((id) => set.has(id)) === true;
}

/**
 * Whether a boundary region holds any of `aliases` — i.e. whether hovering a
 * trail should keep its container bright. Reads component membership directly
 * (process / module / package / directory path) so nesting is transitive: a
 * package lights when a leaf in its nested process is in the trail, even
 * though the package's layout member list only holds the nested group id.
 * This also covers trails folded into nothing (a step whose endpoints share
 * one collapsed card leaves no edge for `endpointsOf` to find).
 */
function regionTouchesTrailAliases(
  region: SubsystemProcessRegion | undefined,
  aliases: ReadonlySet<string> | null,
  byAlias: ReadonlyMap<string, SubsystemComponent>,
): boolean {
  if (!region || !aliases || aliases.size === 0) return false;
  for (const alias of aliases) {
    const comp = byAlias.get(alias);
    if (!comp) continue;
    if (region.kind === 'process') {
      if (comp.process === region.key) return true;
    } else if (region.kind === 'module') {
      if (comp.module?.trim() === region.key) return true;
    } else if (region.kind === 'directory') {
      const m = comp.module?.trim().replace(/\\/g, '/');
      if (m === region.key || (m != null && m.startsWith(`${region.key}/`))) return true;
    } else if (region.kind === 'package') {
      if (componentPackageKey(comp) === region.key) return true;
    }
  }
  return false;
}

/** A view of the host's own in the sidebar, chosen from the header's view switch. */
export interface SubsystemSidebarView {
  id: string;
  /** What its option in the switch says. */
  label: string;
  /** Drawn before the label, at the size the built-in options use (14px). */
  icon?: ReactNode;
  /** Tooltip on the option. */
  title?: string;
  /**
   * What the sidebar shows while this view is chosen, in place of the
   * description and the trails or files. It stays mounted while another view
   * is chosen, so it keeps its state.
   */
  content: ReactNode;
}
/** What `renderCanvasOverlay` is told. */
export interface CanvasOverlayContext {
  /** The trail step in focus, or `null` when none is. */
  focusedStep: { trailId: string; stepIndex: number } | null;
  /** True while the drawer shows a step's code or a file. */
  drawerOpen: boolean;
  /** Open the focused step's code in the drawer. Does nothing with no step in focus. */
  openStepCode: () => void;
}
/** Screen-space rectangle of a component node, relative to the graph canvas box. */
export interface SubsystemNodeRect {
  alias: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * PROTOTYPE: host-local link between a step and its unchanged state. The
 * previous step is laid out and framed with its replacement (or with the
 * flow it was removed from), but never written back to the portable model.
 */
export interface SubsystemTrailStepHistory {
  trailId: string;
  /** Index in the current trail; for a removed step, its original index. */
  stepIndex: number;
  /** The step as it was before the host-local change. */
  previous: SubsystemTrailStep;
  /** `changed` keeps a replacement at `stepIndex`; `removed` drops the step. */
  kind: 'changed' | 'removed';
}

/**
 * PROTOTYPE: a step change staged by the host but not yet committed. The
 * proposed step is laid out and framed beside the existing step so the before
 * and after are visible together while the agent is working.
 */
export interface SubsystemTrailStepProposal {
  trailId: string;
  /** Index of the step being replaced. */
  stepIndex: number;
  /** The staged replacement. */
  step: SubsystemTrailStep;
}

export interface SubsystemComponentGraphProps {
  components: SubsystemComponent[];
  /**
   * Ordered runtime trails — one trail per flow. When present the
   * sidebar's bottom half lists trails; clicking a flow opens its steps and
   * lays out only that flow. Back restores the full list and model.
   * Clicking a step focuses that
   * step's edge and (when `renderTrailViewer` is set) opens the code
   * drawer on that flow's snippets.
   */
  trails?: SubsystemTrail[];
  /**
   * graphify-native relations (raw static-graph edges: `imports`, `contains`,
   * `re_exports`, …). Display-only, drawn with the separate
   * `GRAPHIFY_RELATION_COLOR` palette so they read as derived facts, distinct
   * from authored subsystem mechanisms. Visible in the `graphify` edge view.
   */
  graphifyRelations?: readonly SubsystemGraphifyRelation[];
  /**
   * Order same-layer nodes by `component.line` (ascending) instead of ELK's
   * crossing-minimizer — reads a source region top-to-bottom. Components need a
   * `line` for this to have any effect. @default false
   */
  orderByLine?: boolean;
  /**
   * Flow direction of the layered layout. `horizontal` (default) runs layers
   * left-to-right; `vertical` runs them top-to-bottom. Edge-less containment
   * graphs keep their DOWN + grid treatment either way.
   *
   * Pass this to control the direction from the host; leave it unset to let
   * the graph own it (seeded by `defaultLayoutDirection`, updated by the
   * built-in toggle, and persisted under `persistKey`).
   */
  layoutDirection?: SubsystemLayoutDirection;
  /**
   * Initial flow direction when uncontrolled. Ignored when `layoutDirection`
   * is provided. @default 'horizontal'
   */
  defaultLayoutDirection?: SubsystemLayoutDirection;
  /**
   * Fired when the built-in toggle (or a host control) requests a different
   * direction. Hosts that pass `layoutDirection` must update it here; hosts
   * that don't can use it to observe the change.
   */
  onLayoutDirectionChange?: (direction: SubsystemLayoutDirection) => void;
  /**
   * Hide the built-in horizontal/vertical toggle in the canvas corner.
   * @default false
   */
  hideLayoutToggle?: boolean;
  /**
   * Refit the camera to the new layout after a layout flip — a direction
   * change or a trail-focus change. On by default: a vertical layout grows
   * downward and would otherwise leave the graph half off-screen. Turn off for
   * embeds that own their own camera.
   * @default true
   */
  refocusOnLayoutFlip?: boolean;
  /**
   * Deep-link target: when set, the matching trail is selected on mount
   * — its steps expanded and its flow focused on the canvas. Hosts use this
   * when opening the graph from a trail row in a list. Re-applies on a
   * new id (or a remount); in-tab selection afterwards stays owned by the
   * graph.
   */
  initialTrailId?: string | null;
  /**
   * Reports trail focus changes from inside the graph — a trail (or step)
   * clicked in the Trails panel, or focus cleared. This is the graph-driven
   * mirror of `initialTrailId`: hosts that render a summary alongside the
   * graph (e.g. a C4 view) can keep both in agreement. Fired on every focus
   * change, including re-applying a host `initialTrailId` on mount — a host
   * that itself drives the deep-link receives an idempotent echo of the same
   * trail.
   */
  onTrailSelect?: (ref: { trailId: string; stepIndices?: number[] } | null) => void;
  /**
   * PROTOTYPE: host-controlled trail focus. Changing this expands the trail
   * and drives the camera. With a `stepIndex`, it focuses that step's edge;
   * without one, it frames the whole trail. `showFile` controls whether the
   * step's file/trail drawer opens — omit it for whole-trail focus, or set it
   * to `false` to select a step without showing its file.
   *
   * `undefined` leaves in-graph focus untouched; `null` clears host control.
   */
  focusedTrailStep?: {
    trailId: string;
    stepIndex?: number;
    showFile?: boolean;
  } | null;
  /**
   * PROTOTYPE: host-local ids of trails awaiting confirmation. Their Trails
   * panel icon uses the proposal color instead of labelling the title.
   */
  proposedTrailIds?: Set<string>;
  /**
   * PROTOTYPE: host-local ids of steps awaiting confirmation, keyed by
   * `emphasisKey(trailId, step)`. Their Trails panel text uses proposal color.
   */
  proposedStepKeys?: Set<string>;
  /**
   * PROTOTYPE: host-local before/after view for an accepted step replacement.
   * The previous step keeps its row and its annotation is greyed; the accepted
   * variation stays beside it with its `2a` label.
   */
  stepChange?: TrailsStepChange | null;
  /** PROTOTYPE: host-local panel step-number overrides keyed by `emphasisKey`. */
  stepNumberLabels?: ReadonlyMap<string, string>;
  /**
   * PROTOTYPE: unchanged steps associated with accepted host-local changes.
   * They stay in layout/camera bounds with their replacements so before and
   * after are visible together, but do not appear as live steps in the panel.
   */
  stepHistory?: readonly SubsystemTrailStepHistory[];
  /**
   * PROTOTYPE: staged step replacement awaiting confirmation. It is included
   * in layout and focus beside the existing step, but never committed to the
   * portable `trails` array by the graph.
   */
  proposedStep?: SubsystemTrailStepProposal | null;
  /**
   * PROTOTYPE: host-local step indexes that belong to one variation group.
   * Every index in a group is focused/framed together, even though the host
   * still names one `focusedTrailStep` as the active guide step.
   */
  focusedVariationStepIndexes?: ReadonlyMap<string, ReadonlySet<number>>;
  /**
   * PROTOTYPE: host-local component aliases awaiting confirmation. Their boxes
   * use the dashed border and the `PROPOSED` badge. A component
   * whose model `status` is `proposed` draws the same way without being listed.
   */
  proposedComponentAliases?: Set<string>;
  /**
   * PROTOTYPE: host-local component aliases the agent is currently working on.
   * Their boxes get a static ring and a sparkling WandSparkles icon.
   */
  workingComponentAliases?: Set<string>;
  /**
   * PROTOTYPE: host-local component aliases removed from the model. Their
   * nodes stay in the layout, dimmed and `REMOVED`-badged, so the change is
   * legible instead of silently disappearing.
   */
  removedComponentAliases?: Set<string>;
  /**
   * Reports which trail step is currently hovered in the Trails panel —
   * the transient preview mirror of `onTrailSelect`. `null` when nothing is
   * hovered (or a whole flow row is). Hosts rendering a summary (e.g. a C4
   * view) can dim to a single step's participants while the pointer is over
   * a step row, and fall back to the focused trail on leave.
   */
  onTrailStepHover?: (ref: { trailId: string; stepIndex: number } | null) => void;
  /**
   * Reports the trail under the pointer in the Trails panel — its header row or
   * one of its steps — and `null` when the pointer leaves. Unlike
   * `onTrailStepHover`, a whole-flow hover is reported too.
   */
  onTrailHover?: (trailId: string | null) => void;
  /**
   * Host-driven emphasis, the way hovering a trail does it: these trails' edges
   * and components stay bright and everything else dims, and the Trails panel
   * dims the other rows. It never moves the camera or changes selection, and
   * the graph's own trail hover wins while it lasts. Empty or absent = none.
   */
  highlightedTrailIds?: ReadonlySet<string>;
  /**
   * What the host says is happening to each trail, by id: `added`, `removed` or
   * `changed`. The trail's icon in the Trails list is drawn in that colour (green,
   * red, yellow) with a +, − or dot badge. Trails not in the map are unmarked.
   */
  trailChanges?: ReadonlyMap<string, TrailChange>;
  /**
   * The same, per step: trail id → step index → `added` / `removed` / `changed`. The
   * step's number is drawn in that colour with the same badge. Steps not listed are unmarked.
   */
  stepChanges?: ReadonlyMap<string, ReadonlyMap<number, TrailChange>>;
  /**
   * What the host says is happening to each component, by alias: `added`, `removed` or
   * `changed`. The node shows the same badge as a trail does (green +, red −, yellow dot).
   * Components not listed fall back to `removedComponentAliases`, which reads as removed.
   * A proposed component wears the PROPOSED badge and gets no change marker by default.
   */
  componentChanges?: ReadonlyMap<string, TrailChange>;
  /**
   * Called with the next trail order after a drag in the sidebar's
   * flows panel. When set, each row grows a drag grip and a drop emits the
   * reordered array — the host owns persisting it (the graph stays controlled
   * and never reorders its own prop).
   */
  onReorderTrails?: (next: SubsystemTrail[]) => void;
  /**
   * PROTOTYPE: host-owned step emphasis augmentations, keyed by trail + claim
   * fingerprint. Kept out of the model document; the host reads a separate
   * augmentation store. A mark is a star plus optional markdown guidance.
   */
  stepEmphasis?: StepEmphasisMap;
  /** Toggle a step's guidance off. Omit to hide the remove action. */
  onRemoveStepEmphasis?: (trail: SubsystemTrail, stepIndex: number) => void;
  onSelect?: (componentAlias: string) => void;
  /**
   * Open an external's resource page outside the app (a GitHub App's page,
   * say). The graph never navigates itself; without this the open button on
   * such a node is not drawn.
   */
  onOpenExternal?: (request: SubsystemOpenExternalRequest) => void;
  /** Called when an edge is clicked (relationship / mechanism + refs seam). */
  onEdgeSelect?: (edge: SubsystemComponentEdge) => void;
  /** Upper bound for node width in px; nodes grow with content up to this,
   *  then the name wraps. Defaults to 300 for components (320 for packages). */
  maxNodeWidth?: number;
  /** Show edge labels (mechanism names) on the graph. @default true */
  showEdgeLabels?: boolean;
  /**
   * Keep boundary frames for 1-member process / module / package regions. The
   * singleton rule (frames need 2+ members) drops these, which also hid quiet
   * regions like a one-file process that owns real behaviour. Defaults to true
   * here so the component graph matches the aggregate graph, which always keeps
   * them; pass false to fall back to the 2+ member rule.
   */
  showSingletonFrames?: boolean;
  /**
   * How module frames group.
   * - `exact` (default): one frame per distinct `module` string.
   * - `path`: derive directory frames from `module` path segments and nest
   *   module frames inside them (`src` → `src/session` → module).
   */
  moduleNesting?: 'exact' | 'path';
  /**
   * Which edge source the canvas draws. The graphify and trail sources
   * are disjoint, so a graph carrying both shows one or the other — never
   * both. Edges outside the view are hidden (labels go too).
   * - `graphify`: graphify-native static edges (`imports`, `contains`, …)
   * - `trails`: trail step edges (`calls`, `feeds`, …), including
   *   step numbers when a flow is focused/hovered
   * Defaults to `trails` when trails exist, otherwise `graphify` when
   * static relations exist.
   */
  edgeView?: SubsystemEdgeView;
  /** Subsystem title displayed above the sidebar and graph. */
  title?: string;
  /** Extra actions on the right side of the full-width graph header. */
  headerActions?: ReactNode;
  /** Show the standard Share button and delegate its action to the host. */
  onShare?: () => void;
  /**
   * Suppresses the header and sidebar entirely (title, description,
   * trails) for graph-only embeds. Pair with `graphTitle` to keep the
   * subsystem name visible as an overlay on the canvas.
   */
  hideSidebar?: boolean;
  /**
   * Suppress only the standard full-width header (title + sidebar-view switch)
   * while keeping the sidebar and canvas. Hosts can render their own header.
   */
  hideHeader?: boolean;
  /**
   * How trail step highlighting behaves on the canvas.
   * - `focus` (default): zoom to the step, hide non-participants, open drawer
   * - `dim`: keep the full graph, dim non-participants (same as hovering a step)
   */
  trailStepMode?: 'focus' | 'dim';
  /**
   * When true, cycles trail steps automatically using `dim` highlighting
   * (no zoom, no drawer). Loops across all trails that have steps.
   * Useful for graph-only embeds (`hideSidebar`).
   */
  autoPlayTrails?: boolean;
  /** Pause between autoplay steps in ms. @default 2500 */
  trailAutoPlayIntervalMs?: number;
  /**
   * Fires each time `autoPlayTrails` advances to a step, and with `null` when
   * autoplay stops. Lets a host mirror the step highlight (dimming) in its own
   * chrome around the graph.
   */
  onAutoPlayStep?: (ref: { trailId: string; stepIndex: number } | null) => void;
  /**
   * When false, focusing a trail/step does not call `fitView`.
   * @default true
   */
  zoomOnTrailFocus?: boolean;
  /**
   * Duration (ms) of the camera pan/zoom when a trail step or flow is
   * focused. Higher = a slower, more legible flight between steps.
   * @default 300
   */
  trailFocusDurationMs?: number;
  /**
   * Downward screen-pixel offset applied when the camera frames the graph or
   * a focused trail step. Useful for hosts with chrome over the canvas top.
   * @default 0
   */
  focusVerticalBiasPx?: number;
  /**
   * Subsystem title rendered as a non-interactive overlay chip on the graph
   * canvas (top-center). Does not trigger the sidebar — for graph-only
   * embeds that still need to name what they show.
   */
  graphTitle?: string;
  /**
   * When true, shows the active trail's title as a non-interactive
   * overlay chip on the canvas (under `graphTitle` when both are set).
   * Uses the focused or hover-highlighted trail.
   */
  showTrailTitle?: boolean;
  /**
   * Short description rendered at the top of the sidebar. At most 200
   * characters; extended detail belongs in `notes`.
   */
  description?: string;
  /**
   * Extended Markdown notes about the model. When set, the description's
   * `Show more` link opens the full document in an Overview overlay. Omit
   * `description` and the sidebar falls back to a clamped preview of these
   * notes.
   */
  notes?: string;
  /**
   * Controlled open state for the notes overlay. When provided, the host owns
   * it (e.g. a button in its own header).
   */
  descriptionOpen?: boolean;
  onDescriptionOpenChange?: (open: boolean) => void;
  /** Rendered over the graph canvas only (not the title/legend sidebar). */
  canvasOverlay?: ReactNode;
  /**
   * When false the canvas is a static picture: no pan, scroll, pinch, or
   * selection, and the Controls widget is hidden. For hero / presentation
   * embeds that drive the graph programmatically (`autoPlayTrails`).
   * @default true
   */
  interactive?: boolean;
  /**
   * `theme` (default) paints the canvas with the theme background and the dot
   * grid. `transparent` leaves both out so the host can place the graph over
   * its own backdrop; the startup cover becomes a fade-in of the canvas.
   * @default 'theme'
   */
  canvasBackground?: 'theme' | 'transparent';
  /**
   * Fires once each time the layout settles (measured ELK pass committed, or
   * its fallback). Use to sequence host animations after the nodes are in
   * their final slots.
   */
  onLayoutReady?: () => void;
  /**
   * Reports the on-screen rectangle of every component node, in CSS px
   * relative to the graph canvas box. Fires when layout settles and whenever
   * the viewport pans or zooms. Lets a host draw into or out of the nodes.
   */
  onNodeRects?: (rects: SubsystemNodeRect[]) => void;
  /**
   * Live agent-run events to show in a collapsible half-height panel over the
   * graph canvas. Omit (or pass null) to hide it.
   */
  liveEvents?: MaintainLivePanelProps | null;
  /**
   * Maintain agent pipeline for the sidebar's diagnostics area. When set, the
   * issues view grows an Issues / Agents tab bar; the Agents tab lists the
   * agents with the router's next stage runnable.
   */
  agentsPanel?: SubsystemAgentsPanelProps | null;
  /** Extra controls at the top of the title/legend sidebar. */
  sidebarExtra?: ReactNode;
  /** Rendered in the sidebar under the description (e.g. selection inspector). */
  sidebarAfterDescription?: ReactNode;
  /**
   * Diagnostics status chip in the full-width graph header.
   * Shows the last verification pass's state as an icon color + count,
   * and toggles the sidebar between the diagnostics list and the normal
   * trails view. Omit to hide the chip.
   */
  diagnostic?: SubsystemDiagnostic;
  /**
   * Verification issues for this graph (audit findings). When diagnostics are
   * active the sidebar's bottom panel becomes the issue list instead of the
   * file tree / trails. Graph issue badges and issue-driven dimming are only
   * shown in that mode.
   */
  issues?: SubsystemIssue[];
  /**
   * Pin diagnostics mode (controlled). When omitted, the sidebar seeds
   * diagnostics on iff `issues` is non-empty, and the header chip toggles it.
   */
  showIssues?: boolean;
  /**
   * When the issues list is active, land it focused on this verification
   * layer: that category expands, the rest start collapsed. Optional — the
   * plain issues view expands everything.
   */
  focusIssueCategory?: SubsystemIssueCategory;
  /**
   * Per-layer verification status from the host's lane summary (the same
   * derivation the maintainer's lane icons use). Forwarded to the issues
   * list so a layer with nothing to verify renders muted ("not applicable")
   * instead of a green check for a verification that never ran.
   */
  laneStatus?: SubsystemIssueListProps['laneStatus'];
  /**
   * Click an issue. The graph first focuses the target on the canvas itself —
   * a component target is selected and framed (any edge / trail focus
   * that would hide it is cleared), and a
   * module target frames that boundary frame — then this fires so the host can
   * open its own detail. Collapsing the card again reverses that (deselect +
   * zoom out). Other target kinds (flow / repo) have no node to frame and just
   * forward here.
   */
  onSelectIssue?: (issue: SubsystemIssue) => void;
  /** Apply an issue's deterministic fix. */
  onApplyIssueFix?: (issue: SubsystemIssue) => void;
  /** Hover an issue — transiently highlight its target (null on leave). */
  onHoverIssue?: (issue: SubsystemIssue | null) => void;
  /**
   * Host-injected reader/renderer for the bottom file drawer, keyed by
   * repo-root-relative path. Opening happens on declaration/file-tree clicks.
   * Keeps this package free of fs and code-view dependencies.
   */
  renderFileViewer?: (file: string, opts?: SubsystemOpenFileOptions) => ReactNode;
  /**
   * Host-injected multi-snippet viewer for a focused trail. When set,
   * clicking a flow step opens the code drawer with this content and
   * updates it as the focused step changes. Docks left for vertical layouts,
   * below the canvas for horizontal layouts.
   */
  renderTrailViewer?: (ctx: TrailViewerContext) => ReactNode;
  /**
   * Suppress the bottom file/trail drawer entirely. Focusing a step then
   * only frames it on the canvas (and dims the rest) without dropping a snippet
   * panel below — for embeds that want the camera to tell the story. Defaults
   * to false.
   */
  hideDrawer?: boolean;
  /**
   * Whether choosing a trail step (a click in the Trails panel, or stepping
   * with the keys) opens its code in the drawer. Pass `false` when the host
   * shows a step's code itself, on request: the step is then only focused on
   * the canvas, and the drawer is left for files opened from the Files list or
   * a declaration. A host `focusedTrailStep` with `showFile` still opens it.
   * Defaults to true.
   */
  stepOpensDrawer?: boolean;
  /**
   * Where the file/trail drawer docks. `auto` (default) follows the layout:
   * left of the canvas for a vertical layout, below it for a horizontal one.
   * `bottom` brings it up from under the canvas whatever the layout — for a
   * host too narrow for three columns — and `left` keeps it beside.
   */
  drawerPlacement?: 'auto' | 'left' | 'bottom';
  /**
   * For a screen too narrow to hold a sidebar beside the graph. The graph takes
   * the full width, and what the sidebar would show goes under it: for a trail,
   * one stop at a time with Previous and Next (see `StackedTrailPanel`); for a
   * host's view, the files or the issues, the list itself under a shorter graph.
   * The code drawer comes up from the bottom whatever `drawerPlacement` says.
   * Ignored with `hideSidebar`.
   */
  stacked?: boolean;
  /**
   * Like `canvasOverlay`, but told what is in focus and handed the way to open
   * the focused step's code — for a host that sets `stepOpensDrawer={false}`
   * and offers the code from a control of its own. Drawn after `canvasOverlay`.
   */
  renderCanvasOverlay?: (ctx: CanvasOverlayContext) => ReactNode;
  /**
   * Views of the host's own, listed first in the header's view switch (before
   * Containers / Trails / Files). The chosen one takes the whole sidebar.
   */
  sidebarViews?: readonly SubsystemSidebarView[];
  /** Told which host view is chosen: its id, or `null` for a built-in view. */
  onSidebarViewChange?: (id: string | null) => void;
  /**
   * Called when a source file is opened (repo-root-relative path).
   */
  onFileSelect?: (file: string) => void;
  /** Live verification status for the selected component. */
  componentVerification?: ComponentVerificationState | null;
  /**
   * Referenced-symbol click in the declaration panel → resolve it against the
   * host's graphify cache. The graph supplies the selected component's
   * purl/file so the host can pick the right repo graph; the host returns what
   * graphify knows (declaration / source / candidates).
   */
  onInspectSymbol?: (req: {
    purl: string;
    file: string;
    symbol: string;
    ref: DeclarationSymbolRef;
  }) => Promise<SymbolInspection | null> | SymbolInspection | null;
  /**
   * When set, the graph's trail working set — expanded flows and the
   * selected flow/step — is persisted to `localStorage` under this key and
   * restored on mount. Hosts key it by the model id so each model remembers
   * where the user left off. Omit to keep the state purely in-memory.
   */
  persistKey?: string;
  /**
   * Explicit frame colors for boundary regions, keyed by region key (the
   * component's `process` / `module` value, or the package purl key). A key
   * present here overrides the library's derived `packageColor`. Hosts use this
   * to pin the colors a given surface cares about (e.g. a marketing hero)
   * instead of accepting the hash. Unmapped regions keep the derived color.
   */
  boundaryColors?: Record<string, string>;
  /**
   * Process keys whose frames draw package chrome (dashed, rounded) instead
   * of runtime chrome (solid, square): the claim groups code organisation —
   * a library, an area, a proposal — not an accepted deployment unit. Hosts
   * derive this from their accepted C4 element set (a process no element
   * backs is code, not a box). Presentation only — ids, issue targeting and
   * membership are unchanged. See `BoundaryFrameOptions.codeProcessKeys`.
   */
  codeProcessKeys?: ReadonlySet<string>;
  /**
   * C4 facts for boundary regions, keyed by region key (the `process` value
   * or the package purl key): technology, description, container sort. A
   * process or package frame draws them in its header the way a C4 container
   * card does — hosts pass what their accepted C4 container states. Regions
   * not named here derive a technology from their members' `framework`.
   * See `BoundaryFrameOptions.regionDetails`.
   */
  regionDetails?: Readonly<Record<string, SubsystemRegionDetails>>;
  /**
   * Whether process / package frames start closed: drawn as a container card
   * with its members folded away and their lines rolled up onto it, the way a
   * C4 container view reads. The user opens frames from the card, by
   * double-click, or from the Containers list; a `persistKey` remembers the
   * result. Default true, except a model with a single container frame starts
   * open (there is nothing to compare collapsed cards against); pass `false`
   * to start with every frame laid out, `true` to force even a lone frame shut.
   */
  defaultFramesCollapsed?: boolean;
}

const nodeTypes: NodeTypes = {
  'subsystem-component': SubsystemComponentNode,
  'subsystem-group': SubsystemGroupNode,
};

const edgeTypes: EdgeTypes = {
  'subsystem-edge': SubsystemEdge,
};

// Memoized drawer body: only rebuilds children when the open target changes.
// Inner re-renders on every viewport pan/zoom and hover; recreating host
// elements then would churn their readFile closures and flash the file
// viewer's loading state on each render.
const FileDrawerContent = memo(function FileDrawerContent({
  render,
  file,
  startLine,
  endLine,
  fullFile,
}: {
  render: (file: string, opts?: SubsystemOpenFileOptions) => ReactNode;
  file: string;
  startLine?: number;
  endLine?: number;
  fullFile?: boolean;
}) {
  return (
    <>
      {render(
        file,
        startLine != null
          ? {
              startLine,
              ...(endLine != null ? { endLine } : {}),
              ...(fullFile ? { fullFile: true } : {}),
            }
          : undefined,
      )}
    </>
  );
});

function FileOverlayCloseButton({ onClose }: { onClose: () => void }) {
  const { theme } = useTheme();
  const muted = theme.colors.textMuted;
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      onClick={onClose}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      aria-label="Close file"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 22,
        height: 22,
        padding: 0,
        border: 'none',
        borderRadius: 4,
        background: hover ? theme.colors.border : 'transparent',
        color: hover ? theme.colors.text : muted,
        cursor: 'pointer',
        transition: 'background 120ms ease, color 120ms ease',
      }}
    >
      <X size={14} />
    </button>
  );
}

const TrailDrawerContent = memo(function TrailDrawerContent({
  render,
  trail,
  stepIndex,
  onOpenFile,
  resolveSymbol,
  onSymbolClick,
  onVisibleStepChange,
}: {
  render: (ctx: TrailViewerContext) => ReactNode;
  trail: SubsystemTrail;
  stepIndex: number | null;
  onOpenFile: (path: string, opts?: SubsystemOpenFileOptions) => void;
  resolveSymbol?: (query: TrailSymbolQuery) => string | null;
  onSymbolClick?: (symbol: string, query: TrailSymbolQuery) => void;
  onVisibleStepChange?: (index: number) => void;
}) {
  return (
    <>
      {render({
        trail,
        stepIndex,
        onOpenFile,
        resolveSymbol,
        onSymbolClick,
        onVisibleStepChange,
      })}
    </>
  );
});

interface InnerProps extends SubsystemComponentGraphProps {
  measured: { w: number; h: number } | null;
  filesActive: boolean;
  containersActive: boolean;
  sidebarScope: TrailSidebarScope;
  onSidebarTrailChange: (trailId: string | null) => void;
  /** The host view chosen in the switch, or `null`. */
  hostSidebarViewId: string | null;
}

function Inner({ components, trails, graphifyRelations, orderByLine, layoutDirection: layoutDirectionProp, defaultLayoutDirection = 'horizontal', onLayoutDirectionChange, hideLayoutToggle = false, refocusOnLayoutFlip = true, initialTrailId, onTrailSelect, focusedTrailStep, proposedTrailIds, proposedStepKeys, stepChange, stepNumberLabels: hostStepNumberLabels, stepHistory, proposedStep, focusedVariationStepIndexes, proposedComponentAliases, workingComponentAliases, removedComponentAliases, onTrailStepHover, onTrailHover, highlightedTrailIds, trailChanges, stepChanges, componentChanges, onReorderTrails, stepEmphasis, onRemoveStepEmphasis, onSelect, onOpenExternal, onEdgeSelect, measured: _measured, maxNodeWidth, showEdgeLabels, showSingletonFrames = true, moduleNesting, edgeView, hideSidebar, trailStepMode = 'focus', autoPlayTrails = false, trailAutoPlayIntervalMs = TRAIL_PLAY_PAUSE_MS, onAutoPlayStep, zoomOnTrailFocus = true, trailFocusDurationMs = 300, focusVerticalBiasPx = 0, graphTitle, showTrailTitle = false, description, notes, canvasOverlay, interactive = true, canvasBackground = 'theme', onLayoutReady, onNodeRects, sidebarExtra, sidebarAfterDescription, issues, showIssues, filesActive, sidebarScope, onSidebarTrailChange, focusIssueCategory, laneStatus, onSelectIssue, onApplyIssueFix, onHoverIssue, renderFileViewer, renderTrailViewer, onFileSelect, componentVerification, onInspectSymbol, boundaryColors, codeProcessKeys, regionDetails, defaultFramesCollapsed, containersActive, hideDrawer = false, stepOpensDrawer = true, drawerPlacement = 'auto', stacked: stackedProp = false, renderCanvasOverlay, sidebarViews, hostSidebarViewId, persistKey, liveEvents, agentsPanel }: InnerProps) {
  const { theme } = useTheme();
  const { fitView, fitBounds, setViewport } = useReactFlow();
  const flowWidth = useStore((state) => state.width);
  const flowHeight = useStore((state) => state.height);
  const minZoom = useStore((state) => state.minZoom);
  const maxZoom = useStore((state) => state.maxZoom);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const rawDescription = description?.trim();
  // The host caps the authored description; trim defensively for other hosts.
  const shortDescription =
    rawDescription && rawDescription.length > SUBSYSTEM_MODEL_DESCRIPTION_MAX
      ? `${rawDescription.slice(0, SUBSYSTEM_MODEL_DESCRIPTION_MAX - 1)}…`
      : rawDescription;
  const extendedNotes = notes?.trim();
  // The short description owns the top-left slot; a legacy model with only
  // notes falls back to a clamped preview of them.
  const descriptionPreview = shortDescription || extendedNotes;
  const hasNotes = Boolean(extendedNotes);
  const viewport = useViewport();
  // Restored once per mount from `localStorage` (see `readViewState`). Each
  // graph is its own tab/mount, so `persistKey` is stable for a mount.
  const persisted = useMemo(() => readViewState(persistKey), [persistKey]);
  // Host-local before/after links. The graph keeps the unchanged step in its
  // layout and camera bounds, while the sidebar still renders only live steps.
  const ghostLinksByTrail = useMemo(() => {
    const map = new Map<string, SubsystemTrailStepHistory[]>();
    for (const link of stepHistory ?? []) {
      const list = map.get(link.trailId) ?? [];
      list.push(link);
      map.set(link.trailId, list);
    }
    return map;
  }, [stepHistory]);
  const proposedEdgeId = proposedStep
    ? trailStepGraphEdgeId(proposedStep.step)
    : null;
  // Steps the model itself marks as proposed: a `proposed-*` status on the
  // step, or implied by a component it joins. On the canvas they draw dashed
  // like a host-staged step, in the colour of what the proposal does. In the
  // Trails panel they wear the same change marks a host supplies: + added,
  // − removed, a dot for changed. A step that runs through a component the
  // plan changes counts as changed there, so the list shows where the plan
  // lands; and a trail takes the mark its steps share, or "changed" when the
  // plan touches only part of it.
  const modelProposedSteps = useMemo(() => {
    const byAlias = new Map(components.map((c) => [c.alias, c]));
    const changesAt = (alias: string) => {
      const comp = byAlias.get(alias);
      return comp ? proposalAction(comp) === 'change' : false;
    };
    const edgeColors = new Map<string, string>();
    const stepMarks = new Map<string, Map<number, TrailChange>>();
    const trailMarks = new Map<string, TrailChange>();
    for (const trail of trails ?? []) {
      const marks = new Map<number, TrailChange>();
      trail.steps.forEach((step, i) => {
        const action = stepProposalAction(step, byAlias);
        if (action) {
          edgeColors.set(trailStepGraphEdgeId(step), proposalActionColor(theme, action));
          marks.set(i, action === 'add' ? 'added' : action === 'remove' ? 'removed' : 'changed');
        } else if (changesAt(step.from) || changesAt(step.to)) {
          marks.set(i, 'changed');
        }
      });
      if (marks.size === 0) continue;
      stepMarks.set(trail.id, marks);
      const kinds = new Set(marks.values());
      const whole = marks.size === trail.steps.length && kinds.size === 1;
      trailMarks.set(trail.id, whole ? [...kinds][0] : 'changed');
    }
    return { edgeColors, stepMarks, trailMarks };
  }, [components, trails, theme]);
  const proposalColorByEdgeId = modelProposedSteps.edgeColors;
  const proposedEdgeIds = useMemo(() => {
    const ids = new Set(modelProposedSteps.edgeColors.keys());
    if (proposedEdgeId) ids.add(proposedEdgeId);
    return ids;
  }, [proposedEdgeId, modelProposedSteps]);
  // What the host says wins over what the model's statuses imply.
  const panelTrailChanges = useMemo(() => {
    if (modelProposedSteps.trailMarks.size === 0) return trailChanges;
    return new Map([...modelProposedSteps.trailMarks, ...(trailChanges ?? [])]);
  }, [modelProposedSteps, trailChanges]);
  const panelStepChanges = useMemo(() => {
    if (modelProposedSteps.stepMarks.size === 0) return stepChanges;
    const merged = new Map<string, ReadonlyMap<number, TrailChange>>(modelProposedSteps.stepMarks);
    for (const [trailId, marks] of stepChanges ?? []) {
      merged.set(trailId, new Map([...(modelProposedSteps.stepMarks.get(trailId) ?? []), ...marks]));
    }
    return merged;
  }, [modelProposedSteps, stepChanges]);
  // The staged step is a variation of the step it would replace, not the next
  // sequential step. Share that label with the panel and the canvas edge.
  const proposedStepLabel = proposedStep
    ? variationStepNumber(proposedStep.stepIndex + 1)
    : null;
  const proposedStepNumberLabels = useMemo(
    () =>
      proposedStep && proposedStepLabel
        ? new Map<string, string>([
            [emphasisKey(proposedStep.trailId, proposedStep.step), proposedStepLabel],
          ])
        : undefined,
    [proposedStep, proposedStepLabel],
  );
  const panelStepNumberLabels = useMemo(() => {
    if (!hostStepNumberLabels) return proposedStepNumberLabels;
    if (!proposedStepNumberLabels) return hostStepNumberLabels;
    return new Map([...proposedStepNumberLabels, ...hostStepNumberLabels]);
  }, [hostStepNumberLabels, proposedStepNumberLabels]);
  const ghostEdgeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const links of ghostLinksByTrail.values()) {
      for (const link of links) ids.add(trailStepGraphEdgeId(link.previous));
    }
    return ids;
  }, [ghostLinksByTrail]);
  // Both accepted history and a staged proposal join the layout and the camera
  // bounds. The sidebar still renders only the live `trails` prop.
  const linkedEdgeIdsByTrail = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const add = (trailId: string, id: string) => {
      const ids = map.get(trailId) ?? new Set<string>();
      ids.add(id);
      map.set(trailId, ids);
    };
    for (const [trailId, links] of ghostLinksByTrail) {
      for (const link of links) add(trailId, trailStepGraphEdgeId(link.previous));
    }
    if (proposedStep) {
      if (proposedEdgeId) add(proposedStep.trailId, proposedEdgeId);
      // The step being varied stays in focus beside its staged replacement,
      // whichever of the two the guide currently points at.
      const sourceStep = trails
        ?.find((t) => t.id === proposedStep.trailId)
        ?.steps[proposedStep.stepIndex];
      if (sourceStep) add(proposedStep.trailId, trailStepGraphEdgeId(sourceStep));
    }
    return map;
  }, [ghostLinksByTrail, proposedStep, proposedEdgeId, trails]);
  const layoutTrails = useMemo(() => {
    let merged = trails ?? [];
    if (stepHistory?.length) {
      merged = merged.map((tl) => {
        const links = ghostLinksByTrail.get(tl.id);
        if (!links?.length) return tl;
        const steps = [...tl.steps];
        // Descending order keeps earlier original indices stable when several
        // steps of one trail were changed or removed in the same proposal.
        for (const link of [...links].sort((a, b) => b.stepIndex - a.stepIndex)) {
          // The accepted variation can already be a live row beside its
          // original; never duplicate the previous step in the layout.
          const previousKey = trailStepGraphEdgeId(link.previous);
          if (steps.some((step) => trailStepGraphEdgeId(step) === previousKey)) {
            continue;
          }
          const at =
            link.kind === 'changed'
              ? Math.min(link.stepIndex + 1, steps.length)
              : Math.min(link.stepIndex, steps.length);
          steps.splice(at, 0, link.previous);
        }
        return { ...tl, steps };
      });
    }
    if (proposedStep) {
      merged = merged.map((tl) => {
        if (tl.id !== proposedStep.trailId) return tl;
        const steps = [...tl.steps];
        steps.splice(Math.min(proposedStep.stepIndex + 1, steps.length), 0, proposedStep.step);
        return { ...tl, steps };
      });
    }
    return merged;
  }, [trails, stepHistory, ghostLinksByTrail, proposedStep]);
  // Every step in a host-declared variation group stays in the focused set,
  // even though the guide only names one of them as its active step. Indexes
  // are resolved against `layoutTrails`, which also carries the staged step.
  const variationEdgeIdsByTrail = useMemo(() => {
    const map = new Map<string, Set<string>>();
    if (!focusedVariationStepIndexes) return map;
    for (const [trailId, indexes] of focusedVariationStepIndexes) {
      const tl = layoutTrails.find((t) => t.id === trailId);
      if (!tl) continue;
      const ids = new Set<string>();
      for (const index of indexes) {
        const step = tl.steps[index];
        if (step) ids.add(trailStepGraphEdgeId(step));
      }
      if (ids.size > 0) map.set(trailId, ids);
    }
    return map;
  }, [focusedVariationStepIndexes, layoutTrails]);
  const graphEdges = useMemo(
    () => deriveGraphEdges({ trails: layoutTrails }),
    [layoutTrails],
  );
  const [built, setBuilt] = useState<{
    nodes: Node[];
    edges: Edge[];
    absoluteRects: Map<string, { x: number; y: number; width: number; height: number }>;
  }>({
    nodes: [],
    edges: [],
    absoluteRects: new Map(),
  });

  // React Flow's `fitBounds` always centres the bounds. A host may need the
  // diagram deliberately lower (e.g. to leave room for status chrome over the
  // canvas), so recompute the same viewport and shift only its screen-space y.
  const fitBoundsWithBias = useCallback(
    (
      bounds: { x: number; y: number; width: number; height: number },
      options: { padding: number; duration?: number },
    ) => {
      if (
        !focusVerticalBiasPx ||
        flowWidth <= 0 ||
        flowHeight <= 0
      ) {
        void fitBounds(bounds, options);
        return;
      }
      const viewport = getViewportForBounds(
        bounds,
        flowWidth,
        flowHeight,
        minZoom,
        maxZoom,
        options.padding,
      );
      void setViewport(
        { ...viewport, y: viewport.y + focusVerticalBiasPx },
        { duration: options.duration },
      );
    },
    [
      fitBounds,
      setViewport,
      flowWidth,
      flowHeight,
      minZoom,
      maxZoom,
      focusVerticalBiasPx,
    ],
  );

  const fitGraphContents = useCallback(
    (duration = 300) => {
      const edges = built.edges.map((edge) => {
        const data = edge.data as
          | {
              labelX?: number;
              labelY?: number;
              elkPathPoints?: { x: number; y: number }[];
            }
          | undefined;
        return {
          points: data?.elkPathPoints,
          labelCenter:
            data?.labelX != null && data.labelY != null
              ? { x: data.labelX, y: data.labelY }
              : undefined,
        };
      });
      const bounds = graphGeometryBounds(
        built.absoluteRects.values(),
        edges,
        { width: EDGE_LABEL_WIDTH, height: EDGE_LABEL_HEIGHT },
      );
      if (!bounds) {
        fitView({
          padding: 0.1,
          includeHiddenNodes: false,
          minZoom: 0.05,
          maxZoom: 2,
          duration,
        });
        return;
      }
      fitBoundsWithBias(bounds, { padding: 0.1, duration });
    },
    [built.absoluteRects, built.edges, fitBoundsWithBias, fitView],
  );
  const [layoutReady, setLayoutReady] = useState(false);
  const transparentCanvas = canvasBackground === 'transparent';

  // Host notifications. Refs keep the callbacks out of effect deps so an
  // inline arrow from the host does not re-fire them each render.
  const onLayoutReadyRef = useRef(onLayoutReady);
  onLayoutReadyRef.current = onLayoutReady;
  const onNodeRectsRef = useRef(onNodeRects);
  onNodeRectsRef.current = onNodeRects;
  const onAutoPlayStepRef = useRef(onAutoPlayStep);
  onAutoPlayStepRef.current = onAutoPlayStep;
  useEffect(() => {
    if (layoutReady) onLayoutReadyRef.current?.();
  }, [layoutReady]);
  useEffect(() => {
    const cb = onNodeRectsRef.current;
    if (!cb || !layoutReady) return;
    const rects: SubsystemNodeRect[] = [];
    for (const n of built.nodes) {
      if (n.type === 'subsystem-group') continue;
      const r = built.absoluteRects.get(n.id);
      if (!r) continue;
      rects.push({
        alias: n.id,
        x: r.x * viewport.zoom + viewport.x,
        y: r.y * viewport.zoom + viewport.y,
        width: r.width * viewport.zoom,
        height: r.height * viewport.zoom,
      });
    }
    cb(rects);
  }, [built, viewport, layoutReady]);

  // --- Layout direction -----------------------------------------------------
  // The graph owns direction unless the host passes `layoutDirection`. A change
  // is sequenced so old edge routes never cut across the new layout: edges fade
  // out, ELK re-lays out while the nodes slide to their new slots, then the
  // edges fade back in. Two values keep that honest: `requestedDirection` is
  // what the toggle shows, `committedDirection` is what ELK last ran with.
  const [ownDirection, setOwnDirection] = useState<SubsystemLayoutDirection>(
    () => persisted.layoutDirection ?? defaultLayoutDirection,
  );
  const requestedDirection = layoutDirectionProp ?? ownDirection;
  const [committedDirection, setCommittedDirection] =
    useState<SubsystemLayoutDirection>(requestedDirection);
  const [layoutFlipping, setLayoutFlipping] = useState(false);
  const flipSawPendingLayoutRef = useRef(false);
  /** Pending fade-out timer; non-null only between request and commit. */
  const flipFadeTimerRef = useRef<number | null>(null);
  /** Set when a layout flip starts; the camera refits once layout lands. */
  const refitAfterLayoutRef = useRef(false);
  /** A host-driven step focus owns the camera across frame-layout flips. */
  const stepFocusActiveRef = useRef(false);
  const focusEdgeIdsRef = useRef<ReadonlySet<string> | null>(null);
  const fitFocusBoundsRef = useRef<(ids: ReadonlySet<string>) => void>(() => {});

  /** Solo layout: only this trail's components and edges are laid out. */
  const [layoutTrailId, setLayoutTrailId] = useState<string | null>(null);
  const [committedTrailId, setCommittedTrailId] = useState<string | null>(null);

  // Closed container cards. A frame folds its members away and rolls their
  // lines up onto the card; opening it again lays the members back out. Each
  // toggle is a layout flip like a direction change: ELK re-runs behind the
  // edge fade while the frames slide to their new slots.
  // Stored as a default plus exceptions so "close all" needs no knowledge of
  // which frames the layout will produce: `framesCollapsed` is the default
  // every card frame takes, `toggledGroupIds` the frames flipped away from it.
  // A lone container starts open — a single collapsed card hides the whole
  // model behind one box with nothing to compare it against. An explicit
  // `defaultFramesCollapsed` still wins; so does a persisted choice.
  const resolvedDefaultFramesCollapsed = useMemo(() => {
    if (defaultFramesCollapsed !== undefined) return defaultFramesCollapsed;
    try {
      const count = buildBoundaryLayoutGroups(
        { components },
        { showSingletonFrames, moduleNesting, codeProcessKeys },
      ).filter((g) => isCardFrame(g.region)).length;
      return count <= 1 ? false : true;
    } catch {
      return true;
    }
  }, [components, showSingletonFrames, moduleNesting, codeProcessKeys, defaultFramesCollapsed]);
  const [framesCollapsed, setFramesCollapsed] = useState<boolean>(
    () => persisted.framesCollapsed ?? resolvedDefaultFramesCollapsed,
  );
  const [toggledGroupIds, setToggledGroupIds] = useState<ReadonlySet<string>>(
    () => new Set(persisted.toggledFrames ?? []),
  );
  // Picking a trail opens the container cards that hold its cast, so the flow
  // reads as its components instead of a row of folded boxes. Derived rather
  // than written into the user's frame state: clearing the trail — or moving to
  // another — restores exactly the frames they had open before.
  const trailFrameIds = useMemo<ReadonlySet<string>>(() => {
    if (!layoutTrailId) return new Set();
    const trail = (trails ?? []).find((t) => t.id === layoutTrailId);
    if (!trail) return new Set();
    const aliases = new Set<string>();
    for (const step of trail.steps) {
      aliases.add(step.from);
      aliases.add(step.to);
    }
    return cardFramesForAliases(
      { components },
      aliases,
      { showSingletonFrames, moduleNesting, codeProcessKeys },
    );
  }, [layoutTrailId, trails, components, showSingletonFrames, moduleNesting, codeProcessKeys]);
  // `framesCollapsed` is the default every card takes; a toggled id is the
  // exception. Opening a trail's frames therefore means adding them to the
  // default-collapsed set (or removing them from the default-open one).
  const effectiveToggledGroupIds = useMemo<ReadonlySet<string>>(() => {
    if (trailFrameIds.size === 0) return toggledGroupIds;
    const next = new Set(toggledGroupIds);
    for (const id of trailFrameIds) {
      if (framesCollapsed) next.add(id);
      else next.delete(id);
    }
    return next;
  }, [toggledGroupIds, trailFrameIds, framesCollapsed]);
  const [committedCollapsed, setCommittedCollapsed] = useState<{
    framesCollapsed: boolean;
    toggled: ReadonlySet<string>;
  }>({ framesCollapsed, toggled: effectiveToggledGroupIds });
  const toggleCollapsed = useCallback((groupId: string) => {
    setToggledGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);
  const setAllFramesCollapsed = useCallback((collapsed: boolean) => {
    setFramesCollapsed(collapsed);
    setToggledGroupIds(new Set());
  }, []);
  const collapsedKey = `${framesCollapsed ? 'closed' : 'open'}:${Array.from(effectiveToggledGroupIds).sort().join(',')}`;
  const committedCollapsedKey = `${committedCollapsed.framesCollapsed ? 'closed' : 'open'}:${Array.from(committedCollapsed.toggled).sort().join(',')}`;

  const changeLayoutDirection = useCallback(
    (next: SubsystemLayoutDirection) => {
      if (next === requestedDirection) return;
      if (layoutDirectionProp == null) setOwnDirection(next);
      onLayoutDirectionChange?.(next);
    },
    [layoutDirectionProp, onLayoutDirectionChange, requestedDirection],
  );

  // A focused trail that disappears (model reload) releases the solo layout
  // instead of pinning the canvas to a slice that no longer exists.
  useEffect(() => {
    if (layoutTrailId && !(trails ?? []).some((t) => t.id === layoutTrailId)) {
      setLayoutTrailId(null);
    }
  }, [trails, layoutTrailId]);

  const requestedLayoutKey = `${requestedDirection}|${layoutTrailId ?? ''}|${collapsedKey}`;
  const committedLayoutKey = `${committedDirection}|${committedTrailId ?? ''}|${committedCollapsedKey}`;

  // Beat 1: request → fade the edges out, then commit the direction / focus
  // (which re-runs ELK). Reduced-motion users get the new layout immediately.
  useEffect(() => {
    if (requestedLayoutKey === committedLayoutKey) {
      // A host can revert a request before the fade-out commits. Drop the
      // pending flip instead of leaving the canvas edge-less until the safety
      // timeout. A normal commit also lands here (request now equals
      // committed), but by then the timer ref is already null — and the
      // pending refit must survive that pass.
      if (flipFadeTimerRef.current != null) {
        clearTimeout(flipFadeTimerRef.current);
        flipFadeTimerRef.current = null;
        setLayoutFlipping(false);
        refitAfterLayoutRef.current = false;
      }
      return;
    }
    refitAfterLayoutRef.current = refocusOnLayoutFlip;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setCommittedDirection(requestedDirection);
      setCommittedTrailId(layoutTrailId);
      setCommittedCollapsed({ framesCollapsed, toggled: effectiveToggledGroupIds });
      return;
    }
    flipSawPendingLayoutRef.current = false;
    setLayoutFlipping(true);
    flipFadeTimerRef.current = window.setTimeout(() => {
      flipFadeTimerRef.current = null;
      setCommittedDirection(requestedDirection);
      setCommittedTrailId(layoutTrailId);
      setCommittedCollapsed({ framesCollapsed, toggled: effectiveToggledGroupIds });
    }, LAYOUT_FLIP_EDGE_MS);
    return () => {
      if (flipFadeTimerRef.current != null) {
        clearTimeout(flipFadeTimerRef.current);
        flipFadeTimerRef.current = null;
      }
    };
  }, [
    requestedLayoutKey,
    committedLayoutKey,
    refocusOnLayoutFlip,
    requestedDirection,
    layoutTrailId,
    framesCollapsed,
    effectiveToggledGroupIds,
  ]);

  // Beat 3: the committed layout has settled → the node slide is over, fade
  // the edges back in. The ref keeps the OLD `layoutReady` (still true until
  // the new pass 1 commits) from ending the flip before the layout swaps.
  useEffect(() => {
    if (!layoutFlipping) return;
    if (!layoutReady) {
      flipSawPendingLayoutRef.current = true;
      return;
    }
    if (!flipSawPendingLayoutRef.current) return;
    const t = setTimeout(() => setLayoutFlipping(false), LAYOUT_FLIP_NODE_MS);
    return () => clearTimeout(t);
  }, [layoutFlipping, layoutReady]);

  // Camera: a direction flip moves the whole graph, and a vertical layout grows
  // downward, so keeping the old viewport would leave most of it off-screen.
  // Refit once the new layout is final — for both the animated flip and the
  // reduced-motion instant swap. The edge reveal is separate (beat 3 above).
  // Keyed on `built` as well as `layoutReady`: whichever of the two passes
  // lands last is the one that has the final positions.
  useEffect(() => {
    if (!layoutReady) return;
    // A staged proposal changes the graph's content without changing the
    // layout flip keys, so the camera must re-fit whenever the new layout
    // lands — not only for an animated direction/frame flip. While a step is
    // focused, its edge group owns the camera; never fall back to a
    // whole-graph fit here.
    const shouldRefitFocus = focusEdgeIdsRef.current != null;
    const shouldRefitGraph = refitAfterLayoutRef.current;
    refitAfterLayoutRef.current = false;
    if (!shouldRefitFocus && !shouldRefitGraph) return;
    requestAnimationFrame(() => {
      if (shouldRefitFocus && focusEdgeIdsRef.current) {
        fitFocusBoundsRef.current(focusEdgeIdsRef.current);
      } else {
        fitGraphContents(LAYOUT_FLIP_NODE_MS);
      }
    });
  }, [built, layoutReady, fitGraphContents]);

  // Persist the choice so a model reopens the way it was left.
  useEffect(() => {
    if (!persistKey) return;
    writeViewState(persistKey, { layoutDirection: requestedDirection });
  }, [persistKey, requestedDirection]);
  useEffect(() => {
    if (!persistKey) return;
    writeViewState(persistKey, { framesCollapsed, toggledFrames: Array.from(toggledGroupIds) });
  }, [persistKey, framesCollapsed, toggledGroupIds]);

  // Safety net: never leave the canvas edge-less if a layout pass stalls
  // (measurement never lands, ELK hangs). The edges come back; the layout
  // stays wherever it got to.
  useEffect(() => {
    if (!layoutFlipping) return;
    const t = setTimeout(() => setLayoutFlipping(false), 5000);
    return () => clearTimeout(t);
  }, [layoutFlipping]);

  const [selected, setSelected] = useState<SubsystemComponent | null>(null);
  /** Bottom drawer: single file or trail multi-snippet mode. */
  const [drawerTarget, setDrawerTarget] = useState<DrawerTarget | null>(null);
  /** Full-file layer over an open trail drawer — trail stays mounted. */
  const [fileOverlay, setFileOverlay] = useState<{
    file: string;
    startLine?: number;
    endLine?: number;
  } | null>(null);
  // Mirror so step-focus can decide whether to wait for the drawer open
  // transition before fitView (avoids framing against full-height canvas).
  const drawerOpenRef = useRef(false);
  drawerOpenRef.current = drawerTarget != null;
  // Pending deferred fit after opening the drawer; cancelled on re-entry / unmount.
  const pendingFocusFitRef = useRef<number | null>(null);
  // Trail focus — selected flow (or step) is full strength; other
  // opened-flow members stay visible but dimmed; everything else is hidden.
  // Restored from the persisted view state when a `persistKey` is set.
  const [focusedTrailId, setFocusedTrailId] = useState<string | null>(
    persisted.focusedTrailId ?? null,
  );
  // `null` = whole flow focused; a number = that single step's edge focused.
  const [focusedStepIndex, setFocusedStepIndex] = useState<number | null>(
    persisted.focusedStepIndex ?? null,
  );
  // Hovered trail in the flows panel: dims every canvas node/edge not
  // involved in the hover preview (or selected ∪ hovered when a step is
  // focused). `stepIndex: null` = whole flow (collapsed title hover);
  // a number = that step. Transient — no drawer. Camera only reframes when
  // a step is already selected.
  const [hoveredTrailStep, setHoveredTrailStep] = useState<{
    trailId: string;
    stepIndex: number | null;
  } | null>(null);
  // Each trail row delays its hover preview by TRAIL_HOVER_PREVIEW_MS but
  // reports mouseleave at once, so crossing from one row to the next would
  // clear the preview and flash the whole graph bright before the next row's
  // preview lands. The clear waits the same beat and is dropped if any newer
  // preview (hover, focus, autoplay) has replaced the one being left.
  const hoverLeaveTimerRef = useRef<number | null>(null);
  const cancelPendingHoverLeave = useCallback(() => {
    if (hoverLeaveTimerRef.current != null) {
      window.clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  }, []);
  const scheduleHoverLeave = useCallback(
    (leaving: typeof hoveredTrailStep) => {
      cancelPendingHoverLeave();
      hoverLeaveTimerRef.current = window.setTimeout(() => {
        hoverLeaveTimerRef.current = null;
        setHoveredTrailStep((prev) => (prev === leaving ? null : prev));
      }, TRAIL_HOVER_PREVIEW_MS);
    },
    [cancelPendingHoverLeave],
  );
  useEffect(() => () => cancelPendingHoverLeave(), [cancelPendingHoverLeave]);
  // Diagnostics area tab: issues list vs the Maintain agent pipeline.
  const [diagnosticsTab, setDiagnosticsTab] = useState<'issues' | 'agents'>(
    () => persisted.diagnosticsTab ?? 'issues',
  );
  // One edge source at a time. Prefer runtime steps when trails exist;
  // otherwise draw static relations, unless the caller picks explicitly.
  // A solo trail layout only draws that flow's steps, so the trail edge source
  // is the only one that can render anything.
  const resolvedEdgeView: SubsystemEdgeView = committedTrailId
    ? 'trails'
    : edgeView ??
    ((trails?.length ?? 0) > 0
      ? 'trails'
      : (graphifyRelations?.length ?? 0) > 0
        ? 'graphify'
        : 'trails');
  // Trail flows the user has expanded (via the title row). Closed by
  // default so a graph with several flows doesn't dump every step list at once.
  // Restored from the persisted view state when a `persistKey` is set.
  const [expandedTrails, setExpandedTrails] = useState<Set<string>>(
    () => new Set(persisted.expandedTrails ?? []),
  );
  // Sidebar width lives in the shared GraphWithSidebar chrome — draggable and
  // persisted under `principal.subsystems.sidebarWidth.<persistKey>`. The graph
  // caps it at half the view width so the canvas keeps room to breathe;
  // a width saved under the old view-state key still seeds the panel once.
  const sidebarMaxWidth = useMemo(
    () => Math.max((_measured?.w ?? 680) * 0.5, 240),
    [_measured?.w],
  );
  // Persist the trail working set per model. Each write merges into the
  // stored blob, so the three fields never clobber one another.
  useEffect(() => {
    if (!persistKey) return;
    writeViewState(persistKey, {
      expandedTrails: Array.from(expandedTrails),
    });
  }, [persistKey, expandedTrails]);
  useEffect(() => {
    if (!persistKey) return;
    writeViewState(persistKey, { focusedTrailId });
  }, [persistKey, focusedTrailId]);
  useEffect(() => {
    if (!persistKey) return;
    writeViewState(persistKey, { focusedStepIndex });
  }, [persistKey, focusedStepIndex]);
  useEffect(() => {
    if (!persistKey) return;
    writeViewState(persistKey, { diagnosticsTab });
  }, [persistKey, diagnosticsTab]);
  // Ref mirror of `selected` so the SUBSYSTEM_CALLBACKS click handler (a
  // closure over the effect deps) can toggle without a stale value.
  const selectedRef = useRef<SubsystemComponent | null>(null);
  selectedRef.current = selected;
  // The module frame an issue card framed. A module target selects no node and
  // no edge, so nothing else records that focus — without this the canvas has
  // no way to tell a module focus it still owns from one a later click took
  // over, and the camera would stay parked on the region forever.
  const issueModuleFocusRef = useRef<string | null>(null);
  // Ref mirror of the open file drawer target for tree-click toggle.
  const openFileRef = useRef<{ file: string; startLine?: number } | null>(null);
  const openFile =
    fileOverlay?.file ??
    (drawerTarget?.kind === 'file' ? drawerTarget.file : null);
  openFileRef.current = fileOverlay
    ? { file: fileOverlay.file, startLine: fileOverlay.startLine }
    : drawerTarget?.kind === 'file'
      ? { file: drawerTarget.file, startLine: drawerTarget.startLine }
      : null;

  const focusedTrail = useMemo(() => {
    if (drawerTarget?.kind !== 'trail' || !trails) return null;
    return trails.find((t) => t.id === drawerTarget.trailId) ?? null;
  }, [drawerTarget, trails]);
  // Autoplay focus: a sidebar-less embed has no expanded flow to "open", so
  // branding every step as a selection would hide all other nodes. Instead the
  // autoplay sets this (flow id + step) to frame the step and dim the rest —
  // same treatment as hover — without hiding anything. Declared before the
  // overlay memos, which read it to title the canvas chip + step bar.
  const [autoPlayFocus, setAutoPlayFocus] = useState<
    { trailId: string; stepIndex: number } | null
  >(null);
  // Ref mirror of the drawer's trail id so the symbol resolver stays
  // stable across graph re-renders (the drawer is memoized on callback identity).
  const drawerTrailIdRef = useRef<string | null>(null);
  drawerTrailIdRef.current = focusedTrail?.id ?? null;

  // Trail shown on the canvas title chip (focus, hover highlight, or
  // autoplay focus).
  const overlayTrailTitle = useMemo(() => {
    if (!showTrailTitle || !trails?.length) return null;
    const id =
      focusedTrailId ??
      autoPlayFocus?.trailId ??
      hoveredTrailStep?.trailId;
    if (!id) return null;
    return trails.find((t) => t.id === id)?.title ?? null;
  }, [
    showTrailTitle,
    trails,
    focusedTrailId,
    autoPlayFocus,
    hoveredTrailStep,
  ]);

  // Active step for the bottom-of-title progress + annotation chip.
  const overlayTrailStep = useMemo(() => {
    if (!showTrailTitle || !trails?.length) return null;
    const tlId =
      focusedTrailId ??
      autoPlayFocus?.trailId ??
      hoveredTrailStep?.trailId ??
      null;
    let stepIndex: number | null = null;
    if (focusedTrailId != null) {
      stepIndex = focusedStepIndex;
    } else if (autoPlayFocus != null) {
      stepIndex = autoPlayFocus.stepIndex;
    } else if (hoveredTrailStep != null) {
      stepIndex = hoveredTrailStep.stepIndex;
    }
    if (tlId == null || stepIndex == null) return null;
    const tl = trails.find((t) => t.id === tlId);
    const step = tl?.steps[stepIndex];
    if (!step || !tl) return null;
    return {
      index: stepIndex + 1,
      total: tl.steps.length,
      annotation: step.annotation,
    };
  }, [
    showTrailTitle,
    trails,
    focusedTrailId,
    focusedStepIndex,
    autoPlayFocus,
    hoveredTrailStep,
  ]);

  const drawerTitle = useMemo(() => {
    if (!drawerTarget) return null;
    if (drawerTarget.kind === 'file') return drawerTarget.file;
    // Trail steps already show their own file header per file, so the drawer
    // title is just the trail name.
    const tl = focusedTrail;
    if (!tl) return null;
    return tl.title;
  }, [drawerTarget, focusedTrail]);

  // Segmented step readout for trail drawers — a single file has no position.
  // Follows the viewport once the code view reports a scroll, and falls back to
  // the selected step until it does.
  const [visibleStepIndex, setVisibleStepIndex] = useState<number | null>(null);
  const drawerStepIndex = drawerTarget?.kind === 'trail' ? drawerTarget.stepIndex : null;
  // Reset when the drawer switches trail (or closes) — synchronously, so the bar
  // never paints the previous trail's position. A step change *within* the same
  // trail is deliberately not reset: the code view scrolls to the new step and
  // the viewport tracker carries the fill across that scroll. Resetting on step
  // change flashed — the post-paint effect snapped the fill to the target, then
  // Pierre's smooth scroll re-reported the old viewport, bouncing target → old →
  // target.
  const activeTrailId = focusedTrail?.id ?? null;
  const [visibleTrailId, setVisibleTrailId] = useState(activeTrailId);
  if (activeTrailId !== visibleTrailId) {
    setVisibleTrailId(activeTrailId);
    setVisibleStepIndex(null);
  }
  const drawerProgress = useMemo(() => {
    if (drawerStepIndex == null || !focusedTrail) return null;
    return { index: visibleStepIndex ?? drawerStepIndex, total: focusedTrail.steps.length };
  }, [drawerStepIndex, focusedTrail, visibleStepIndex]);

  // Refresh selected component when the components list updates (e.g. verify
  // writes back declarationSpan).
  useEffect(() => {
    if (!selected) return;
    const fresh = components.find((c) => c.alias === selected.alias);
    if (fresh && fresh !== selected) setSelected(fresh);
  }, [components, selected]);

  // Pass 1: build with estimated widths so React Flow can measure the DOM.
  // The pane stays hidden until Pass 2 completes. Key off layout-affecting
  // fields only — declarationSpan updates after verify must not re-run ELK.
  // Solo layout: a trail focus filters the model down to that flow's endpoints
  // (and drops graphify relations) before it reaches ELK. Built from the
  // COMMITTED trail, not the requested one, so the swap happens behind the
  // edge fade like every other layout flip.
  const layoutDoc = useMemo(() => {
    if (!committedTrailId) return { components, trails: layoutTrails };
    const trail = (layoutTrails ?? []).find((t) => t.id === committedTrailId);
    if (!trail) return { components, trails };
    // Host-local removal ghosts stay in the layout even when their steps are
    // gone; otherwise accepting a removal would make the node vanish from a
    // solo-focused flow instead of leaving the dim record the user asked for.
    const aliases = new Set<string>(removedComponentAliases);
    for (const step of trail.steps) {
      aliases.add(step.from);
      aliases.add(step.to);
    }
    return {
      components: components.filter((c) => aliases.has(c.alias)),
      trails: [trail],
    };
  }, [components, layoutTrails, committedTrailId, removedComponentAliases]);
  const layoutRelations = committedTrailId ? undefined : graphifyRelations;

  const layoutKey = useMemo(
    () =>
      subsystemGraphLayoutKey({
        components: layoutDoc.components,
        trails: layoutDoc.trails,
        graphifyRelations: layoutRelations,
      }) + `|collapsed:${committedCollapsedKey}`,
    [layoutDoc, layoutRelations, committedCollapsedKey],
  );
  const layoutDocRef = useRef(layoutDoc);
  const layoutRelationsRef = useRef(layoutRelations);
  const committedCollapsedRef = useRef(committedCollapsed);
  layoutDocRef.current = layoutDoc;
  layoutRelationsRef.current = layoutRelations;
  committedCollapsedRef.current = committedCollapsed;

  // Track measured dimensions from React Flow's dimension changes.
  // These arrive as { type: 'dimensions', id, dimensions } in onNodesChange.
  // Retained across same-id layoutKey updates so Pass 2 can run without a remount.
  const measuredDimsRef = useRef(new Map<string, { width: number; height: number }>());
  const pendingMeasuredRef = useRef(false);
  const prevMeasuredSigRef = useRef('');
  const pass2DoneRef = useRef(false);
  const pass2GenRef = useRef(0);

  useEffect(() => {
    let alive = true;
    pass2DoneRef.current = false;
    prevMeasuredSigRef.current = '';
    // Bump generation so any in-flight Pass 2 from the prior layoutKey is ignored.
    pass2GenRef.current += 1;
    const doc = layoutDocRef.current;
    void buildSubsystemGraph(doc, {
      maxNodeWidth,
      showEdgeLabels,
      showSingletonFrames,
      moduleNesting,
      graphifyRelations: layoutRelationsRef.current,
      orderByLine,
      layoutDirection: committedDirection,
      codeProcessKeys,
      regionDetails,
      collapsedGroupIds: committedCollapsedRef.current.toggled,
      cardFramesCollapsed: committedCollapsedRef.current.framesCollapsed,
    })
      .then(({ nodes, edges: e, absoluteRects }) => {
        if (!alive) return;
        // Prune dims for removed leaves; keep measurements for stable ids so a
        // live update can finish Pass 2 without waiting on new `dimensions` events.
        const leafIds = new Set(
          nodes.filter((n) => n.type !== 'subsystem-group').map((n) => n.id),
        );
        for (const id of measuredDimsRef.current.keys()) {
          if (!leafIds.has(id)) measuredDimsRef.current.delete(id);
        }
        setBuilt({ nodes, edges: e as Edge[], absoluteRects });
        setLayoutReady(false);
      })
      .catch((err) => {
        console.warn('[subsystem-graph] initial layout failed:', err);
        if (!alive) return;
        // Reveal the cover even on failure so the UI is not stuck forever.
        setBuilt({ nodes: [], edges: [], absoluteRects: new Map() });
        setLayoutReady(true);
      });
    return () => { alive = false; };
  }, [layoutKey, maxNodeWidth, showEdgeLabels, moduleNesting, committedDirection]);

  // Pass 2: once every leaf node has a measured dimension, re-run ELK.
  // Group parents are sized by ELK, not measured — exclude them or pass 2
  // would wait forever for dimensions that never arrive.
  const triggerPass2 = useCallback(() => {
    if (pass2DoneRef.current) return;
    const dims = measuredDimsRef.current;
    const leafNodes = built.nodes.filter((n) => n.type !== 'subsystem-group');
    if (leafNodes.length === 0) {
      pass2DoneRef.current = true;
      setLayoutReady(true);
      return;
    }
    if (dims.size < leafNodes.length) return;
    const sig = leafNodes.map((n) => `${n.id}:${dims.get(n.id)?.width ?? '?'}`).join(',');
    if (sig.includes('?:')) return;
    if (sig === prevMeasuredSigRef.current) return;
    prevMeasuredSigRef.current = sig;
    pendingMeasuredRef.current = false;
    pass2DoneRef.current = true;

    const measuredWidths = new Map(leafNodes.map((n) => [n.id, dims.get(n.id)!.width]));
    const measuredHeights = new Map(leafNodes.map((n) => [n.id, dims.get(n.id)!.height]));
    const gen = ++pass2GenRef.current;
    void buildSubsystemGraph(
      layoutDoc,
      { maxNodeWidth, showEdgeLabels, measuredWidths, measuredHeights, showSingletonFrames, moduleNesting, graphifyRelations: layoutRelations, orderByLine, layoutDirection: committedDirection, codeProcessKeys, regionDetails, collapsedGroupIds: committedCollapsed.toggled, cardFramesCollapsed: committedCollapsed.framesCollapsed },
    )
      .then(({ nodes, edges: e, absoluteRects }) => {
        if (gen !== pass2GenRef.current) return;
        setBuilt({ nodes, edges: e as Edge[], absoluteRects });
        setLayoutReady(true);
      })
      .catch((err) => {
        console.warn('[subsystem-graph] measured layout failed:', err);
        if (gen !== pass2GenRef.current) return;
        // Reveal Pass 1 layout rather than leaving the cover up forever.
        setLayoutReady(true);
      });
  }, [built.nodes, layoutDoc, layoutRelations, orderByLine, maxNodeWidth, showEdgeLabels, moduleNesting, committedDirection, committedCollapsed]);

  // After Pass 1 commits, try Pass 2 immediately with retained measurements.
  // Same-id live updates often get no new React Flow `dimensions` events, so
  // waiting only on onNodesChange leaves the cover stuck.
  useEffect(() => {
    if (layoutReady) return;
    if (built.nodes.length === 0) return;
    queueMicrotask(() => triggerPass2());
  }, [built, layoutReady, triggerPass2]);

  // Safety net: never leave the cover up if measurements never arrive (e.g. new
  // leaf ids before remount) and Pass 2 cannot run.
  useEffect(() => {
    if (layoutReady) return;
    if (built.nodes.length === 0) return;
    const t = setTimeout(() => {
      setLayoutReady((ready) => {
        if (ready) return ready;
        console.warn('[subsystem-graph] Pass 2 timed out; revealing Pass 1 layout');
        return true;
      });
    }, 2500);
    return () => clearTimeout(t);
  }, [built, layoutReady]);

  // Node components call SUBSYSTEM_CALLBACKS.onSelect on click (their inner
  // onClick stops React Flow propagation), so wire selection + width through it.
  // Lookup from edge id → the authored SubsystemComponentEdge (for onEdgeSelect).
  const edgeById = useMemo(() => new Map(graphEdges.map((e) => [e.id, e])), [graphEdges]);

  // Shared edge-selection logic used by both React Flow's onEdgeClick and the
  // clickable edge label (SUBSYSTEM_CALLBACKS.onEdgeSelect).
  // Set further down, once trail focus exists: focuses the step an edge draws.
  const focusStepOfEdgeRef = useRef<((edgeId: string) => boolean) | null>(null);
  const selectEdge = useCallback(
    (edgeId: string) => {
      // A line of the trail in focus is one of its steps: pressing it focuses
      // that step, rather than dropping the trail for a bare edge selection.
      if (focusStepOfEdgeRef.current?.(edgeId)) return;
      if (selectedEdgeIdRef.current === edgeId) {
        setSelectedEdgeId(null);
        return;
      }
      const src = edgeById.get(edgeId);
      setSelectedEdgeId(edgeId);
      // A direct edge selection on the canvas supersedes any trail focus.
      setFocusedTrailId(null);
      setFocusedStepIndex(null);
      if (src) onEdgeSelect?.(src);
    },
    [edgeById, onEdgeSelect],
  );

  useEffect(() => {
    SUBSYSTEM_CALLBACKS.onSelect = (alias: string) => {
      const comp = components.find((c) => c.alias === alias);
      if (comp) {
        // Clicking the already-selected node unselects it (toggle off).
        // Selection is independent of the file drawer — nodes never open it.
        if (selectedRef.current?.alias === comp.alias) {
          setSelected(null);
          setSelectedEdgeId(null);
          return;
        }
        setSelected(comp);
        setSelectedEdgeId(null);
        setFocusedTrailId(null);
        setFocusedStepIndex(null);
        onSelect?.(alias);
      }
    };
    SUBSYSTEM_CALLBACKS.onEdgeSelect = selectEdge;
    SUBSYSTEM_CALLBACKS.maxNodeWidth = maxNodeWidth;
    SUBSYSTEM_CALLBACKS.onOpenExternal = onOpenExternal;
    return () => {
      SUBSYSTEM_CALLBACKS.onSelect = undefined;
      SUBSYSTEM_CALLBACKS.onEdgeSelect = undefined;
      SUBSYSTEM_CALLBACKS.maxNodeWidth = undefined;
      SUBSYSTEM_CALLBACKS.onOpenExternal = undefined;
    };
  }, [components, onSelect, maxNodeWidth, selectEdge, onOpenExternal]);

  const { nodes, edges: convertedEdges } = built;
  const xyflowNodesBase = nodes as Node[];
  const baseEdges = convertedEdges as Edge[];

  // Resolve an issue's component target to the matching node. `id` is the
  // stable alias; `label` may be an alias, name, or symbol. Non-component
  // targets (module / flow / repo) have no single node → null.
  const issueComponent = useCallback(
    (issue: SubsystemIssue): SubsystemComponent | null => {
      const target = issue.target;
      if (target?.kind !== 'component') return null;
      return (
        components.find(
          (c) =>
            (target.id != null && c.alias === target.id) ||
            c.alias === target.label ||
            c.name === target.label ||
            c.symbol === target.label,
        ) ?? null
      );
    },
    [components],
  );

  // A `module` / `process` issue target names a boundary frame, so focusing
  // the card frames that region on the canvas. Null when the target names no
  // frame (a singleton dropped from the layout, or a region key nothing
  // declares).
  const issueFrameNodeId = useCallback(
    (issue: SubsystemIssue): string | null => {
      const target = issue.target;
      if (target?.kind === 'module') {
        const key = target.id ?? target.label;
        if (!components.some((c) => c.module?.trim() === key)) return null;
        return moduleGroupNodeId(key);
      }
      if (target?.kind === 'process') {
        const key = target.id ?? target.label;
        if (!components.some((c) => c.process === key)) return null;
        return processGroupNodeId(key);
      }
      return null;
    },
    [components],
  );

  // A `step` issue target names ONE step of a trail — the trail id in
  // `id`, the 0-based step position in `stepIndex`. Validated against the loaded
  // trails so a finding left over from an edited flow resolves to null
  // rather than framing whatever now happens to sit at that index.
  const issueStep = useCallback(
    (
      issue: SubsystemIssue,
    ): { trail: SubsystemTrail; stepIndex: number } | null => {
      const target = issue.target;
      if (target?.kind !== 'step') return null;
      if (target.id == null || target.stepIndex == null) return null;
      const trail = trails?.find((t) => t.id === target.id);
      if (!trail?.steps[target.stepIndex]) return null;
      return { trail, stepIndex: target.stepIndex };
    },
    [trails],
  );

  // Per-node diagnostics badge: fold each component-targeted finding into one
  // badge per node — worst severity wins, the chip shows the earliest failing
  // rung, and the count tallies the findings. A finding with no construct rung
  // still badges the node when it carries a dedicated kind icon (e.g. a C4
  // process gap): the chip wears the kind's icon instead of a rung's, so the
  // node says "diagnostics here" for every finding the sidebar lists.
  const issueBadgeByAlias = useMemo(() => {
    const map = new Map<string, SubsystemNodeIssue>();
    if (showIssues !== true || !issues?.length) return map;
    for (const issue of issues) {
      const rung = issueRung(issue.kind);
      if (!rung && !ISSUE_KIND_ICON[issue.kind]) continue;
      const comp = issueComponent(issue);
      if (!comp) continue;
      const prev = map.get(comp.alias);
      map.set(comp.alias, {
        severity:
          prev?.severity === 'error' || issue.severity === 'error'
            ? 'error'
            : 'info',
        rung:
          rung == null
            ? prev?.rung
            : prev?.rung != null &&
                ISSUE_RUNG_ORDER[prev.rung] <= ISSUE_RUNG_ORDER[rung]
              ? prev.rung
              : rung,
        count: (prev?.count ?? 0) + 1,
      });
    }
    // A rung finding wins the chip; only rung-less nodes wear a kind icon —
    // the first kind-iconed finding the sidebar lists for that node.
    for (const [alias, badge] of map) {
      if (badge.rung != null) continue;
      const kinded = issues.find(
        (i) =>
          !issueRung(i.kind) &&
          ISSUE_KIND_ICON[i.kind] &&
          issueComponent(i)?.alias === alias,
      );
      if (kinded) map.set(alias, { ...badge, kind: kinded.kind });
    }
    return map;
  }, [showIssues, issues, issueComponent]);

  // Per-frame diagnostics badge: the same fold, but for findings about a
  // BOUNDARY rather than a construct. Keyed by the region's React Flow node
  // id — a `module` target names a module frame, a `process` target a process
  // frame (dynamic-topology findings, e.g. C4 process verification).
  // Only kinds with a dedicated frame icon qualify (`ISSUE_KIND_ICON`) — a
  // finding with no icon of its own has nothing to badge the frame with, and
  // borrowing its layer's icon would imply the frame is at fault for it.
  const regionIssueByNodeId = useMemo(() => {
    const map = new Map<string, SubsystemRegionIssue>();
    if (showIssues !== true || !issues?.length) return map;
    for (const issue of issues) {
      const target = issue.target;
      if (!target || !ISSUE_KIND_ICON[issue.kind]) continue;
      if (target.kind !== 'module' && target.kind !== 'process') continue;
      const id =
        target.kind === 'module'
          ? moduleGroupNodeId(target.id ?? target.label)
          : processGroupNodeId(target.id ?? target.label);
      const prev = map.get(id);
      map.set(id, {
        severity:
          prev?.severity === 'error' || issue.severity === 'error' ? 'error' : 'info',
        kind:
          prev != null && issueKindOrder(prev.kind) <= issueKindOrder(issue.kind)
            ? prev.kind
            : issue.kind,
        count: (prev?.count ?? 0) + 1,
      });
    }
    return map;
  }, [showIssues, issues]);

  // Per-edge step verification badge: maps edge IDs to step verification status.
  // Keyed by the React Flow edge id (from → mechanism → to). An edge can have
  // multiple steps with issues; we show the worst status.
  const stepIssueBadgeByEdgeId = useMemo(() => {
    type StepIssueKind =
      | 'step_span_unconfirmed'
      | 'step_span_stale'
      | 'step_site_outside_from';
    // Unconfirmed is the hard failure; a miscategorized `calls` edge is the
    // next most actionable (it changes what the edge means); drift is last.
    const rank: Record<StepIssueKind, number> = {
      step_span_unconfirmed: 3,
      step_site_outside_from: 2,
      step_span_stale: 1,
    };
    const map = new Map<string, { kind: StepIssueKind; severity: 'info' | 'error'; count: number }>();
    if (showIssues !== true || !issues?.length || !trails?.length) {
      return map;
    }
    for (const issue of issues) {
      if (
        issue.kind !== 'step_span_unconfirmed' &&
        issue.kind !== 'step_span_stale' &&
        issue.kind !== 'step_site_outside_from'
      ) {
        continue;
      }
      const stepInfo = issueStep(issue);
      if (!stepInfo) continue;
      const step = stepInfo.trail.steps[stepInfo.stepIndex];
      if (!step) continue;
      const edgeId = trailStepGraphEdgeId(step);
      const kind = issue.kind as StepIssueKind;
      const prev = map.get(edgeId);
      const isWorse = !prev || rank[kind] > rank[prev.kind];
      const nextKind = isWorse ? kind : prev!.kind;
      map.set(edgeId, {
        kind: nextKind,
        severity: prev?.severity === 'error' || issue.severity === 'error' ? 'error' : 'info',
        count: (prev?.count ?? 0) + 1,
      });
    }
    return map;
  }, [showIssues, issues, trails, issueStep]);

  // Expanded verification layers in the diagnostics list. When any layer with
  // findings is expanded, the canvas dims everything that layer does not
  // implicate (see `issueFocus`). The list publishes this through
  // `onExpandedCategoriesChange`; empty while every layer is collapsed.
  const [expandedIssueCategories, setExpandedIssueCategories] = useState<
    SubsystemIssueCategory[]
  >([]);
  // Stable setter — the list re-emits on mount and on every toggle, so compare
  // before storing to avoid churn (and to keep the list effect's dep stable).
  const handleExpandedCategoriesChange = useCallback(
    (cats: SubsystemIssueCategory[]) => {
      setExpandedIssueCategories((prev) =>
        prev.length === cats.length && prev.every((c, i) => c === cats[i])
          ? prev
          : cats,
      );
    },
    [],
  );

  // Resolve a component name / symbol / alias reference to a component alias.
  const resolveAlias = useCallback(
    (ref: string): string | null => {
      const clean = ref.replace(/\(\)$/, '').trim();
      const c = components.find(
        (x) =>
          x.alias === clean ||
          x.name === clean ||
          (x.symbol != null && x.symbol.replace(/\(\)$/, '') === clean),
      );
      return c?.alias ?? null;
    },
    [components],
  );

  // Graph elements implicated by the expanded layers' findings — the bright set
  // the canvas keeps while everything else dims. Derived from each finding's
  // target:
  //   component   → that node
  //   module      → every component in that module
  //   process     → every component with that `process` key
  //   trail → the flow's nodes + its step edges
  //   repo        → every component of that repo
  //   graph       → whole-graph finding; implicates nothing specific
  // Returns null when nothing is expanded, no expanded layer has findings, or
  // the findings implicate nothing — so no dimming is applied.
  const issueFocus = useMemo(() => {
    if (showIssues !== true || !issues?.length || expandedIssueCategories.length === 0) return null;
    const active = new Set(expandedIssueCategories);
    const activeIssues = issues.filter((i) => active.has(issueCategory(i)));
    if (activeIssues.length === 0) return null;
    const nodeIds = new Set<string>();
    const edgeIds = new Set<string>();
    for (const issue of activeIssues) {
      const t = issue.target;
      if (!t) continue; // whole-graph finding — no specific element
      if (t.kind === 'component') {
        const a = resolveAlias(t.id ?? t.label);
        if (a) nodeIds.add(a);
      } else if (t.kind === 'module') {
        const key = t.id ?? t.label;
        const prefix = `${key.replace(/\/$/, '')}/`;
        for (const c of components) {
          if (
            c.module === key ||
            c.file === key ||
            (c.file !== '' && c.file.endsWith(key)) ||
            c.file.startsWith(prefix)
          ) {
            nodeIds.add(c.alias);
          }
        }
      } else if (t.kind === 'process') {
        const key = t.id ?? t.label;
        for (const c of components) {
          if (c.process === key) nodeIds.add(c.alias);
        }
      } else if (t.kind === 'trail') {
        const wt = (trails ?? []).find(
          (w) => w.id === t.id || w.title === t.label,
        );
        if (wt) {
          for (const s of wt.steps) {
            nodeIds.add(s.from);
            nodeIds.add(s.to);
            edgeIds.add(trailStepGraphEdgeId(s));
          }
        }
      } else if (t.kind === 'repo') {
        const key = t.id ?? t.label;
        for (const c of components) {
          if (c.purl === key) nodeIds.add(c.alias);
        }
      }
    }
    if (nodeIds.size === 0 && edgeIds.size === 0) return null;
    // An edge whose endpoints both sit in the bright set stays lit too, so a
    // focused cluster doesn't read as isolated nodes.
    for (const e of baseEdges) {
      if (nodeIds.has(e.source) && nodeIds.has(e.target)) edgeIds.add(e.id);
    }
    return { nodeIds, edgeIds };
  }, [showIssues, issues, expandedIssueCategories, components, trails, resolveAlias]);
  const issueFocusNodeIds = issueFocus?.nodeIds ?? null;
  const issueFocusEdgeIds = issueFocus?.edgeIds ?? null;

  // When an edge is selected, dim every other edge + its label to focus it.
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  // Ref mirror so `selectEdge` (a useCallback over early deps) can toggle
  // without a stale closure value.
  const selectedEdgeIdRef = useRef<string | null>(null);
  selectedEdgeIdRef.current = selectedEdgeId;
  // Ref mirrors of the focused step, so `unfocusIssueTarget` (a useCallback
  // over early deps) can tell a step focus it still owns from one the user has
  // since moved elsewhere in the trail panel.
  const focusedStepRef = useRef<{ trailId: string; stepIndex: number } | null>(
    null,
  );
  focusedStepRef.current =
    focusedTrailId != null && focusedStepIndex != null
      ? { trailId: focusedTrailId, stepIndex: focusedStepIndex }
      : null;

  // Edge ids in trail focus (an active flow's edge set, or a single
  // step's edge). Used to frame the camera. `null` = no trail focus.
  const focusEdgeIds = useMemo(() => {
    const withLinked = (trailId: string, ids: Set<string>) => {
      for (const id of linkedEdgeIdsByTrail.get(trailId) ?? []) ids.add(id);
      // All variations of the focused step are one focus group: the camera and
      // dimming must treat them as a single set, not just the active step.
      for (const id of variationEdgeIdsByTrail.get(trailId) ?? []) ids.add(id);
      return ids;
    };
    if (autoPlayFocus) {
      const tl = trails?.find((t) => t.id === autoPlayFocus.trailId);
      const step = tl?.steps[autoPlayFocus.stepIndex];
      return step
        ? withLinked(autoPlayFocus.trailId, new Set([trailStepGraphEdgeId(step)]))
        : null;
    }
    if (focusedTrailId == null) return null;
    // Host focus indexes can point at a staged step that exists only in the
    // layout trails, so resolve them there rather than in the live `trails`.
    const tl = layoutTrails.find((t) => t.id === focusedTrailId);
    if (!tl) return null;
    if (focusedStepIndex != null) {
      const step = tl.steps[focusedStepIndex];
      return step
        ? withLinked(focusedTrailId, new Set([trailStepGraphEdgeId(step)]))
        : null;
    }
    return withLinked(
      focusedTrailId,
      new Set(tl.steps.map((s) => trailStepGraphEdgeId(s))),
    );
  }, [trails, layoutTrails, focusedTrailId, focusedStepIndex, autoPlayFocus, linkedEdgeIdsByTrail, variationEdgeIdsByTrail]);

  // Keep these refs current during render, not in a later effect: the
  // post-layout refit effect is declared above and must see the focus that
  // triggered this layout swap, or it falls back to a whole-graph fit.
  stepFocusActiveRef.current =
    autoPlayFocus == null &&
    focusedTrailId != null &&
    focusedStepIndex != null;
  focusEdgeIdsRef.current = focusEdgeIds;

  // 1-based step numbers per edge of the active flow (focused or
  // hover/autoplay-highlighted). An edge can appear in more than one step.
  const selectedFlowStepNos = useMemo(() => {
    const activeId = focusedTrailId ?? hoveredTrailStep?.trailId;
    if (activeId == null || !trails) return null;
    const tl = trails.find((t) => t.id === activeId);
    if (!tl) return null;
    const map = new Map<string, number[]>();
    tl.steps.forEach((s, i) => {
      const list = map.get(trailStepGraphEdgeId(s)) ?? [];
      list.push(i + 1);
      map.set(trailStepGraphEdgeId(s), list);
    });
    return map;
  }, [trails, focusedTrailId, hoveredTrailStep]);

  // Union of every expanded (opened) trail's edges — the visible set.
  const openedEdgeIds = useMemo(() => {
    if (!trails || expandedTrails.size === 0) return null;
    const ids = new Set<string>();
    for (const tl of trails) {
      if (!expandedTrails.has(tl.id)) continue;
      for (const s of tl.steps) ids.add(trailStepGraphEdgeId(s));
      for (const id of linkedEdgeIdsByTrail.get(tl.id) ?? []) ids.add(id);
    }
    return ids.size > 0 ? ids : null;
  }, [trails, expandedTrails, linkedEdgeIdsByTrail]);

  const endpointsOf = (edgeIds: ReadonlySet<string> | null): Set<string> | null => {
    if (!edgeIds) return null;
    const ids = new Set<string>();
    for (const e of baseEdges) {
      if (!edgeMatches(edgeIds, e)) continue;
      ids.add(e.source);
      ids.add(e.target);
    }
    return ids.size > 0 ? ids : null;
  };
  // Edge/nodes involved in the hovered step or whole flow.
  const hoverEdgeIds = useMemo(() => {
    if (!hoveredTrailStep || !trails) return null;
    const tl = trails.find((t) => t.id === hoveredTrailStep.trailId);
    if (!tl) return null;
    const ghosts = linkedEdgeIdsByTrail.get(hoveredTrailStep.trailId) ?? [];
    if (hoveredTrailStep.stepIndex == null) {
      return new Set([
        ...tl.steps.map((s) => trailStepGraphEdgeId(s)),
        ...ghosts,
      ]);
    }
    const step = tl.steps[hoveredTrailStep.stepIndex];
    return step
      ? new Set([trailStepGraphEdgeId(step), ...ghosts])
      : null;
  }, [trails, hoveredTrailStep, linkedEdgeIdsByTrail]);
  // While hovering with a *step* already selected, brighten the union of
  // selected + hovered participants. Whole-flow focus (or no focus) keeps
  // the old hover-replace preview so a step hover still dims the rest.
  const previewEdgeIds = useMemo(() => {
    // Autoplay drives focus without a hover, so its step is the preview set.
    if (autoPlayFocus) return focusEdgeIds;
    if (!hoverEdgeIds) return null;
    // While hovering with a *step* already selected, brighten the union of
    // selected + hovered participants; whole-flow focus keeps the old
    // hover-replace preview so a step hover still dims the rest.
    if (focusedStepIndex == null || !focusEdgeIds) return hoverEdgeIds;
    const ids = new Set(hoverEdgeIds);
    for (const id of focusEdgeIds) ids.add(id);
    return ids;
  }, [hoverEdgeIds, focusEdgeIds, focusedStepIndex, autoPlayFocus]);
  const previewNodeIds = useMemo(
    () => endpointsOf(previewEdgeIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseEdges, previewEdgeIds],
  );
  const openedNodeIds = useMemo(
    () => endpointsOf(openedEdgeIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseEdges, openedEdgeIds],
  );
  // Component aliases touched by the hovered trail — the whole flow when a
  // collapsed row is hovered, one step's endpoints otherwise. Drives container
  // dimming directly (rather than via rolled-up edge endpoints) so a parent
  // frame lights when any transitive member is in the trail, and a trail
  // folded entirely inside one collapsed card still dims the other cards.
  const hoverTrailAliases = useMemo(() => {
    if (!hoveredTrailStep || !trails) return null;
    const tl = trails.find((t) => t.id === hoveredTrailStep.trailId);
    if (!tl) return null;
    const ids = new Set<string>();
    if (hoveredTrailStep.stepIndex == null) {
      for (const s of tl.steps) {
        ids.add(s.from);
        ids.add(s.to);
      }
    } else {
      const step = tl.steps[hoveredTrailStep.stepIndex];
      if (!step) return null;
      ids.add(step.from);
      ids.add(step.to);
    }
    return ids.size > 0 ? ids : null;
  }, [trails, hoveredTrailStep]);
  // Host-driven emphasis (`highlightedTrailIds`): the same bright set a trail hover
  // builds, but for several trails and without the camera following it.
  const externalHighlightEdgeIds = useMemo(() => {
    if (!highlightedTrailIds || highlightedTrailIds.size === 0 || !trails) return null;
    const ids = new Set<string>();
    for (const tl of trails) {
      if (!highlightedTrailIds.has(tl.id)) continue;
      for (const s of tl.steps) ids.add(trailStepGraphEdgeId(s));
      for (const g of linkedEdgeIdsByTrail.get(tl.id) ?? []) ids.add(g);
    }
    return ids.size > 0 ? ids : null;
  }, [trails, highlightedTrailIds, linkedEdgeIdsByTrail]);
  const externalHighlightNodeIds = useMemo(
    () => endpointsOf(externalHighlightEdgeIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseEdges, externalHighlightEdgeIds],
  );
  const externalHighlightAliases = useMemo(() => {
    if (!highlightedTrailIds || highlightedTrailIds.size === 0 || !trails) return null;
    const ids = new Set<string>();
    for (const tl of trails) {
      if (!highlightedTrailIds.has(tl.id)) continue;
      for (const s of tl.steps) {
        ids.add(s.from);
        ids.add(s.to);
      }
    }
    return ids.size > 0 ? ids : null;
  }, [trails, highlightedTrailIds]);
  /** A real trail hover wins over the host's emphasis while it lasts. */
  const spotlightAliases = hoverTrailAliases ?? externalHighlightAliases;
  const aliasToComponent = useMemo(
    () => new Map(components.map((c) => [c.alias, c])),
    [components],
  );
  // Endpoints of the bright set: the selected step's edge, or the whole flow
  // when no step is focused.
  const brightNodeIds = useMemo(
    () => endpointsOf(focusEdgeIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseEdges, focusEdgeIds],
  );

  // Source + target of the focused step/flow (or a canvas-selected edge). If a
  // file is open, those endpoints stay undimmed even when they don't live in
  // that file.
  const focusNodeIds = useMemo(() => {
    if (brightNodeIds) return brightNodeIds;
    if (selectedEdgeId) {
      const e = baseEdges.find((x) => x.id === selectedEdgeId);
      if (e) return new Set([e.source, e.target]);
    }
    return null;
  }, [baseEdges, brightNodeIds, selectedEdgeId]);

  // While a file is open in the drawer, tag each node with whether its
  // component lives in that file — the node renderer spotlights matches and
  // dims non-matches (mirrors the edge-dimming behavior on selection).
  // Opened-but-unselected members are dimmed; a selected step further dims
  // the rest of its own flow. Nodes not on any opened flow are hidden.
  // `isSelected` rides in data because the node's stopPropagation() keeps
  // React Flow's own selection state from updating.
  const dispNodes = useMemo(() => {
    // While a step/flow is hovered, hovered participants stay bright; every
    // other node is dimmed (and, when a flow is expanded, hidden). Exception:
    // with no expanded flow at all (a sidebar-less embed) there is nothing to
    // hide toward — everything shows, and focus/hover only dims.
    return xyflowNodesBase.map((n) => {
      // Boundary frames follow their members: hidden when no member is
      // visible, dimmed when members are dimmed. Never selectable.
      if (n.type === 'subsystem-group') {
        const region = (n.data as { region?: SubsystemProcessRegion } | undefined)?.region;
        // A collapsed card is an edge endpoint in its own right, so its own id
        // joins its members' when deciding whether the frame is on an open flow.
        const memberAliases = [n.id, ...(region?.memberAliases ?? [])];
        // `brightNodeIds` is the focused step's endpoints. It has to be a
        // spotlight member as well as a bright set: without an expanded flow
        // there is no opened set, so dimming has to be driven from the
        // participants or nothing outside the focused step would dim.
        const dimSource = previewNodeIds ?? externalHighlightNodeIds ?? brightNodeIds ?? issueFocusNodeIds;
        // Hover keeps a container bright when any of its contents is in the
        // hovered trail — read off component membership so nesting is
        // transitive and internally-folded trails still count.
        const touchesHover = regionTouchesTrailAliases(region, spotlightAliases, aliasToComponent);
        const inSpotlight =
          memberAliases.some((alias) => dimSource?.has(alias) === true) || touchesHover;
        const anySpotlight = dimSource != null || spotlightAliases != null;
        const { hidden, dimmed } = flowNodeVisibility({
          inOpened: memberAliases.some((alias) => openedNodeIds?.has(alias) === true),
          inSelected: memberAliases.some((alias) => brightNodeIds?.has(alias) === true),
          inSpotlight,
          anyOpened: openedNodeIds != null,
          anySelected: brightNodeIds != null,
          anySpotlight,
        });
        // Host override wins over the library's derived frame color.
        const color = region?.key != null ? boundaryColors?.[region.key] : undefined;
        // Boundary findings badge the FRAME, not a member — a region's shape is
        // the fault, so no leaf construct carries it. Process verification
        // findings ride the same path: their target kind is `process`.
        const regionIssue = regionIssueByNodeId.get(n.id);
        return {
          ...n,
          hidden,
          selectable: false,
          data: {
            ...(n.data as object),
            ...(color != null && { color }),
            ...(dimmed && { dimmed: true }),
            ...(regionIssue && { issue: regionIssue }),
            ...(region && isCardFrame(region) && { onToggleCollapse: () => toggleCollapsed(n.id) }),
          },
        };
      }
      const comp = (n.data as { component?: SubsystemComponent } | undefined)?.component;
      // Proposed in the model itself (a `proposed-*` status), or staged by the host.
      const proposed =
        proposalAction(comp) != null ||
        (comp?.alias != null &&
          proposedComponentAliases?.has(comp.alias) === true);
      const working =
        comp?.alias != null &&
        workingComponentAliases?.has(comp.alias) === true;
      const removed =
        comp?.alias != null &&
        removedComponentAliases?.has(comp.alias) === true;
      const fileMatch = fileMatchForNode(comp?.file, openFile, focusNodeIds?.has(n.id) === true);
      // Bases selection on the focused step, not the hover preview, so
      // hovering doesn't strip the frame's `isSelected`.
      const isSelected = selected?.alias !== undefined && comp?.alias === selected.alias;
      // `brightNodeIds` (the focused step's endpoints) is a spotlight member as
      // well as a bright set — see the group branch above.
      const dimSource = previewNodeIds ?? externalHighlightNodeIds ?? brightNodeIds ?? issueFocusNodeIds;
      const flowVisibility = flowNodeVisibility({
        inOpened: openedNodeIds?.has(n.id) === true,
        inSelected: brightNodeIds?.has(n.id) === true,
        inSpotlight: dimSource?.has(n.id) === true || (spotlightAliases?.has(n.id) === true),
        anyOpened: openedNodeIds != null,
        anySelected: brightNodeIds != null,
        anySpotlight: dimSource != null || spotlightAliases != null,
      });
      // A removed ghost is never hidden by flow focus — the whole point is to
      // keep it visible as a dim record of what the agent took out.
      const hidden = removed ? false : flowVisibility.hidden;
      const dimmed = removed ? true : flowVisibility.dimmed;
      // Component findings key by alias, boundary findings by region node id.
      // The two id spaces are disjoint (`module:` / `process:` are prefixed), so
      // one lookup covers both node kinds.
      const issueBadge =
        issueBadgeByAlias.get(n.id) ?? regionIssueByNodeId.get(n.id);
      const change = componentChanges?.get(n.id) ?? (removed ? 'removed' : undefined);
      if (
        fileMatch === undefined &&
        !isSelected &&
        !dimmed &&
        !issueBadge &&
        !proposed &&
        !working &&
        !removed &&
        !change
      ) {
        const { fileMatch: _f, isSelected: _s, dimmed: _d, proposed: _p, working: _w, removed: _r, change: _c, ...rest } = n.data as Record<string, unknown>;
        return { ...n, hidden, data: rest };
      }
      return {
        ...n,
        hidden,
        data: {
          ...(n.data as object),
          ...(fileMatch !== undefined && { fileMatch }),
          ...(isSelected && { isSelected }),
          ...(dimmed && { dimmed: true }),
          ...(proposed && { proposed: true }),
          ...(working && { working: true }),
          ...(removed && { removed: true }),
          ...(change && { change }),
          ...(issueBadge && { issue: issueBadge }),
        },
      };
    });
  }, [xyflowNodesBase, openFile, selected, focusNodeIds, openedNodeIds, brightNodeIds, previewNodeIds, externalHighlightNodeIds, spotlightAliases, aliasToComponent, issueFocusNodeIds, issueBadgeByAlias, regionIssueByNodeId, boundaryColors, proposedComponentAliases, workingComponentAliases, removedComponentAliases, componentChanges, toggleCollapsed]);

  const baseNodesKey = useMemo(() => nodes.map((n) => n.id).sort().join(','), [nodes]);
  const baseEdgesKey = useMemo(
    () => convertedEdges.map((e) => e.id).sort().join(','),
    [convertedEdges],
  );

  const dispEdges = useMemo(() => {
    const paint = (e: Edge, dimmed: boolean, proposed: boolean): Edge => {
      const markerEnd = e.markerEnd;
      const nextMarker =
        markerEnd && typeof markerEnd === 'object' && typeof markerEnd.color === 'string'
          ? {
              ...markerEnd,
              color: proposed
                ? (proposalColorByEdgeId.get(e.id) ?? HOST_PROPOSAL_COLOR)
                : dimmed
                  ? hexWithAlpha(markerEnd.color, EDGE_DIM_ALPHA)
                  : markerEnd.color,
            }
          : markerEnd;
      return {
        ...e,
        data: { ...(e.data as object), dimmed, proposed, proposalColor: proposalColorByEdgeId.get(e.id) },
        markerEnd: nextMarker,
      };
    };
    // Edges outside the selected view are hidden entirely (labels included).
    // graphify-native edges belong to the graphify view (they are static
    // topology, not runtime steps) regardless of their verb.
    const edgeInView = (e: Edge): boolean => {
      const d = e.data as
        | { mechanism?: string; provenance?: SubsystemEdgeProvenance }
        | undefined;
      const mechanism = d?.mechanism ?? 'uses';
      if (resolvedEdgeView === 'graphify') {
        return d?.provenance === 'graphify';
      }
      return isTrailMechanism(mechanism);
    };
    const inSet = (set: ReadonlySet<string> | null | undefined, e: Edge): boolean =>
      set != null && edgeMatches(set, e);
    if (openedEdgeIds || focusEdgeIds || previewEdgeIds || externalHighlightEdgeIds || issueFocusEdgeIds) {
      return baseEdges.map((e) => {
        const ghost = ghostEdgeIds.has(e.id);
        const proposed = !ghost && proposedEdgeIds.has(e.id);
        const vis = flowElementVisibility({
          inOpened: inSet(openedEdgeIds, e),
          inSelected: inSet(focusEdgeIds, e),
          anyOpened: openedEdgeIds != null,
          anySelected: focusEdgeIds != null,
        });
        const dimSource = previewEdgeIds ?? externalHighlightEdgeIds ?? issueFocusEdgeIds;
        const dimmed = dimSource
          ? vis.hidden || !inSet(dimSource, e)
          : vis.dimmed || ghost;
        const hidden = vis.hidden || !edgeInView(e);
        return {
          ...paint(e, dimmed, proposed),
          data: { ...(e.data as object), dimmed, ghost, proposed, proposalColor: proposalColorByEdgeId.get(e.id) },
          hidden,
        };
      });
    }
    if (selectedEdgeId) {
      return baseEdges.map((e) => {
        const ghost = ghostEdgeIds.has(e.id);
        const proposed = !ghost && proposedEdgeIds.has(e.id);
        const dimmed = e.id !== selectedEdgeId || ghost;
        return {
          ...paint(e, dimmed, proposed),
          data: { ...(e.data as object), dimmed, ghost, proposed, proposalColor: proposalColorByEdgeId.get(e.id) },
          hidden: !edgeInView(e),
        };
      });
    }
    return baseEdges.map((e) => {
      const ghost = ghostEdgeIds.has(e.id);
      const proposed = !ghost && proposedEdgeIds.has(e.id);
      return {
        ...paint(e, ghost, proposed),
        data: { ...(e.data as object), dimmed: ghost, ghost, proposed, proposalColor: proposalColorByEdgeId.get(e.id) },
        hidden: !edgeInView(e),
      };
    });
  }, [baseEdges, selectedEdgeId, openedEdgeIds, focusEdgeIds, previewEdgeIds, externalHighlightEdgeIds, issueFocusEdgeIds, resolvedEdgeView, ghostEdgeIds, proposedEdgeIds, proposalColorByEdgeId]);

  // Gated on layoutReady so the pre-reveal Pass 1 swap never flashes a count.
  const unroutedIds = useMemo(
    () => (layoutReady ? unroutedEdgeIds(dispEdges) : []),
    [dispEdges, layoutReady],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      // Capture dimension changes (React Flow's measurement callback).
      // Group parents are ELK-sized — ignore their measurements.
      const groupIds = new Set(
        dispNodes.filter((n) => n.type === 'subsystem-group').map((n) => n.id),
      );
      for (const ch of changes) {
        if (ch.type === 'dimensions' && ch.dimensions && !groupIds.has(ch.id)) {
          measuredDimsRef.current.set(ch.id, ch.dimensions);
          pendingMeasuredRef.current = true;
        }
      }
      const result = applyNodeChanges(changes, dispNodes);
      // After applying changes, check if we should trigger pass 2.
      if (pendingMeasuredRef.current) {
        // Use microtask so the state update from applyNodeChanges commits first.
        queueMicrotask(() => triggerPass2());
      }
      return result;
    },
    [dispNodes, triggerPass2],
  );
  const onEdgesChange = useCallback(
    (_changes: EdgeChange[]) => dispEdges,
    [dispEdges],
  );

  useEffect(() => {
    // A layout flip runs its own camera refit when the new layout lands. This
    // mount/edit fit would otherwise fire mid-flip and fight it. A focused
    // step also owns the camera — a frame flip must not restore whole-graph fit.
    if (layoutFlipping || stepFocusActiveRef.current) return;
    const t = setTimeout(() => {
      fitGraphContents(200);
    }, 200);
    return () => clearTimeout(t);
  }, [baseNodesKey, baseEdgesKey, fitGraphContents, layoutFlipping]);

  // When the file drawer opens or closes the canvas is resized but the
  // camera stays put — no refit/zoom. Spotlight + dimming already convey
  // which nodes belong to the open file.
  const onNodeClick: NodeMouseHandler = useCallback(
    (_e, node: Node) => {
      const comp = (node.data as { component?: SubsystemComponent } | undefined)?.component;
      setSelectedEdgeId(null);
      setFocusedTrailId(null);
      setFocusedStepIndex(null);
      if (node.type === 'subsystem-component' && comp) {
        // Clicking the already-selected node unselects it (toggle off).
        // Selection is independent of the file drawer — nodes never open it.
        if (selected?.alias === comp.alias) {
          setSelected(null);
          return;
        }
        setSelected(comp);
        issueModuleFocusRef.current = null;
        if (comp.alias) onSelect?.(comp.alias);
      }
    },
    [onSelect, selected],
  );

  // React Flow's edge click → the same shared selection logic as the label.
  const onEdgeClick = useCallback(
    (_e: ReactMouseEvent, edge: Edge) => {
      selectEdge(edge.id);
    },
    [selectEdge],
  );

  const onPaneClick = useCallback(() => {
    setSelected(null);
    setSelectedEdgeId(null);
    setFocusedTrailId(null);
    setFocusedStepIndex(null);
    issueModuleFocusRef.current = null;
  }, []);

  const hasTrails = useMemo(() => (trails?.length ?? 0) > 0, [trails]);
  const { treePaths, trail: sidebarTrail } = sidebarScope;
  const treeFilePaths = useMemo(() => treePaths.entries.map((entry) => entry.displayPath), [treePaths]);
  useEffect(() => {
    if (persistKey) writeViewState(persistKey, { sidebarTrailId: sidebarTrail?.id ?? null });
  }, [persistKey, sidebarTrail?.id]);
  // Alias → component, so the Trails panel can show human hop names instead
  // of model-local aliases (and the site/`via` distinction can read).
  const componentByAlias = useMemo(
    () => new Map(components.map((c) => [c.alias, c])),
    [components],
  );
  // The outer header owns the diagnostics toggle and passes its resolved state.
  const issuesActive = showIssues === true;
  // Layer focus only applies while the diagnostics list is on screen — closing
  // it clears any dimming the expanded layers were driving.
  useEffect(() => {
    if (!issuesActive) {
      setExpandedIssueCategories([]);
    }
  }, [issuesActive]);

  const onOpenDeclarationFile = useCallback(
    (file: string, opts?: SubsystemOpenFileOptions) => {
      setFileOverlay(null);
      const startLine = opts?.startLine;
      const endLine = opts?.endLine;
      if (
        openFileRef.current?.file === file &&
        openFileRef.current.startLine === startLine
      ) {
        setDrawerTarget(null);
        return;
      }
      setDrawerTarget({ kind: 'file', file, startLine, endLine });
      onFileSelect?.(file);
    },
    [onFileSelect],
  );

  // Double-click a component opens its declaration in the file drawer — the
  // `file` + anchored `declarationSpan` range when verify resolved one, else
  // the file top. Uses the same open path as the declaration panel's file
  // link, so the drawer and file tree stay in sync.
  // Boundary region currently framed by a double-click, so a second
  // double-click on the same boundary zooms back out to the whole graph.
  const [focusedBoundaryKey, setFocusedBoundaryKey] = useState<string | null>(null);
  const onNodeDoubleClick: NodeMouseHandler = useCallback(
    (_e, node: Node) => {
      // Boundary frame → frame its members on the canvas; double-click again to
      // zoom back out. User-initiated, so it ignores the trail zoom gate.
      if (node.type === 'subsystem-group') {
        const region = (node.data as { region?: SubsystemProcessRegion } | undefined)?.region;
        // Card frames (process / package) grow and shrink on double-click, the
        // way a C4 container does; module frames keep the zoom-to-frame.
        if (region && isCardFrame(region)) {
          toggleCollapsed(node.id);
          return;
        }
        const key = region?.key;
        if (!key) return;
        if (focusedBoundaryKey === key) {
          setFocusedBoundaryKey(null);
          fitView({
            padding: 0.1,
            includeHiddenNodes: false,
            minZoom: 0.05,
            maxZoom: 2,
            duration: 300,
          });
          return;
        }
        setFocusedBoundaryKey(key);
        // Frame the boundary node itself (not its members): the frame extends
        // above its topmost member for the label, and fitting members alone
        // clipped that top. The group node carries the full laid-out bounds.
        fitView({
          nodes: [{ id: node.id }],
          padding: 0.25,
          duration: 300,
        });
        return;
      }
      if (node.type !== 'subsystem-component') return;
      const comp = (node.data as { component?: SubsystemComponent } | undefined)?.component;
      if (!comp?.file) return;
      const startLine = comp.declarationSpan?.startLine;
      const endLine = comp.declarationSpan?.endLine;
      onOpenDeclarationFile(
        comp.file,
        startLine != null
          ? { startLine, ...(endLine != null ? { endLine } : {}) }
          : undefined,
      );
    },
    [onOpenDeclarationFile, fitView, focusedBoundaryKey],
  );

  const onOpenFileFromTrail = useCallback(
    (file: string, opts?: SubsystemOpenFileOptions) => {
      setFileOverlay({ file, startLine: opts?.startLine, endLine: opts?.endLine });
      onFileSelect?.(file);
    },
    [onFileSelect],
  );

  const closeFileOverlay = useCallback(() => {
    setFileOverlay(null);
  }, []);

  const closeDrawer = useCallback(() => {
    setFileOverlay(null);
    setDrawerTarget(null);
  }, []);

  const stacked = stackedProp && !hideSidebar;
  const drawerSide: 'left' | 'bottom' =
    stacked
      ? 'bottom'
      : drawerPlacement === 'auto'
      ? committedDirection === 'vertical'
        ? 'left'
        : 'bottom'
      : drawerPlacement;
  const drawerFillHeight =
    drawerTarget?.kind === 'file' && drawerTarget.startLine == null;
  const fileOverlayOpen = fileOverlay != null;
  const collapseCanvas =
    drawerFillHeight || (fileOverlayOpen && drawerSide !== 'left');

  // Drop the full-file overlay when the underlying trail drawer changes
  // or closes — open-file keeps the same drawerTarget so the snippets stay mounted.
  const trailDrawerKey =
    drawerTarget?.kind === 'trail'
      ? `${drawerTarget.trailId}:${drawerTarget.stepIndex}`
      : null;
  useEffect(() => {
    setFileOverlay(null);
  }, [trailDrawerKey]);

  useEffect(() => {
    if (!fileOverlayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeFileOverlay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fileOverlayOpen, closeFileOverlay]);

  // Camera helper shared by the trail interactions. Fits the union of
  // the focused edges' endpoint rects AND their routed waypoints — the edge
  // carries its full polyline (`elkPathPoints`, absolute flow coords), so the
  // frame is the line the step actually traces. That keeps a step whose route
  // bulges out around intervening nodes from being clipped at the viewport
  // edge, and it is the edge's own geometry doing the guiding, not fudge
  // padding.
  const fitFocusBounds = useCallback(
    (ids: ReadonlySet<string>) => {
      if (!zoomOnTrailFocus) return;
      const nodeIds = new Set<string>();
      const points: { x: number; y: number }[] = [];
      for (const e of baseEdges) {
        if (!edgeMatches(ids, e)) continue;
        nodeIds.add(e.source);
        nodeIds.add(e.target);
        const pts = (e.data as { elkPathPoints?: { x: number; y: number }[] } | undefined)
          ?.elkPathPoints;
        if (pts?.length) points.push(...pts);
      }
      if (nodeIds.size === 0) return;

      // Box the focused edge(s): endpoint node rects UNION the routed line's
      // waypoints. Both come from the layout in absolute flow coords, so no
      // coordinate-space mixing (React Flow's grouped child `position`s are
      // parent-relative and would skew the box).
      const rects = built.absoluteRects;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const id of nodeIds) {
        const r = rects.get(id);
        if (!r) continue;
        minX = Math.min(minX, r.x);
        minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.width);
        maxY = Math.max(maxY, r.y + r.height);
      }
      for (const p of points) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      if (!Number.isFinite(minX) || !Number.isFinite(minY)) return;
      const bounds = {
        x: minX,
        y: minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
      };
      fitBoundsWithBias(bounds, {
        padding: 0.15,
        duration: trailFocusDurationMs,
      });
    },
    [
      baseEdges,
      built.absoluteRects,
      fitBoundsWithBias,
      zoomOnTrailFocus,
      trailFocusDurationMs,
    ],
  );

  useEffect(() => {
    fitFocusBoundsRef.current = fitFocusBounds;
  }, [fitFocusBounds]);

  // A node's laid-out rect in absolute flow coords. `absoluteRects` is the
  // authority; the fallback covers an unparented group node, whose `position` is
  // already absolute. Nested groups are parent-relative, so they are skipped
  // rather than mis-boxed.
  const rectForNode = useCallback(
    (id: string): { x: number; y: number; width: number; height: number } | undefined => {
      const r = built.absoluteRects.get(id);
      if (r) return r;
      const n = built.nodes.find((x) => x.id === id) as
        | {
            position?: { x: number; y: number };
            width?: number;
            height?: number;
            parentId?: string;
          }
        | undefined;
      if (!n?.position || n.parentId) return undefined;
      return {
        x: n.position.x,
        y: n.position.y,
        width: n.width ?? 0,
        height: n.height ?? 0,
      };
    },
    [built.absoluteRects, built.nodes],
  );

  // Frame a set of nodes by their laid-out rects. Unlike `fitFocusBounds` this
  // takes node ids, so it works for boundary frames too — React Flow's own
  // `fitView({ nodes })` can't be relied on for group nodes here, and the rects
  // are already in absolute flow coords (grouped child `position`s are
  // parent-relative and would skew the box).
  const fitNodeRects = useCallback(
    (ids: ReadonlySet<string>, padding: number) => {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const id of ids) {
        const r = rectForNode(id);
        if (!r) continue;
        minX = Math.min(minX, r.x);
        minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.width);
        maxY = Math.max(maxY, r.y + r.height);
      }
      if (!Number.isFinite(minX) || !Number.isFinite(minY)) return;
      fitBoundsWithBias(
        {
          x: minX,
          y: minY,
          width: Math.max(1, maxX - minX),
          height: Math.max(1, maxY - minY),
        },
        { padding, duration: trailFocusDurationMs },
      );
    },
    [rectForNode, fitBoundsWithBias, trailFocusDurationMs],
  );

  // The Containers list: every card frame in the laid-out graph, parents before
  // their children, with the colour the canvas draws it in. Rows keep the
  // grouping's declaration order — the layout moves closed cards after open
  // frames, and a row must not jump when its frame is toggled.
  const containerOrder = useMemo(() => {
    const ids = buildBoundaryLayoutGroups(
      { components },
      { showSingletonFrames, moduleNesting, codeProcessKeys },
    ).map((g) => g.id);
    return new Map(ids.map((id, i) => [id, i]));
  }, [components, showSingletonFrames, moduleNesting, codeProcessKeys]);
  const containerItems = useMemo((): ContainerListItem[] => {
    const frames = built.nodes
      .filter(
        (n): n is typeof n & { data: SubsystemGroupNodeData } =>
          n.type === 'subsystem-group' &&
          isCardFrame((n.data as SubsystemGroupNodeData).region),
      )
      .sort(
        (a, b) =>
          (containerOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (containerOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER),
      );
    const byId = new Map(frames.map((n) => [n.id, n]));
    const children = new Map<string | undefined, typeof frames>();
    for (const n of frames) {
      const parent = n.parentId && byId.has(n.parentId) ? n.parentId : undefined;
      const list = children.get(parent) ?? [];
      list.push(n);
      children.set(parent, list);
    }
    const out: ContainerListItem[] = [];
    const walk = (parent: string | undefined, depth: number) => {
      for (const n of children.get(parent) ?? []) {
        const region = n.data.region;
        out.push({
          id: n.id,
          region,
          collapsed: n.data.collapsed === true,
          depth,
          color:
            boundaryColors?.[region.key] ??
            technologyBrand(region.technology)?.color ??
            packageColor(region.key),
        });
        walk(n.id, depth + 1);
      }
    };
    walk(undefined, 0);
    return out;
  }, [built.nodes, boundaryColors, containerOrder]);
  const focusContainer = useCallback(
    (id: string) => {
      const item = containerItems.find((c) => c.id === id);
      if (!item) return;
      setFocusedBoundaryKey(item.region.key);
      requestAnimationFrame(() => fitNodeRects(new Set([id]), 0.25));
    },
    [containerItems, fitNodeRects],
  );

  // Zoom back out to the full diagram after the last expanded trail
  // closes (visibility restores non-flow nodes that were hidden). `fitView`
  // only considers node rectangles, but routed edges and their label chips can
  // extend beyond those rectangles; include their ELK geometry in the frame.
  const fitOverview = useCallback(() => {
    if (!zoomOnTrailFocus) return;
    fitGraphContents(300);
  }, [fitGraphContents, zoomOnTrailFocus]);

  // Focus an entire flow: hide everything but the flow's nodes and edges, and
  // frame the flow on the canvas. Selection state is cleared — the graph now
  // reads as the narrative. No drawer: the code view only opens on a step
  // click. A stale trail drawer (from a previously focused flow's step)
  // closes; an explicitly opened file drawer stays unless a host asks for
  // file-free focus (e.g. a walkthrough step that only selects the trail).
  // In `dim` mode: clear step highlight and leave the full graph visible
  // (no zoom / hide) — matching "step away from a hovered step".
  const focusTrailEdges = useCallback(
    (tl: SubsystemTrail, closeFile = false) => {
      setSelected(null);
      setSelectedEdgeId(null);
      setHoveredTrailStep(null);
      if (trailStepMode === 'dim') {
        setFocusedStepIndex(null);
        setFocusedTrailId(null);
        setDrawerTarget((prev) => (prev?.kind === 'trail' ? null : prev));
        onTrailSelect?.(null);
        return;
      }
      setExpandedTrails(new Set([tl.id]));
      setLayoutTrailId(tl.id);
      onSidebarTrailChange(tl.id);
      setFocusedStepIndex(null);
      setFocusedTrailId(tl.id);
      onTrailSelect?.({ trailId: tl.id });
      const edgeIds = new Set([
        ...tl.steps.map((s) => trailStepGraphEdgeId(s)),
        ...(linkedEdgeIdsByTrail.get(tl.id) ?? []),
      ]);
      const drawerWillClose =
        drawerOpenRef.current && (closeFile || drawerTarget?.kind === 'trail');
      setDrawerTarget((prev) =>
        closeFile || prev?.kind === 'trail' ? null : prev,
      );
      if (pendingFocusFitRef.current != null) {
        window.clearTimeout(pendingFocusFitRef.current);
        pendingFocusFitRef.current = null;
      }
      if (drawerWillClose) {
        // Wait for the canvas to reclaim the drawer's height, or the fit uses
        // the temporarily shortened viewport and settles too far off-centre.
        pendingFocusFitRef.current = window.setTimeout(() => {
          pendingFocusFitRef.current = null;
          requestAnimationFrame(() => fitFocusBounds(edgeIds));
        }, FILE_DRAWER_HEIGHT_MS + 20);
      } else {
        fitFocusBounds(edgeIds);
      }
    },
    [
      fitFocusBounds,
      trailStepMode,
      onTrailSelect,
      onSidebarTrailChange,
      drawerTarget,
      linkedEdgeIdsByTrail,
    ],
  );

  const clearTrailFocus = useCallback(() => {
    if (pendingFocusFitRef.current != null) {
      window.clearTimeout(pendingFocusFitRef.current);
      pendingFocusFitRef.current = null;
    }
    setExpandedTrails(new Set());
    setLayoutTrailId(null);
    onSidebarTrailChange(null);
    setFocusedTrailId(null);
    setFocusedStepIndex(null);
    setHoveredTrailStep(null);
    setDrawerTarget((prev) => (prev?.kind === 'trail' ? null : prev));
    onTrailSelect?.(null);
  }, [onTrailSelect, onSidebarTrailChange]);

  // Switching panels keeps the selected trail, but drops transient hover previews.
  const filesWereActive = useRef(false);
  useEffect(() => {
    const enteringFiles = filesActive && !filesWereActive.current;
    filesWereActive.current = filesActive;
    if (!enteringFiles) return;
    if (!sidebarTrail) clearTrailFocus();
    setSelectedEdgeId(null);
    setHoveredTrailStep(null);
    onTrailStepHover?.(null);
    onTrailHover?.(null);
  }, [filesActive, clearTrailFocus, onTrailStepHover, onTrailHover, sidebarTrail]);

  // Host deep-link: opening the graph from a trail row selects that
  // flow — expand its steps and focus its edges.
  // Guarded by a ref so a later in-tab selection isn't yanked
  // back; a remount (or a new id) re-applies it.
  const appliedInitialTrailRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialTrailId) return;
    if (appliedInitialTrailRef.current === initialTrailId) return;
    if (!layoutReady || !trails?.length) return;
    const tl = trails.find((t) => t.id === initialTrailId);
    if (!tl) return;
    appliedInitialTrailRef.current = initialTrailId;
    setExpandedTrails((prev) => new Set(prev).add(tl.id));
    focusTrailEdges(tl);
  }, [initialTrailId, layoutReady, trails, focusTrailEdges]);

  // Focus a single step's edge on the canvas and open/scroll the trail
  // drawer to that step's snippet. Clicking the already-focused step clears
  // step focus and returns to whole-flow (high-level) framing. Host-driven
  // re-fits pass `allowToggle: false` so a newly linked before/after edge
  // cannot be mistaken for a second click on the same step.
  // In `dim` mode: only dim non-participants (same as hovering a step) —
  // no camera move, no drawer, no hide.
  const focusTrailStep = useCallback(
    (
      tl: SubsystemTrail,
      stepIndex: number,
      showFile = true,
      options?: { allowToggle?: boolean; /** The host asked for the file by name, so `stepOpensDrawer` does not apply. */ fileAsked?: boolean },
    ) => {
      const step = tl.steps[stepIndex];
      if (!step) return;
      // Code that was asked for stays with the selection: once the drawer shows
      // a step, the next step chosen takes its place there.
      const following = drawerTarget?.kind === 'trail';
      const openFile = showFile && (stepOpensDrawer || options?.fileAsked === true || following);
      setSelected(null);
      setSelectedEdgeId(null);
      if (trailStepMode === 'dim') {
        setFocusedStepIndex(null);
        setFocusedTrailId(null);
        setHoveredTrailStep({ trailId: tl.id, stepIndex });
        setDrawerTarget((prev) => (prev?.kind === 'trail' ? null : prev));
        onTrailSelect?.(null);
        return;
      }
      // Opening the focused step's containing frames is what makes an
      // intra-process edge (e.g. api → store) renderable at all. Without this,
      // host-driven step focus can only frame cross-boundary hops.
      setExpandedTrails(new Set([tl.id]));
      setLayoutTrailId(tl.id);
      // Toggle: clicking the selected step unselects it (back to whole flow).
      onSidebarTrailChange(tl.id);
      if (
        (options?.allowToggle ?? true) &&
        focusedTrailId === tl.id &&
        focusedStepIndex === stepIndex
      ) {
        setFocusedStepIndex(null);
        // Pointer is still over the row — keep hover preview so dimming doesn't
        // flash off until mouseleave.
        setHoveredTrailStep({ trailId: tl.id, stepIndex });
        setDrawerTarget((prev) =>
          !showFile ? null : prev?.kind === 'trail' ? null : prev,
        );
        // The step is let go but its trail stays focused: say so, or a host
        // that mirrors the selection keeps showing the step.
        onTrailSelect?.({ trailId: tl.id });
        if (pendingFocusFitRef.current != null) {
          window.clearTimeout(pendingFocusFitRef.current);
          pendingFocusFitRef.current = null;
        }
        fitFocusBounds(
          new Set([
            ...tl.steps.map((s) => trailStepGraphEdgeId(s)),
            ...(linkedEdgeIdsByTrail.get(tl.id) ?? []),
            ...(variationEdgeIdsByTrail.get(tl.id) ?? []),
          ]),
        );
        return;
      }
      setFocusedStepIndex(stepIndex);
      setFocusedTrailId(tl.id);
      setHoveredTrailStep(null);
      onTrailSelect?.({ trailId: tl.id, stepIndices: [stepIndex] });
      // The drawer changes the usable canvas height, so wait for its height
      // transition whenever we open or close it — not just when opening.
      const drawerWasOpen = drawerOpenRef.current;
      if (!openFile) {
        setDrawerTarget(null);
      } else if (renderTrailViewer) {
        setDrawerTarget({
          kind: 'trail',
          trailId: tl.id,
          stepIndex,
        });
      } else {
        setDrawerTarget({
          kind: 'file',
          file: step.file,
          startLine: step.span?.startLine,
          endLine: step.span?.endLine,
        });
      }
      const edgeIds = new Set([
        trailStepGraphEdgeId(step),
        ...(linkedEdgeIdsByTrail.get(tl.id) ?? []),
        ...(variationEdgeIdsByTrail.get(tl.id) ?? []),
      ]);
      if (pendingFocusFitRef.current != null) {
        window.clearTimeout(pendingFocusFitRef.current);
        pendingFocusFitRef.current = null;
      }
      if (drawerWasOpen === openFile) {
        fitFocusBounds(edgeIds);
      } else {
        pendingFocusFitRef.current = window.setTimeout(() => {
          pendingFocusFitRef.current = null;
          requestAnimationFrame(() => fitFocusBounds(edgeIds));
        }, FILE_DRAWER_HEIGHT_MS + 20);
      }
    },
    [
      fitFocusBounds,
      focusedStepIndex,
      focusedTrailId,
      renderTrailViewer,
      stepOpensDrawer,
      drawerTarget,
      trailStepMode,
      onTrailSelect,
      onSidebarTrailChange,
      linkedEdgeIdsByTrail,
      variationEdgeIdsByTrail,
    ],
  );

  focusStepOfEdgeRef.current = (edgeId: string) => {
    if (focusedTrailId == null) return false;
    const tl = layoutTrails.find((t) => t.id === focusedTrailId);
    if (!tl) return false;
    const focused = focusedStepIndex != null ? tl.steps[focusedStepIndex] : undefined;
    // Two steps can share a line; the one already in focus keeps it.
    const at =
      focused && trailStepGraphEdgeId(focused) === edgeId
        ? focusedStepIndex!
        : tl.steps.findIndex((s) => trailStepGraphEdgeId(s) === edgeId);
    if (at < 0) return false;
    focusTrailStep(tl, at, true, { allowToggle: false });
    return true;
  };

  // A click on the canvas (a node, another edge, the background) drops trail
  // focus without going through the Trails panel: tell the host that too.
  const hadTrailFocusRef = useRef(false);
  useEffect(() => {
    if (focusedTrailId == null && hadTrailFocusRef.current) onTrailSelect?.(null);
    hadTrailFocusRef.current = focusedTrailId != null;
  }, [focusedTrailId, onTrailSelect]);

  // The focused step's code, asked for by the host's own control.
  const openStepCode = useCallback(() => {
    if (focusedTrailId == null || focusedStepIndex == null) return;
    const tl = layoutTrails.find((t) => t.id === focusedTrailId);
    if (tl) focusTrailStep(tl, focusedStepIndex, true, { allowToggle: false, fileAsked: true });
  }, [focusedTrailId, focusedStepIndex, layoutTrails, focusTrailStep]);

  // Host-controlled trail focus for agent-driven walkthroughs. Unlike
  // `initialTrailId`, this is repeatable. A `stepIndex` focuses one step;
  // omitting it frames the whole trail. `showFile: false` selects without
  // opening the file/trail drawer. `undefined` leaves graph-owned focus alone;
  // `null` hands control back to the graph.
  const appliedFocusedTrailStepRef = useRef<string | null>(null);
  useEffect(() => {
    if (focusedTrailStep === undefined) return;
    if (focusedTrailStep === null) {
      if (appliedFocusedTrailStepRef.current == null) return;
      appliedFocusedTrailStepRef.current = null;
      clearTrailFocus();
      return;
    }
    const { trailId, stepIndex } = focusedTrailStep;
    const showFile = focusedTrailStep.showFile ?? stepIndex != null;
    // A step's before/after links can arrive after the step itself (an agent
    // proposes, then commits). Include them in the key so the same focus is
    // re-fit when the staged or previous state joins the layout.
    const linkedKey = Array.from(linkedEdgeIdsByTrail.get(trailId) ?? [])
      .sort()
      .join(',');
    const variationKey = Array.from(
      focusedVariationStepIndexes?.get(trailId) ?? [],
    )
      .sort((a, b) => a - b)
      .join(',');
    const key = `${trailId}:${stepIndex ?? 'trail'}:${showFile ? 'file' : 'nofile'}:${linkedKey}:${variationKey}`;
    if (appliedFocusedTrailStepRef.current === key) return;
    if (!layoutReady || !trails?.length) return;
    // A guide step may point at a staged variation that only exists in the
    // layout trails; resolve focus there so it never silently falls back to
    // the step it replaces.
    const tl = layoutTrails.find((t) => t.id === trailId);
    if (!tl) return;
    if (stepIndex != null && !tl.steps[stepIndex]) return;
    appliedFocusedTrailStepRef.current = key;
    if (stepIndex == null) {
      focusTrailEdges(tl, !showFile);
    } else {
      focusTrailStep(tl, stepIndex, showFile, { allowToggle: false, fileAsked: true });
    }
  }, [
    focusedTrailStep,
    layoutReady,
    trails,
    focusTrailEdges,
    focusTrailStep,
    clearTrailFocus,
    linkedEdgeIdsByTrail,
    focusedVariationStepIndexes,
    layoutTrails,
  ]);

  useEffect(() => {
    return () => {
      if (pendingFocusFitRef.current != null) {
        window.clearTimeout(pendingFocusFitRef.current);
      }
    };
  }, []);

  // While a *step* is selected, hovering another step/flow reframes the
  // camera to the selected ∪ hovered participants. Leaving hover snaps back
  // to the selection alone. No step selected → hover only dims; camera stays
  // at the high-level view. Click-to-focus still owns its own fit (including
  // the drawer-open delay) — this only reacts to previewEdgeIds transitions.
  const prevPreviewEdgeIdsRef = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const prev = prevPreviewEdgeIdsRef.current;
    prevPreviewEdgeIdsRef.current = previewEdgeIds;

    if (!zoomOnTrailFocus || trailStepMode === 'dim') return;
    // Camera follows hover only when a specific step is already focused (or
    // autoplay is driving an auto-focus).
    if (!autoPlayFocus && (focusedTrailId == null || focusedStepIndex == null)) {
      return;
    }

    if (previewEdgeIds) {
      fitFocusBounds(previewEdgeIds);
      return;
    }
    if (prev != null && focusEdgeIds) {
      fitFocusBounds(focusEdgeIds);
    }
  }, [
    previewEdgeIds,
    focusEdgeIds,
    focusedTrailId,
    focusedStepIndex,
    autoPlayFocus,
    fitFocusBounds,
    zoomOnTrailFocus,
    trailStepMode,
  ]);

  // Graph-only embeds: cycle trail steps. In `focus` mode each step is
  // selected (camera frames it via fitFocusBounds) and, when a trail
  // viewer is supplied, its snippet drawer opens; in `dim` mode it only
  // dim-highlights the step (hover-style) with no camera move.
  useEffect(() => {
    if (!autoPlayTrails || trails == null || trails.length === 0) return;
    if (!layoutReady) return;
    const playable = trails.filter((tl) => tl.steps.length > 0);
    if (playable.length === 0) return;
    // Only run the cycles that can actually be shown in the current edge view.
    const inView = playable.filter((tl) =>
      tl.steps.some((s) => isTrailMechanism(s.mechanism)),
    );
    if (inView.length === 0) return;
    const cyc = inView;

    let cancelled = false;
    let tlIdx = 0;
    let stepIdx = 0;
    let timer: number | null = null;
    const interval = Math.max(400, trailAutoPlayIntervalMs);
    const focusMode = trailStepMode !== 'dim';
    let cleanup = () => {};

    const tick = () => {
      if (cancelled) return;
      const tl = cyc[tlIdx]!;
      setSelected(null);
      setSelectedEdgeId(null);
      if (focusMode) {
        setHoveredTrailStep(null);
        setFocusedTrailId(null);
        setFocusedStepIndex(null);
        setAutoPlayFocus({ trailId: tl.id, stepIndex: stepIdx });
        if (!hideDrawer) {
          const step = tl.steps[stepIdx];
          if (step) {
            if (renderTrailViewer) {
              setDrawerTarget({ kind: 'trail', trailId: tl.id, stepIndex: stepIdx });
            } else {
              setDrawerTarget({ kind: 'file', file: step.file, startLine: step.span?.startLine, endLine: step.span?.endLine });
            }
          }
        }
      } else {
        setAutoPlayFocus(null);
        setFocusedTrailId(null);
        setFocusedStepIndex(null);
        setHoveredTrailStep({ trailId: tl.id, stepIndex: stepIdx });
      }
      onAutoPlayStepRef.current?.({ trailId: tl.id, stepIndex: stepIdx });
      stepIdx += 1;
      if (stepIdx >= tl.steps.length) {
        stepIdx = 0;
        tlIdx = (tlIdx + 1) % cyc.length;
      }
      timer = window.setTimeout(tick, interval);
    };

    tick();
    cleanup = () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
      setHoveredTrailStep(null);
      setFocusedTrailId(null);
      setFocusedStepIndex(null);
      setAutoPlayFocus(null);
      onAutoPlayStepRef.current?.(null);
    };
    return cleanup;
  }, [
    autoPlayTrails,
    trails,
    trailAutoPlayIntervalMs,
    layoutReady,
    trailStepMode,
    renderTrailViewer,
    hideDrawer,
  ]);

  // Arrow keys step through the focused trail once a step is active
  // (sidebar click or drawer open). Ignores typing targets and chords.
  useEffect(() => {
    if (focusedTrailId == null || focusedStepIndex == null || !trails) {
      return;
    }
    const tl = trails.find((t) => t.id === focusedTrailId);
    if (!tl || tl.steps.length === 0) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      let next: number | null = null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        next = Math.min(tl.steps.length - 1, focusedStepIndex + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        next = Math.max(0, focusedStepIndex - 1);
      } else {
        return;
      }
      if (next === focusedStepIndex) return;
      e.preventDefault();
      focusTrailStep(tl, next);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    focusedTrailId,
    focusedStepIndex,
    trails,
    focusTrailStep,
  ]);

  const toggleTrailCollapsed = useCallback(
    (tlId: string) => {
      const collapsingLast =
        expandedTrails.has(tlId) && expandedTrails.size === 1;

      setExpandedTrails((prev) => {
        const next = new Set(prev);
        if (next.has(tlId)) next.delete(tlId);
        else next.add(tlId);
        return next;
      });

      if (!collapsingLast || !zoomOnTrailFocus) return;

      // Cancel any pending focus fit so it doesn't fight the overview zoom.
      if (pendingFocusFitRef.current != null) {
        window.clearTimeout(pendingFocusFitRef.current);
        pendingFocusFitRef.current = null;
      }

      // Wait for React to commit the collapse (and any clearFocus that follows
      // in the same click handler). If a drawer was open it may be closing —
      // delay so fitView measures the restored canvas height.
      const drawerWasOpen = drawerOpenRef.current;
      pendingFocusFitRef.current = window.setTimeout(
        () => {
          pendingFocusFitRef.current = null;
          requestAnimationFrame(() => fitOverview());
        },
        drawerWasOpen ? FILE_DRAWER_HEIGHT_MS + 20 : 20,
      );
    },
    [expandedTrails, fitOverview, zoomOnTrailFocus],
  );

  // Detail-panel links: related-name clicks select the matching component —
  // resolved by alias, name, or symbol (call labels may carry a trailing `()`).
  const resolveRelatedComponent = useCallback(
    (ref: string) => {
      const clean = ref.replace(/\(\)$/, '');
      const comp = components.find(
        (c) =>
          c.alias === clean ||
          c.name === clean ||
          c.symbol === clean ||
          c.symbol?.replace(/\(\)$/, '') === clean,
      );
      if (!comp || comp.alias === selectedRef.current?.alias) return;
      setSelected(comp);
      setSelectedEdgeId(null);
      setFocusedTrailId(null);
      setFocusedStepIndex(null);
      onSelect?.(comp.alias);
    },
    [components, onSelect],
  );

  // Issue click → select + frame the target on the canvas. Component targets
  // frame their node; other kinds (module / flow / repo) have no single element
  // and just forward. Selections / focus that would hide the target are cleared
  // first, then the camera flies to it on the next frame. The host's
  // `onSelectIssue` still fires afterwards for its own detail.
  const focusIssueTarget = useCallback(
    (issue: SubsystemIssue) => {
      const comp = issueComponent(issue);
      const step = comp ? null : issueStep(issue);
      if (comp) {
        setSelected(comp);
        setSelectedEdgeId(null);
        setFocusedTrailId(null);
        setFocusedStepIndex(null);
        setHoveredTrailStep(null);
        issueModuleFocusRef.current = null;
        onSelect?.(comp.alias);
        requestAnimationFrame(() => {
          fitView({
            nodes: [{ id: comp.alias }],
            padding: 0.4,
            duration: 300,
            minZoom: 0.05,
            maxZoom: 1.5,
          });
        });
      } else if (step) {
        // A step finding focuses the step itself, through the same entry point
        // the trail panel uses — so the drawer, the step numbering, the
        // dim-mode hover preview, and the camera all behave identically whether
        // the step was reached from the panel or from a diagnostics card.
        issueModuleFocusRef.current = null;
        focusTrailStep(step.trail, step.stepIndex);
      } else {
        // Nothing selectable — but a module target names a boundary frame, so
        // frame that region.
        const moduleNodeId = issueFrameNodeId(issue);
        if (moduleNodeId) {
          setSelected(null);
          setSelectedEdgeId(null);
          setFocusedTrailId(null);
          setFocusedStepIndex(null);
          setHoveredTrailStep(null);
          issueModuleFocusRef.current = moduleNodeId;
          requestAnimationFrame(() => {
            fitNodeRects(new Set([moduleNodeId]), 0.4);
          });
        }
      }
      onSelectIssue?.(issue);
    },
    [
      issueComponent,
      issueStep,
      issueFrameNodeId,
      focusTrailStep,
      onSelect,
      onSelectIssue,
      fitView,
      fitNodeRects,
    ],
  );

  // Collapsing the issue card again undoes the focus: drop the node / edge
  // selection (only when it is still this issue's target — another card may
  // have taken it over) and zoom back out to the whole graph. A module target
  // frames a region rather than selecting anything, so its ownership lives in
  // `issueModuleFocusRef`; without this branch a module focus never unwinds and
  // the camera never zooms back out.
  const unfocusIssueTarget = useCallback(
    (issue: SubsystemIssue) => {
      const comp = issueComponent(issue);
      if (comp) {
        if (selectedRef.current?.alias !== comp.alias) return;
        setSelected(null);
        setSelectedEdgeId(null);
      } else {
        const step = issueStep(issue);
        const moduleNodeId = step ? null : issueFrameNodeId(issue);
        if (step) {
          // Only unwind a step focus this card still owns. A dim-mode graph
          // keeps its step focus in hover state instead (owned by the pointer,
          // not the card), and correctly leaves that alone here.
          const owned = focusedStepRef.current;
          if (
            owned?.trailId !== step.trail.id ||
            owned?.stepIndex !== step.stepIndex
          ) {
            return;
          }
          setFocusedTrailId(null);
          setFocusedStepIndex(null);
          setDrawerTarget((prev) => (prev?.kind === 'trail' ? null : prev));
        } else if (moduleNodeId) {
          // Only unwind framing this card still owns.
          if (issueModuleFocusRef.current !== moduleNodeId) return;
          issueModuleFocusRef.current = null;
        } else {
          return;
        }
      }
      requestAnimationFrame(() => {
        fitView({ padding: 0.1, duration: 300, minZoom: 0.05, maxZoom: 2 });
      });
    },
    [issueComponent, issueStep, issueFrameNodeId, fitView],
  );

  // Construct tokens inside a trail snippet. A step's line is an edge
  // between its `from`/`to` components, so a token naming either of those
  // constructs should navigate to that construct's declaration. Index the
  // matchable identifiers per step (`trailId:index`).
  const trailSymbolIndex = useMemo(() => {
    const byAlias = new Map(components.map((c) => [c.alias, c]));
    const index = new Map<string, Map<string, string>>();
    for (const wt of trails ?? []) {
      wt.steps.forEach((step, i) => {
        const tokens = new Map<string, string>();
        for (const alias of [step.from, step.to]) {
          const comp = byAlias.get(alias);
          if (!comp) continue;
          for (const ident of constructIdentifiers(comp)) tokens.set(ident, alias);
        }
        index.set(`${wt.id}:${i}`, tokens);
      });
    }
    return index;
  }, [components, trails]);
  const trailSymbolIndexRef = useRef(trailSymbolIndex);
  trailSymbolIndexRef.current = trailSymbolIndex;

  // Stable resolver: reads the live index + focused trail from refs so
  // the memoized trail drawer isn't rebuilt on every graph render.
  const resolveTrailSymbol = useCallback(
    (query: TrailSymbolQuery): string | null => {
      const trailId = drawerTrailIdRef.current;
      if (trailId == null) return null;
      return (
        trailSymbolIndexRef.current
          .get(`${trailId}:${query.stepIndex}`)
          ?.get(query.tokenText) ?? null
      );
    },
    [],
  );

  // A construct token click navigates to that construct's declaration: open
  // its file at the anchored declaration line (same path as the declaration
  // panel's file link), falling back to the file top when unanchored.
  const openConstructDeclaration = useCallback(
    (alias: string) => {
      const comp = components.find((c) => c.alias === alias);
      if (!comp?.file) return;
      const startLine = comp.declarationSpan?.startLine;
      const endLine = comp.declarationSpan?.endLine;
      onOpenDeclarationFile(
        comp.file,
        startLine != null
          ? { startLine, ...(endLine != null ? { endLine } : {}) }
          : undefined,
      );
    },
    [components, onOpenDeclarationFile],
  );

  // Edge label data for the overlay (rendered OUTSIDE ReactFlow so the pane
  // doesn't intercept pointer events). Uses ELK-computed label midpoints from
  // the actual edge path (not node-center approximations).
  const edgeLabels = useMemo(() => {
    const labels = dispEdges
      .filter((e) => {
        if (e.hidden) return false;
        const d = e?.data as
          | { dimmed?: boolean; ghost?: boolean; proposed?: boolean }
          | undefined;
        return !d?.dimmed || d?.ghost || d?.proposed;
      })
      .map((e) => {
        const d = e.data as {
          mechanism?: string;
          provenance?: SubsystemEdgeProvenance;
          dimmed?: boolean;
          ghost?: boolean;
          proposed?: boolean;
          proposalColor?: string;
          labelX?: number;
          labelY?: number;
          pathLength?: number;
        } | undefined;
        const stepIssue = stepIssueBadgeByEdgeId.get(e.id);
        return {
          id: e.id,
          mechanism: d?.mechanism ?? 'uses',
          provenance: d?.provenance,
          dimmed: d?.dimmed === true,
          ghost: d?.ghost === true,
          proposed: d?.proposed === true,
          proposalColor: d?.proposalColor,
          midX: d?.labelX ?? 0,
          midY: d?.labelY ?? 0,
          pathLength: d?.pathLength ?? 0,
          // A rolled-up line numbers every step it absorbed.
          stepNos: selectedFlowStepNos
            ? [e.id, ...((d as { rolledUpIds?: string[] } | undefined)?.rolledUpIds ?? [])]
                .flatMap((id) => selectedFlowStepNos.get(id) ?? [])
                .sort((a, b) => a - b)
            : undefined,
          stepIssue,
        };
      });
    return labels;
  }, [dispEdges, selectedFlowStepNos, stepIssueBadgeByEdgeId]);

  // Drawer content renderer. Path-keyed only — the component-keyed
  // `renderFileView` variant was removed; nothing in-repo passed it.
  const fileViewer = renderFileViewer;

  const fileViewerRef = useRef(fileViewer);
  fileViewerRef.current = fileViewer;
  const renderDrawerContent = useCallback(
    (file: string, opts?: SubsystemOpenFileOptions) =>
      fileViewerRef.current?.(file, opts) ?? null,
    [],
  );

  const trailViewerRef = useRef(renderTrailViewer);
  trailViewerRef.current = renderTrailViewer;
  const renderTrailDrawerContent = useCallback(
    (ctx: TrailViewerContext) =>
      trailViewerRef.current?.(ctx) ?? null,
    [],
  );

  // Sidebar chrome — description header, files/trails, and optional Issues/Agents
  // diagnostics. Everything renders through the shared
  // GraphWithSidebar; the graph keeps owning every bit of *state* (focused
  // trail, diagnostics tab) because the canvas dims from
  // the same facts the sidebar renders.
  const sidebarVisible =
    !hideSidebar &&
    (descriptionPreview || filesActive || containersActive || issuesActive || sidebarExtra || sidebarAfterDescription ||
      hasTrails);
  const sidebarBodyVisible = hasTrails || filesActive || containersActive || issuesActive;
  const sidebarTabs: GraphSidebarTab[] | undefined = issuesActive && !sidebarTrail
    ? agentsPanel
      ? [
          { id: 'issues', label: 'Issues' },
          { id: 'agents', label: 'Agents' },
        ]
      : undefined
    : undefined;
  // Header block: extras, then the short description.
  const sidebarHeader = (
    <>
      {sidebarExtra}
      {descriptionPreview && (
        <DescriptionPreview
          content={descriptionPreview}
          clamp={!shortDescription}
          open={hasNotes && descriptionOpen}
          onOpen={hasNotes ? () => setDescriptionOpen(true) : undefined}
          onClose={hasNotes ? () => setDescriptionOpen(false) : undefined}
          slideIdPrefix="subsystem-desc"
        />
      )}
      {sidebarAfterDescription}
    </>
  );
  // Lower panel: diagnostics, the file tree, or the trail flow list.
  const sidebarPanel = issuesActive ? (
    diagnosticsTab === 'agents' && agentsPanel && !sidebarTrail ? (
      <SubsystemAgentsPanel {...agentsPanel} />
    ) : (
      <SubsystemIssueList
        issues={sidebarScope.issues}
        focusCategory={focusIssueCategory}
        laneStatus={sidebarTrail ? undefined : laneStatus}
        onSelectIssue={focusIssueTarget}
        onDeselectIssue={unfocusIssueTarget}
        onApplyFix={onApplyIssueFix}
        onHoverIssue={onHoverIssue}
        onExpandedCategoriesChange={handleExpandedCategoriesChange}
      />
    )
  ) : containersActive ? (
    <ContainersPanel
      containers={containerItems}
      activeId={containerItems.find((c) => c.region.key === focusedBoundaryKey)?.id ?? null}
      onFocus={focusContainer}
      onToggle={toggleCollapsed}
      onOpenAll={() => setAllFramesCollapsed(false)}
      onCloseAll={() => setAllFramesCollapsed(true)}
    />
  ) : filesActive ? treePaths.entries.length === 0 ? (
    <div style={{ padding: 16, color: theme.colors.textSecondary }}>No files for this trail.</div>
  ) : (
    <SubsystemFileTree
      headerless
      files={treeFilePaths}
      selectedFile={openFile ? treePaths.toDisplay.get(openFile) : null}
      onSelectFile={(path) => {
        const file = treePaths.toFile.get(path);
        if (file) onOpenDeclarationFile(file);
      }}
    />
  ) : null;
  // The staged variation is a graph-layout row only. In the panel it has no
  // row, so its index would highlight the next real step instead.
  const panelFocusedVariationStepIndexes = useMemo(() => {
    if (!focusedVariationStepIndexes || !proposedStep) {
      return focusedVariationStepIndexes;
    }
    const stagedIndex = proposedStep.stepIndex + 1;
    const map = new Map<string, ReadonlySet<number>>();
    for (const [trailId, indexes] of focusedVariationStepIndexes) {
      const panelIndexes = new Set(
        [...indexes].filter(
          (index) => trailId !== proposedStep.trailId || index !== stagedIndex,
        ),
      );
      if (panelIndexes.size) map.set(trailId, panelIndexes);
    }
    return map;
  }, [focusedVariationStepIndexes, proposedStep]);
  const trailNavigation = trails && trails.length > 0 ? (
    <TrailsPanel
      drilldown={trailStepMode !== 'dim'}
      trails={trails}
      expandedTrails={expandedTrails}
      focusedTrailId={sidebarTrail?.id ?? focusedTrailId}
      focusedStepIndex={!sidebarTrail || focusedTrailId === sidebarTrail.id ? focusedStepIndex : null}
      proposedTrailIds={proposedTrailIds}
      highlightedTrailIds={highlightedTrailIds}
      trailChanges={panelTrailChanges}
      stepChanges={panelStepChanges}
      proposedStepKeys={proposedStepKeys}
      focusedVariationStepIndexes={panelFocusedVariationStepIndexes}
      stepNumberLabels={panelStepNumberLabels}
      stepChange={stepChange}
      detailContent={sidebarPanel}
      hoveredTrailStep={hoveredTrailStep}
      onToggleCollapsed={toggleTrailCollapsed}
      onFocusFlow={focusTrailEdges}
      onClearFocus={clearTrailFocus}
      onFocusStep={focusTrailStep}
      onHoverStep={(tl, i) => {
        cancelPendingHoverLeave();
        setHoveredTrailStep({ trailId: tl.id, stepIndex: i });
        onTrailStepHover?.({ trailId: tl.id, stepIndex: i });
        onTrailHover?.(tl.id);
      }}
      onHoverFlow={(tl) => {
        cancelPendingHoverLeave();
        setHoveredTrailStep({ trailId: tl.id, stepIndex: null });
        onTrailStepHover?.(null);
        onTrailHover?.(tl.id);
      }}
      onLeaveStep={() => {
        scheduleHoverLeave(hoveredTrailStep);
        onTrailStepHover?.(null);
        onTrailHover?.(null);
      }}
      onReorder={onReorderTrails}
      componentByAlias={componentByAlias}
      stepEmphasis={stepEmphasis}
      onRemoveStepEmphasis={onRemoveStepEmphasis}
    />
  ) : null;
  const sidebarBody = sidebarTrail && trailStepMode !== 'dim'
    ? trailNavigation
    : sidebarPanel ?? trailNavigation;
  const fileOverlayView = fileOverlay && (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 8,
        display: 'flex',
        flexDirection: 'column',
        background: theme.colors.background,
        borderLeft: `1px solid ${theme.colors.border}`,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          borderBottom: `1px solid ${theme.colors.border}`,
          flexShrink: 0,
        }}
      >
        <span
          title={fileOverlay.file}
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[0],
            color: theme.colors.textMuted,
          }}
        >
          {fileOverlay.file}
        </span>
        <FileOverlayCloseButton onClose={closeFileOverlay} />
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <FileDrawerContent
          render={renderDrawerContent}
          file={fileOverlay.file}
          startLine={fileOverlay.startLine}
          endLine={fileOverlay.endLine}
          fullFile
        />
      </div>
    </div>
  );

  // Stacked, the graph is shorter under a list than under a trail. Going from one to the other
  // resizes it, so what it showed is brought back into view.
  const stackedListShown =
    stacked && (hostSidebarViewId != null || filesActive || containersActive || issuesActive || !hasTrails);
  useEffect(() => {
    if (!stacked) return;
    const frame = requestAnimationFrame(() => fitView());
    return () => cancelAnimationFrame(frame);
  }, [stacked, stackedListShown, fitView]);

  const graphArea = (
    <>
      {!hideSidebar && hasNotes && descriptionOpen && (
        <DescriptionOverlay
          description={extendedNotes ?? ''}
          ariaLabel="Subsystem notes"
          slideIdPrefix="subsystem-desc-overlay"
          onClose={() => setDescriptionOpen(false)}
        />
      )}
      {/* Graph area */}
      <div style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: drawerSide === 'left' ? 'row' : 'column', minHeight: 0, minWidth: 0 }}>
        {/* Canvas box — the edge-label overlay and legend anchor here, so
            overlays shift with the canvas, not the labels. Collapses when the
            file drawer fills the column (whole-file reading). */}
        <div
          className={layoutFlipping ? LAYOUT_FLIP_CLASS : undefined}
          style={{
            position: 'relative',
            flex: collapseCanvas ? 0 : 1,
            minHeight: 0,
            minWidth: 0,
            height: collapseCanvas ? 0 : undefined,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
        {/* Edge-label overlay — sits above the ReactFlow pane so clicks land. */}
        {showEdgeLabels !== false && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            overflow: 'hidden',
            pointerEvents: 'none',
            zIndex: 5,
            opacity: layoutFlipping ? 0 : 1,
            transition: `opacity ${LAYOUT_FLIP_EDGE_MS}ms ease`,
          }}
        >
          {edgeLabels.map((lbl) => {
            const mechanism = lbl.mechanism;
            const isGraphify = lbl.provenance === 'graphify';
            const color = lbl.proposed
              ? (lbl.proposalColor ?? HOST_PROPOSAL_COLOR)
              : edgeColor({ mechanism, provenance: lbl.provenance });
            // Label chrome stays the crisp rounded box for every edge — graphify
            // provenance is carried by hue (GRAPHIFY_RELATION_COLOR), the dashed
            // stroke, and the tooltip, NOT by the "ambiguous" cloud silhouette
            // (that idiom is reserved for soft authored mechanisms).
            const verifiable = true;
            const labelTitle = isGraphify
              ? 'Derived from graphify (static symbol graph)'
              : MECHANISM_DESCRIPTIONS.find(([m]) => m === mechanism)?.[2] === false
                ? 'Not directly verifiable from source'
                : undefined;
            const screenX = lbl.midX * viewport.zoom + viewport.x;
            const screenY = lbl.midY * viewport.zoom + viewport.y;
            const text = lbl.ghost
              ? `was ${lbl.mechanism}`
              : lbl.proposed
                ? `${proposedStepLabel ? `${proposedStepLabel}: ` : ''}${lbl.mechanism}`
                : lbl.stepNos?.length
                  ? `${lbl.stepNos.map((n) => `${n}:`).join(' ')} ${lbl.mechanism}`
                  : lbl.mechanism;
            return (
              <div
                key={lbl.id}
              data-edge-label={lbl.id}
              title={labelTitle}
              onClick={(e) => {
                e.stopPropagation();
                selectEdge(lbl.id);
              }}
              style={{
                position: 'absolute',
                left: screenX,
                top: screenY,
                // Center on the flow-space midpoint, and scale with the graph
                // (flow-space size): labels shrink as you zoom out instead of
                // staying fixed-screen-size and dominating the smaller graph.
                transform: `translate(-50%, -50%) scale(${viewport.zoom})`,
                transformOrigin: 'center center',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: EDGE_LABEL_WIDTH,
                height: EDGE_LABEL_HEIGHT,
                boxSizing: 'border-box',
                padding: '7px 8px',
                cursor: 'pointer',
                pointerEvents: 'auto',
                opacity: lbl.ghost ? 0.5 : lbl.proposed ? 1 : lbl.dimmed ? 0.15 : 1,
              }}
            >
              {/* Background layer. Opaque theme surface (matches the node fill)
                  so the edge line behind is hidden. Verifiable mechanisms get a
                  crisp rounded box; soft / ambiguous ones (uses, feeds,
                  watches …) get a real lobed cloud silhouette — ambiguous, not
                  a dashed proposal (or a pill, which border-radius can only
                  ever make). */}
              {verifiable ? (
                <span
                  aria-hidden
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: 4,
                    border: `0.5px solid ${color}`,
                    background:
                      theme.colors.backgroundSecondary,
                    pointerEvents: 'none',
                  }}
                />
              ) : (
                <svg
                  aria-hidden
                  width={EDGE_LABEL_WIDTH}
                  height={EDGE_LABEL_HEIGHT + EDGE_LABEL_CLOUD_EXTRA_TOP}
                  viewBox={`0 0 ${EDGE_LABEL_WIDTH} ${EDGE_LABEL_HEIGHT + EDGE_LABEL_CLOUD_EXTRA_TOP}`}
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: -EDGE_LABEL_CLOUD_EXTRA_TOP,
                    pointerEvents: 'none',
                  }}
                >
                  <path
                    d={EDGE_LABEL_CLOUD_PATH}
                    fill={theme.colors.backgroundSecondary}
                    stroke={hexWithAlpha(color, 0.75)}
                    strokeWidth={1.2}
                    strokeLinejoin="round"
                  />
                </svg>
              )}
              <span
                style={{
                  position: 'relative',
                  display: 'block',
                  maxWidth: '100%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontSize: EDGE_LABEL_FONT_SIZE,
                  lineHeight: 1,
                  fontFamily: theme.fonts.monospace,
                  fontWeight: 500,
                  color,
                }}
              >
                {text}
              </span>
              {lbl.stepIssue && (() => {
                const StepIssueIcon = ISSUE_KIND_ICON[lbl.stepIssue.kind];
                // Match IssueList: error severity = red, info severity = amber
                const issueColor = lbl.stepIssue.severity === 'error'
                  ? theme.colors.error
                  : theme.colors.warning;
                const badgeBg = theme.colors.backgroundSecondary;
                return (
                  <span
                    aria-hidden
                    title={
                      lbl.stepIssue.kind === 'step_span_stale'
                        ? 'Call site changed since verification'
                        : lbl.stepIssue.kind === 'step_site_outside_from'
                          ? 'Calls site is outside its source component'
                          : 'Call site not yet verified'
                    }
                    style={{
                      position: 'absolute',
                      right: -7,
                      bottom: -6,
                      zIndex: 2,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 3,
                      minWidth: 18,
                      padding: '2px 4px',
                      borderRadius: 4,
                      border: `1.5px solid ${issueColor}`,
                      background: badgeBg,
                      pointerEvents: 'none',
                    }}
                  >
                    {StepIssueIcon && (
                      <StepIssueIcon size={12} color={issueColor} />
                    )}
                    {lbl.stepIssue.count > 1 && (
                      <span style={{
                        color: issueColor,
                        fontFamily: theme.fonts.monospace,
                        fontSize: 10,
                        fontWeight: 700,
                        lineHeight: 1,
                      }}>
                        {lbl.stepIssue.count}
                      </span>
                    )}
                  </span>
                );
              })()}
            </div>
          );
        })}
      </div>
      )}
      <GraphLayerStyle />
      <ReactFlow
        key={`${baseNodesKey}-${baseEdgesKey}`}
        nodes={dispNodes}
        edges={dispEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        className={GRAPH_CANVAS_CLASS}
        // The key above remounts ReactFlow when the node/edge SET changes (a
        // trail-focus layout, a filtered model). A remount otherwise resets the
        // viewport to identity — a visible jump to scale 1 before the post-flip
        // refit. Seed the new instance with the viewport the old one had.
        defaultViewport={viewport}
        {...GRAPH_NAV_PROPS}
        {...(interactive ? null : STATIC_NAV_PROPS)}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onEdgeClick={onEdgeClick}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        proOptions={{ hideAttribution: true }}
        onPaneClick={onPaneClick}
        style={{
          width: '100%',
          height: '100%',
          flex: 1,
          minHeight: 0,
          background: transparentCanvas ? 'transparent' : theme.colors.background,
          // Transparent hosts have nothing behind the canvas for the opaque
          // startup cover to match, so the canvas itself fades in instead.
          ...(transparentCanvas
            ? { opacity: layoutReady || layoutFlipping ? 1 : 0, transition: 'opacity 240ms ease' }
            : null),
        }}
      >
        <GraphChrome showBackground={!transparentCanvas} showControls={interactive} />
      </ReactFlow>
      {!hideLayoutToggle && (
        <button
          type="button"
          onClick={() =>
            changeLayoutDirection(
              requestedDirection === 'horizontal' ? 'vertical' : 'horizontal',
            )
          }
          disabled={layoutFlipping}
          title={
            requestedDirection === 'horizontal'
              ? 'Switch to a vertical layout (top-to-bottom)'
              : 'Switch to a horizontal layout (left-to-right)'
          }
          aria-label={
            requestedDirection === 'horizontal'
              ? 'Switch to vertical layout'
              : 'Switch to horizontal layout'
          }
          style={{
            position: 'absolute',
            top: 10,
            right: 10,
            zIndex: 6,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '4px 9px',
            border: `1px solid ${theme.colors.border}`,
            borderRadius: 6,
            background: theme.colors.backgroundSecondary,
            color: theme.colors.textSecondary,
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[0],
            cursor: layoutFlipping ? 'default' : 'pointer',
            opacity: layoutFlipping ? 0.55 : 1,
          }}
        >
          {requestedDirection === 'horizontal' ? (
            <ArrowDown size={13} aria-hidden="true" />
          ) : (
            <ArrowRight size={13} aria-hidden="true" />
          )}
          {requestedDirection === 'horizontal' ? 'Vertical' : 'Horizontal'}
        </button>
      )}
      {unroutedIds.length > 0 && (
        <div
          role="status"
          title={`Edges with no routed path (not drawn):\n${unroutedIds.join('\n')}`}
          style={{
            position: 'absolute',
            top: 10,
            left: 10,
            zIndex: 6,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 10px',
            fontSize: theme.fontSizes[0],
            fontFamily: theme.fonts.body,
            color: theme.colors.text,
            background: theme.colors.backgroundSecondary,
            border: `1px solid ${theme.colors.warning}`,
            borderRadius: 6,
            boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
          }}
        >
          <Unlink size={13} color={theme.colors.warning} aria-hidden />
          {unroutedIds.length} {unroutedIds.length === 1 ? 'edge' : 'edges'} not drawn
        </div>
      )}
      {/* Graph / trail / step titles — non-interactive chips at the top
          of the canvas. Graph-only embeds use these without opening the sidebar. */}
      {(graphTitle || overlayTrailTitle || overlayTrailStep) && (
        <div
          style={{
            position: 'absolute',
            top: 10,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 6,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
            maxWidth: '70%',
            pointerEvents: 'none',
          }}
        >
          {graphTitle && (
            <div
              style={{
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                padding: '6px 18px',
                fontSize: theme.fontSizes[3],
                fontWeight: 600,
                fontFamily: theme.fonts.monospace,
                color: theme.colors.text,
                background: theme.colors.backgroundSecondary,
                border: `1px solid ${theme.colors.border}`,
                borderRadius: 6,
                boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
              }}
            >
              {graphTitle}
            </div>
          )}
          {overlayTrailTitle && (
            <div
              style={{
                maxWidth: '100%',
                minWidth: overlayTrailStep ? 160 : undefined,
                display: 'flex',
                flexDirection: 'column',
                background: theme.colors.backgroundSecondary,
                border: `1px solid ${theme.colors.border}`,
                borderRadius: 6,
                boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
                overflow: 'hidden',
                opacity: 0.95,
              }}
              aria-label={
                overlayTrailStep
                  ? `${overlayTrailTitle}, step ${overlayTrailStep.index} of ${overlayTrailStep.total}`
                  : overlayTrailTitle
              }
            >
              <div
                style={{
                  padding: '5px 14px',
                  fontSize: theme.fontSizes[2] ?? theme.fontSizes[1],
                  fontWeight: 600,
                  fontFamily: theme.fonts.monospace,
                  color: theme.colors.text,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  textAlign: 'center',
                }}
              >
                {overlayTrailTitle}
              </div>
              {overlayTrailStep && overlayTrailStep.total > 0 && (
                <div
                  style={{
                    display: 'flex',
                    gap: 3,
                    padding: '0 6px 5px',
                  }}
                  aria-hidden="true"
                >
                  {Array.from({ length: overlayTrailStep.total }, (_, i) => {
                    const n = i + 1;
                    const active = n === overlayTrailStep.index;
                    const done = n < overlayTrailStep.index;
                    return (
                      <span
                        key={n}
                        style={{
                          flex: 1,
                          height: 2,
                          borderRadius: 1,
                          background: active
                            ? theme.colors.accent
                            : done
                              ? theme.colors.textSecondary
                              : theme.colors.border,
                          opacity: active ? 1 : done ? 0.75 : 0.4,
                          transition: 'opacity 120ms ease, background 120ms ease',
                        }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {overlayTrailStep?.annotation && (
            <div
              style={{
                maxWidth: '100%',
                padding: '6px 14px',
                background: theme.colors.backgroundSecondary,
                border: `1px solid ${theme.colors.border}`,
                borderRadius: 6,
                boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
                textAlign: 'center',
                fontSize: theme.fontSizes[0],
                fontFamily: theme.fonts.body,
                color: theme.colors.textMuted,
                lineHeight: 1.35,
              }}
            >
              {overlayTrailStep.annotation}
            </div>
          )}
        </div>
      )}
        {/* Selected-component declaration — floating card over the canvas
            (top-right). The graph never moves for it. */}
        {selected && (
          <div
            style={{
              position: 'absolute',
              top: 10,
              right: 10,
              zIndex: 8,
              width: 'min(560px, 70%)',
              maxHeight: '46%',
              overflowY: 'auto',
              background: theme.colors.background,
              border: `1px solid ${theme.colors.border}`,
              borderRadius: 8,
              boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
            }}
          >
            <ComponentDeclaration
              component={selected}
              onOpenFile={onOpenDeclarationFile}
              onRelatedSelect={resolveRelatedComponent}
              onInspectSymbol={
                onInspectSymbol
                  ? (symbol, ref) =>
                      onInspectSymbol({
                        purl: selected.purl,
                        file: selected.file,
                        symbol,
                        ref,
                      })
                  : undefined
              }
              verification={componentVerification}
              fileOpen={
                drawerTarget?.kind === 'file' &&
                !!selected.file &&
                selected.file === drawerTarget.file
              }
              declarationOpen={
                drawerTarget?.kind === 'file' &&
                drawerTarget.startLine != null &&
                !!selected.file &&
                selected.file === drawerTarget.file &&
                selected.declarationSpan?.startLine === drawerTarget.startLine
              }
            />
          </div>
        )}
        {/* Vertical full-file reading replaces only the graph, not either left column. */}
        {drawerSide === 'left' && fileOverlayView}
        </div>
      <FileDrawer
        title={drawerTitle}
        onClose={closeDrawer}
        placement={drawerSide}
        onResizeEnd={() => requestAnimationFrame(() => fitView())}
        fillHeight={drawerFillHeight}
        suppressEscape={fileOverlayOpen}
        hidden={hideDrawer}
        progress={drawerProgress}
      >
        {drawerTarget?.kind === 'trail' &&
        focusedTrail &&
        renderTrailViewer ? (
          <TrailDrawerContent
            render={renderTrailDrawerContent}
            trail={focusedTrail}
            stepIndex={drawerTarget.stepIndex}
            onOpenFile={onOpenFileFromTrail}
            resolveSymbol={resolveTrailSymbol}
            onSymbolClick={openConstructDeclaration}
            onVisibleStepChange={setVisibleStepIndex}
          />
        ) : drawerTarget?.kind === 'file' ? (
          <FileDrawerContent
            render={renderDrawerContent}
            file={drawerTarget.file}
            startLine={drawerTarget.startLine}
            endLine={drawerTarget.endLine}
          />
        ) : null}
      </FileDrawer>
      {drawerSide !== 'left' && fileOverlayView}
      {/* Startup cover — hides measurement, layout swap, and camera settle.
          Kept away during a direction flip: the flip is meant to be watched,
          and the cover would swallow the node slide. */}
      {!transparentCanvas && <GraphLayoutCover revealed={layoutReady || layoutFlipping} />}
      {canvasOverlay}
      {renderCanvasOverlay?.({
        focusedStep:
          focusedTrailId != null && focusedStepIndex != null
            ? { trailId: focusedTrailId, stepIndex: focusedStepIndex }
            : null,
        drawerOpen: drawerTarget != null,
        openStepCode,
      })}
      {liveEvents ? <MaintainLivePanel {...liveEvents} /> : null}
      </div>
    </>
  );

  if (stacked) {
    // Under the graph: a host's view (kept mounted, as beside the graph), a list
    // (files, containers, issues), or the trail one stop at a time.
    const listShown = stackedListShown;
    return (
      <div style={{ width: '100%', height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            // A list wants the room, so the graph gives way to it; a trail is read on the graph.
            flex: listShown ? '0 0 34%' : 1,
            minHeight: 0,
            minWidth: 0,
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {graphArea}
        </div>
        <div
          data-stacked-panel
          style={{
            // A fixed share for the trail, so the graph is not resized from one step to the next.
            flex: listShown ? 1 : '0 0 clamp(220px, 42%, 320px)',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            borderTop: `1px solid ${theme.colors.border}`,
            background: theme.colors.backgroundSecondary,
          }}
        >
          {sidebarViews?.map((view) => (
            <div
              key={view.id}
              data-sidebar-view={view.id}
              style={{
                flex: 1,
                minHeight: 0,
                display: view.id === hostSidebarViewId ? 'flex' : 'none',
                flexDirection: 'column',
              }}
            >
              {view.content}
            </div>
          ))}
          {hostSidebarViewId == null &&
            (listShown ? (
              <>
                {(sidebarExtra || descriptionPreview || sidebarAfterDescription) && (
                  <div
                    style={{
                      flex: '0 0 auto',
                      maxHeight: '40%',
                      boxSizing: 'border-box',
                      overflowY: 'auto',
                      padding: 16,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 12,
                      borderBottom: `1px solid ${theme.colors.border}`,
                    }}
                  >
                    {sidebarHeader}
                  </div>
                )}
                {/* A column of a known height, as the sidebar gives its body: the file tree fills it. */}
                <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                  {sidebarPanel}
                </div>
              </>
            ) : (
              <>
                {sidebarExtra}
                <StackedTrailPanel
                  trails={trails ?? []}
                  trailId={focusedTrailId ?? sidebarTrail?.id ?? null}
                  stepIndex={focusedTrailId != null ? focusedStepIndex : null}
                  description={descriptionPreview}
                  componentByAlias={componentByAlias}
                  onShowTrail={(tl) => focusTrailEdges(tl)}
                  onShowStep={(tl, index) => focusTrailStep(tl, index, true, { allowToggle: false })}
                />
                {sidebarAfterDescription}
              </>
            ))}
        </div>
      </div>
    );
  }

  return (
    <GraphWithSidebar
      hidden={!sidebarVisible}
      bodyHidden={!sidebarBodyVisible}
      header={sidebarHeader}
      tabs={sidebarTabs}
      activeTab={diagnosticsTab}
      onTabChange={(id) => setDiagnosticsTab(id as 'issues' | 'agents')}
      sidebarBody={sidebarBody}
      cover={sidebarViews?.map((view) => (
        <div
          key={view.id}
          data-sidebar-view={view.id}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 2,
            display: view.id === hostSidebarViewId ? 'flex' : 'none',
            flexDirection: 'column',
            minHeight: 0,
            background: theme.colors.backgroundSecondary,
          }}
        >
          {view.content}
        </div>
      ))}
      tabListLabel={issuesActive ? 'Diagnostics view' : 'Sidebar view'}
      defaultWidth={persisted.sidebarWidth ?? 450}
      minWidth={240}
      maxWidth={sidebarMaxWidth}
      persistKey={persistKey}
      onResizeEnd={() => requestAnimationFrame(() => fitView())}
    >
      {graphArea}
    </GraphWithSidebar>
  );
}

/**
 * One option in the header's segmented sidebar-view switch. Owns the hover
 * state so every segment reacts the same way — the Issues segment is a
 * `SubsystemDiagnosticToggle` and already hovers; keeping the plain options
 * here means the switch has one hover affordance, not two.
 */
function SidebarViewOption({
  active,
  ariaLabel,
  title,
  onClick,
  children,
}: {
  active: boolean;
  ariaLabel: string;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const { theme } = useTheme();
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      title={title}
      aria-pressed={active}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        height: 28,
        padding: '4px 16px',
        fontFamily: theme.fonts.monospace,
        fontSize: theme.fontSizes[0],
        border: 'none',
        borderRadius: 4,
        background: active || hover ? theme.colors.border : 'transparent',
        color: active ? theme.colors.text : theme.colors.textMuted,
        cursor: 'pointer',
        transition: 'background 120ms ease',
      }}
    >
      {children}
    </button>
  );
}

export function SubsystemComponentGraph(props: SubsystemComponentGraphProps) {
  const { theme } = useTheme();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  // Browsing a trail is independent of selecting one of its files or findings.
  const [sidebarTrailId, setSidebarTrailId] = useState<string | null>(() => {
    const saved = readViewState(props.persistKey);
    return saved.sidebarTrailId !== undefined ? saved.sidebarTrailId : saved.focusedTrailId ?? null;
  });
  const sidebarScope = useMemo(
    () => buildTrailSidebarScope(props.components, props.trails, props.issues, sidebarTrailId),
    [props.components, props.trails, props.issues, sidebarTrailId],
  );
  const fileCount = sidebarScope.treePaths.entries.length;
  // Card frames the layout will draw — the same grouping `buildSubsystemGraph`
  // runs, so the count matches the canvas.
  const containerCount = useMemo(
    () =>
      buildBoundaryLayoutGroups(
        { components: props.components },
        { showSingletonFrames: props.showSingletonFrames ?? true, moduleNesting: props.moduleNesting, codeProcessKeys: props.codeProcessKeys },
      ).filter((g) => isCardFrame(g.region)).length,
    [props.components, props.showSingletonFrames, props.moduleNesting, props.codeProcessKeys],
  );
  const [containersOpen, setContainersOpen] = useState(false);
  const trailViewLabel = sidebarScope.trail ? 'Trail' : 'Trails';
  const trailCount = props.trails?.length ?? 0;
  const hasFiles = fileCount > 0 || sidebarScope.trail != null;
  const sidebarDiagnostic: SubsystemDiagnostic = sidebarScope.trail ? {
    ...props.diagnostic,
    status: props.issues == null ? props.diagnostic?.status ?? 'unknown'
      : sidebarScope.issues.length > 0 ? 'issues' : 'ok',
    issueCount: sidebarScope.issues.length,
    fixableCount: sidebarScope.issues.filter((issue) => issue.fix != null).length,
    title: undefined,
  } : props.diagnostic ?? { status: 'unknown', issueCount: props.issues?.length };
  const hasIssues = (props.issues != null
    ? sidebarScope.issues.length
    : sidebarDiagnostic.issueCount ?? 0) > 0;
  useEffect(() => {
    if (sidebarTrailId != null && !sidebarScope.trail) setSidebarTrailId(null);
  }, [sidebarTrailId, sidebarScope.trail]);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState<boolean>(
    props.showIssues ?? (props.issues?.length ?? 0) > 0,
  );
  const issuesRequested = props.showIssues ?? diagnosticsOpen;
  const issuesActive = hasIssues && issuesRequested;
  const filesActive = filesOpen && hasFiles && !issuesActive;
  const containersActive = containersOpen && containerCount > 0 && !issuesActive && !filesActive;
  const [hostViewId, setHostViewId] = useState<string | null>(null);
  // A host view that is no longer offered gives the sidebar back.
  const hostSidebarViewId = props.sidebarViews?.some((view) => view.id === hostViewId) ? hostViewId : null;
  const chooseHostView = (id: string | null) => {
    if (id === hostSidebarViewId) return;
    setHostViewId(id);
    props.onSidebarViewChange?.(id);
  };
  const selectSidebarView = (view: 'trails' | 'files' | 'containers' | 'issues') => {
    chooseHostView(null);
    const nextIssuesActive = view === 'issues';
    setFilesOpen(view === 'files');
    setContainersOpen(view === 'containers');
    if (nextIssuesActive !== issuesRequested) {
      if (props.showIssues === undefined) setDiagnosticsOpen(nextIssuesActive);
      props.diagnostic?.onToggle?.();
    }
  };
  useEffect(() => {
    if (props.initialTrailId) setFilesOpen(false);
  }, [props.initialTrailId]);

  // Measure the container so React Flow always has a real, non-zero pixel size
  // (responsive to the parent; avoids the %→0 blank canvas).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) setSize({ w: rect.width, h: rect.height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const constructsOnly = isConstructsOnlyModel({
    components: props.components,
    trails: props.trails,
    graphifyRelations: props.graphifyRelations,
  });

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {!constructsOnly && !props.hideSidebar && !props.hideHeader && (
        <header
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            // On a narrow screen the view switch goes under the title rather than squeezing it to a letter's width.
            flexWrap: 'wrap',
            gap: '8px 12px',
            padding: '12px 16px',
            background: theme.colors.background,
            borderBottom: `1px solid ${theme.colors.border}`,
          }}
        >
          {props.title && (
            <h2
              style={{
                margin: 0,
                flex: '1 1 220px',
                minWidth: 0,
                fontSize: theme.fontSizes[2],
                fontWeight: 600,
                color: theme.colors.text,
                fontFamily: theme.fonts.monospace,
                overflowWrap: 'anywhere',
              }}
            >
              {props.title}
            </h2>
          )}
            <div
              role="group"
              aria-label="Sidebar view"
              style={{
                marginLeft: 'auto',
                flexShrink: 0,
                display: 'grid',
                gridAutoFlow: 'column',
                gridAutoColumns: '1fr',
                alignItems: 'center',
                gap: 2,
                padding: 2,
                border: `1px solid ${theme.colors.border}`,
                borderRadius: 6,
              }}
            >
              {props.sidebarViews?.map((view) => (
                <SidebarViewOption
                  key={view.id}
                  ariaLabel={view.label}
                  title={view.title}
                  active={view.id === hostSidebarViewId}
                  onClick={() => chooseHostView(view.id)}
                >
                  {view.icon}
                  <span>{view.label}</span>
                </SidebarViewOption>
              ))}
              {containerCount > 0 && (
                <SidebarViewOption
                  ariaLabel={`Containers (${containerCount} ${containerCount === 1 ? 'container' : 'containers'})`}
                  title="Show containers"
                  active={containersActive && hostSidebarViewId == null}
                  onClick={() => selectSidebarView('containers')}
                >
                  <Boxes size={14} aria-hidden />
                  <span>Containers</span>
                  <span style={{ fontWeight: 600, marginLeft: 4 }}>{containerCount}</span>
                </SidebarViewOption>
              )}
              <SidebarViewOption
                ariaLabel={sidebarScope.trail ? 'Trail' : `Trails (${trailCount} ${trailCount === 1 ? 'trail' : 'trails'})`}
                active={!filesActive && !containersActive && !issuesActive && hostSidebarViewId == null}
                onClick={() => selectSidebarView('trails')}
              >
                <Route size={14} aria-hidden />
                <span>{trailViewLabel}</span>
                {!sidebarScope.trail && <span style={{ fontWeight: 600, marginLeft: 4 }}>{trailCount}</span>}
              </SidebarViewOption>
              {hasFiles && (
                <SidebarViewOption
                  ariaLabel={`Files (${fileCount} files)`}
                  title="Show files"
                  active={filesActive && hostSidebarViewId == null}
                  onClick={() => selectSidebarView('files')}
                >
                  <Files size={14} aria-hidden />
                  <span>Files</span>
                  <span style={{ fontWeight: 600, marginLeft: 4 }}>{fileCount}</span>
                </SidebarViewOption>
              )}
              {hasIssues && (
                <SubsystemDiagnosticToggle
                  {...sidebarDiagnostic}
                  labelText="Issues"
                  segmented
                  active={issuesActive}
                  onToggle={() => selectSidebarView('issues')}
                />
              )}
            </div>
          {props.headerActions}
          {props.onShare && <ShareButton onClick={props.onShare} />}
        </header>
      )}
      <div ref={wrapRef} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {constructsOnly ? (
          <ConstructsCatalog
            components={props.components}
            onSelect={props.onSelect}
            title={props.title}
            hideSidebar={props.hideSidebar}
            description={props.description}
            notes={props.notes}
            descriptionOpen={props.descriptionOpen}
            onDescriptionOpenChange={props.onDescriptionOpenChange}
            diagnostic={props.diagnostic}
            sidebarExtra={props.onShare || props.headerActions ? <>{props.headerActions}{props.onShare && <ShareButton onClick={props.onShare} />}{props.sidebarExtra}</> : props.sidebarExtra}
            sidebarAfterDescription={props.sidebarAfterDescription}
            renderFileViewer={props.renderFileViewer}
            onFileSelect={props.onFileSelect}
            componentVerification={props.componentVerification}
            onInspectSymbol={props.onInspectSymbol}
          />
        ) : (
          <ReactFlowProvider>
            <Inner {...props} showIssues={issuesActive} filesActive={filesActive} containersActive={containersActive} measured={size}
              sidebarScope={sidebarScope} onSidebarTrailChange={setSidebarTrailId} hostSidebarViewId={hostSidebarViewId} />
          </ReactFlowProvider>
        )}
      </div>
    </div>
  );
}
