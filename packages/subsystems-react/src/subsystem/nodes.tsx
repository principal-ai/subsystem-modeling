/**
 * Subsystem component/group node + edge renderers.
 *
 * Lightweight, purpose-built for the subsystem component graph: a component
 * renders its name (kind-tagged, colored by package) plus its symbol/purpose.
 * Groups render as package containers. Clicking
 * a component calls `onSelect` (to open the entry point / file).
 */

import { createContext, useContext, useState, type ReactNode } from 'react';
import {
  Handle,
  Position,
  type Node,
  type NodeProps,
  type EdgeProps,
} from '@xyflow/react';
import { useTheme } from '@principal-ade/industry-theme';
import {
  edgeColor,
  edgeStrokeStyle,
  DEPRECATED_COLOR,
  deprecatedBadgeColor,
  deprecatedBadgeLabel,
  constructBadgeColor,
  constructBadgeLabel,
  rightBadgeLabel,
  rightBadgeColor,
  storageBadgeLabel,
  storageBadgeColor,
  deriveNameFromSymbol,
  nodeMinWidthForBadges,
  MODULE_BADGE_INSET,
  moduleBadgeLabel,
  moduleBadgeHoverLabel,
  moduleBadgeWidth,
  packageColor,
  HOST_PROPOSAL_COLOR,
  FOLDER_FRAME_COLOR,
  isFolderFrame,
  isCardFrame,
  type SubsystemGraphNodeData,
  type SubsystemGroupNodeData,
  type SubsystemGraphEdge,
  type SubsystemNodeIssue,
} from './model';
import { componentColor } from '../pierre/constructColors';
import { resolvePierreSyntaxThemeName } from '../pierre/pierreSyntaxTheme';
import { ISSUE_KIND_ICON, ISSUE_RUNG_ICON } from './IssueList';
import {
  CARD_GAP,
  CARD_PAD_X,
  CARD_PAD_Y,
  ContainerCardHeader,
  NODE_H,
  NODE_W,
  TOGGLE_INSET,
  TOGGLE_SIZE,
} from './containerCard';
import { MORPH_MS } from './graphMorph';
import { technologyBrand } from './techIcons';
import { AppWindow, Component, Database, Maximize2, Minimize2, Package, Search, WandSparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export const CONSTRUCT_LABEL: Record<string, string> = {
  class: 'class',
  function: 'function',
  method: 'method',
  interface: 'interface',
  type_alias: 'type alias',
  enum: 'enum',
  store: 'store',
  external: 'external',
  custom_entity: 'entity',
};

/** Insert zero-width spaces at identifier word boundaries so long names wrap
 *  on naming conventions (snake_case `foo_`|`bar`, camelCase `foo`|`Bar`,
 *  PascalCase `Foo`|`Bar`, acronym `ABC`|`Def`) instead of mid-character. */
function breakWords(s: string): string {
  const zwsp = '\u200b';
  return s
    // camelCase: lower/digit → Upper  (and the boundary before it holds)
    .replace(/([a-z0-9])([A-Z])/g, `$1${zwsp}$2`)
    // acronym → word: `ABC`|`Def` (two Uppercase then a lowercase)
    .replace(/([A-Z])([A-Z][a-z])/g, `$1${zwsp}$2`)
    // separators: break after `_`, `-`, `.`
    .replace(/([_\-.])([^_\-.\u200b])/g, `$1${zwsp}$2`);
}

export interface SubsystemGraphCallbacks {
  /** Click a component — open its file/entry point. */
  onSelect?: (componentAlias: string) => void;
  /** Click an edge (or its label) — select the relationship. */
  onEdgeSelect?: (edgeId: string) => void;
  /** Hover a component (null on leave) — associates it with the file tree. */
  onHover?: (componentAlias: string | null) => void;
  /** Upper bound for node width; nodes grow with content up to this, then wrap. */
  maxNodeWidth?: number;
}

/**
 * Root callbacks carried through node data (injected by the graph component).
 * Kept as a module-scope fallback for the graph; standalone mounts (e.g. a
 * single node previewed outside the canvas) should scope their own callbacks
 * via `SubsystemCallbacksProvider` so they never hit the graph's handlers.
 */
export const SUBSYSTEM_CALLBACKS: SubsystemGraphCallbacks = {};

const SubsystemCallbacksContext = createContext<SubsystemGraphCallbacks | null>(
  null,
);

/**
 * Scope graph callbacks to a subtree. Wrap a standalone `SubsystemComponentNode`
 * in this (with `{}` to neutralize clicks/hover) so it doesn't dispatch into the
 * module-scope `SUBSYSTEM_CALLBACKS` owned by a mounted graph.
 */
export function SubsystemCallbacksProvider({
  value,
  children,
}: {
  value: SubsystemGraphCallbacks;
  children: ReactNode;
}) {
  return (
    <SubsystemCallbacksContext.Provider value={value}>
      {children}
    </SubsystemCallbacksContext.Provider>
  );
}

function useSubsystemCallbacks(): SubsystemGraphCallbacks {
  return useContext(SubsystemCallbacksContext) ?? SUBSYSTEM_CALLBACKS;
}

/**
 * The diagnostics overlay for a component node: the node's own border turns
 * dotted (see the node's `borderStyle`) and a severity-colored corner chip
 * carries the count. The chip's icon is the earliest-failing construct rung
 * (file → symbol → declaration → type → signature); a finding with no rung
 * (e.g. a C4 process gap) wears its kind icon instead — see
 * `SubsystemNodeIssue.kind`. The chip is purely additive and non-interactive;
 * the border stays construct-colored, so severity never has to compete with
 * the construct palette.
 */
function NodeIssueOverlay({ issue }: { issue: SubsystemNodeIssue }) {
  const { theme } = useTheme();
  const isError = issue.severity === 'error';
  const color = isError
    ? (theme.colors.error ?? '#e5534b')
    : (theme.colors.warning ?? '#d4a017');
  const Icon = issue.rung
    ? ISSUE_RUNG_ICON[issue.rung]
    : issue.kind
      ? (ISSUE_KIND_ICON[issue.kind] ?? Search)
      : Search;
  return (
    <IssueChip
      color={color}
      Icon={Icon}
      count={issue.count}
      anchor={{ right: -9, bottom: -8 }}
    />
  );
}

/**
 * The shared severity chip: a severity-colored ring around the finding's icon,
 * with a count when there is more than one. Component nodes and region frames
 * both anchor it overhanging the bottom-right corner — the issues convention.
 * `aria-hidden` and inert — the canvas badge never competes with the sidebar
 * card for the interaction.
 */
function IssueChip({
  color,
  Icon,
  count,
  anchor,
}: {
  color: string;
  Icon: LucideIcon;
  count: number;
  anchor: React.CSSProperties;
}) {
  const { theme } = useTheme();
  const badgeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  return (
    <div
      aria-hidden
      style={{
        position: 'absolute',
        zIndex: 2,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        minWidth: 22,
        padding: '3px 5px',
        borderRadius: 5,
        border: `2px solid ${color}`,
        background: badgeBg,
        color,
        fontFamily: theme.fonts.monospace,
        fontSize: theme.fontSizes[1],
        fontWeight: 700,
        lineHeight: 1.1,
        pointerEvents: 'none',
        ...anchor,
      }}
    >
      <Icon size={14} color={color} />
      {count > 1 ? <span>{count}</span> : null}
    </div>
  );
}

export function SubsystemComponentNode(props: NodeProps<Node<SubsystemGraphNodeData, 'subsystem-component'>>) {
  const { theme, mode } = useTheme();
  const callbacks = useSubsystemCallbacks();
  const { data, selected, width: nodeWidth, height: nodeHeight } = props;
  const c = data.component;
  const [hover, setHover] = useState(false);
  // Construct owns node color, derived from the active Pierre syntax theme —
  // the same palette the declaration panel and file drawer render with. Role
  // shows as the hover badge, not as color — for now; a role glyph/accent may
  // come later. A component-authored `color` override wins over the construct.
  const color = componentColor(c, resolvePierreSyntaxThemeName(mode));
  // Host-local proposals use the same warning color as the Trails panel. The
  // box keeps its construct badge, but its border/name/badge mark it as not yet
  // part of the portable model.
  const proposed = data.proposed === true;
  const proposalColor = HOST_PROPOSAL_COLOR;
  // Host-local working indicator: a static ring plus a compact icon on the
  // component the agent is currently working on.
  const working = data.working === true;
  const workingColor = theme.colors.accent ?? theme.colors.primary ?? '#a78bfa';
  // Host-local removal ghost: the box stays in its slot, dimmed and badged,
  // so the user can see what disappeared instead of only the surviving graph.
  const removed = data.removed === true;
  const removedColor = DEPRECATED_COLOR;
  // Left badge: framework brand (e.g. React cyan) when the label is a
  // framework stereotype; otherwise the same construct color as the border.
  const badgeColor = constructBadgeColor(c) ?? color;
  const configuredMax = callbacks.maxNodeWidth;
  const maxWidth = configuredMax ?? 300;
  // `symbol` is the source of truth; `name` is derived from it consistently.
  const displayName = deriveNameFromSymbol(c.symbol, c.construct, c.name, c.file, c.stereotype);
  // Top badges are absolutely positioned — widen the node so they nowrap
  // instead of wrapping, including when construct + role share the top.
  // Host-local badges must not feed back into geometry: proposal/working flags
  // are stamped after ELK has sized the frames and after the camera has fit
  // those rects. Growing the box here would overflow the container and leave
  // the newly proposed node clipped. They use stacked vertical slots instead.
  const badgeMinWidth = nodeMinWidthForBadges(c);
  const topRightLabel = rightBadgeLabel(c);
  const topRightColor = rightBadgeColor(c);
  // Store retention backing badge — memory/disk/db, beside role (orthogonal).
  const storageLabel = storageBadgeLabel(c);
  const storageColor = storageBadgeColor(c);
  // Deprecated badge — clickable, unlike every other badge here (they opt out
  // of pointer events so clicks fall through to the node). Clicking opens the
  // removal provenance, which is the whole reason the badge exists.
  const deprecatedLabel = deprecatedBadgeLabel(c);
  const deprecatedColor = deprecatedBadgeColor(c);
  const removal = c.removedIn;
  const [showRemoval, setShowRemoval] = useState(false);
  // Set while a file is open in the drawer: true → spotlight, false → dim,
  // absent (no file open) → neutral.
  const fileMatch = data.fileMatch as boolean | undefined;
  // Node fill lifts on hover as the clickability affordance; badges share it
  // so they read as tabs on the same surface rather than floating patches.
  const nodeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  const hoverBg =
    theme.colors.backgroundHover ?? theme.colors.backgroundTertiary ?? nodeBg;
  // Border: deprecated uses the slate accent (dotted, same family as issue)
  // since it means "not a live claim"; construct color stays on the left
  // badge. File-open spotlight still wins with primary.
  const borderColor = removed
    ? removedColor
    : proposed
      ? proposalColor
      : fileMatch
        ? theme.colors.primary
        : c.deprecated
          ? DEPRECATED_COLOR
          : color;
  // Selection is stamped into data by the graph component — React Flow's own
  // `selected` never updates because the node stops click propagation.
  const isSelected = selected || (data.isSelected as boolean | undefined) === true;
  // Externals are "outside" the system — square corners on the node + badges.
  const isExternal = c.construct === 'external';
  const nodeRadius = isExternal ? 0 : 8;
  const badgeRadius = isExternal ? 0 : 4;
  // The border thickens on selection / file-match. Absolutely-positioned
  // badges are laid out from the padding box (inside the border), so a raw
  // `top` / `left` would slide with the border. Anchor them to the border box
  // instead, offsetting by the border width. Side badges sit flush with the
  // node's left / right edge (`-borderW`); the top reference stays at -9.
  const borderW = proposed ? 3 : isSelected || fileMatch ? 4 : 2;
  const badgeTop = -9 - borderW;
  const badgeEdge = -borderW;
  // A node with diagnostics turns its border dotted — an "something's off"
  // signal. The border keeps its construct color; the severity rides on the
  // chip. Deprecated is also dotted, but slate rather than construct-colored:
  // "this claim was retired" is closer to a diagnostic than to a placeholder.
  const hasIssue = data.issue != null;
  // Deprecated is dotted like issue but slate rather than construct-colored:
  // "this claim was retired" is closer to a diagnostic than to a placeholder,
  // and verification skips deprecated nodes so the two never stack in practice.
  const borderStyle = removed
    ? 'dashed'
    : proposed
      ? 'dashed'
      : hasIssue
        ? 'dotted'
        : c.deprecated
          ? 'dotted'
          : 'solid';

  return (
    <div
      onMouseEnter={() => {
        setHover(true);
        callbacks.onHover?.(c.alias);
      }}
      onMouseLeave={() => {
        setHover(false);
        callbacks.onHover?.(null);
      }}
      onClick={(e) => {
        e.stopPropagation();
        callbacks.onSelect?.(c.alias);
      }}
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        boxSizing: 'border-box',
        width: nodeWidth,
        height: nodeHeight,
        minWidth: badgeMinWidth,
        maxWidth,
        padding: '6px 10px',
        borderRadius: nodeRadius,
        background: hover ? hoverBg : nodeBg,
        // Selected / file-matched nodes get a thicker border. Proposed nodes
        // use a dashed goldenrod border, issue nodes a dotted construct-colored
        // one; the left construct badge keeps construct color either way.
        border: `${borderW}px ${borderStyle} ${borderColor}`,
        boxShadow: working
          ? `0 0 0 3px ${workingColor}55, 0 0 18px ${workingColor}44`
          : fileMatch
            ? `0 1px 4px rgba(0,0,0,0.25), 0 0 12px ${theme.colors.primary}55`
            : '0 1px 4px rgba(0,0,0,0.25)',
        opacity: removed
          ? 0.45
          : working || (fileMatch !== false && data.dimmed !== true)
            ? 1
            : 0.18,
        transition: 'opacity 150ms ease, background-color 120ms ease',
        cursor: 'pointer',
        fontFamily: theme.fonts.body,
      }}
    >
      {/* Construct / stereotype badge — prefers framework stereotype so a
          React UI unit reads as "react · component" instead of "function".
          Persistent; pointer-events none so clicks pass through to the node.
          Framework badges use brand color; border stays construct-colored. */}
      <div
        style={{
          position: 'absolute',
          top: badgeTop,
          left: badgeEdge,
          zIndex: 1,
          fontFamily: theme.fonts.monospace,
          fontSize: theme.fontSizes[1],
          letterSpacing: 0.5,
          textTransform: 'uppercase',
          lineHeight: '17px',
          whiteSpace: 'nowrap',
          color: badgeColor,
          background: nodeBg,
          border: `2px solid ${badgeColor}`,
          borderRadius: badgeRadius,
          padding: '2px 8px',
        }}
      >
        {constructBadgeLabel(c)}
      </div>

      {/* Host-local removal flag. Same fixed, width-neutral slot as PROPOSED:
          the box stays measurable while the rest of the graph moves on. */}
      {removed && (
        <div
          aria-label="removed"
          style={{
            position: 'absolute',
            top: 18,
            right: badgeEdge,
            zIndex: 1,
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[1],
            letterSpacing: 0.5,
            textTransform: 'uppercase',
            lineHeight: '17px',
            whiteSpace: 'nowrap',
            color: removedColor,
            background: nodeBg,
            border: `2px solid ${removedColor}`,
            borderRadius: badgeRadius,
            padding: '2px 8px',
            pointerEvents: 'none',
          }}
        >
          removed
        </div>
      )}

      {/* Host-local proposal flag — mirrors the proposal colour used by the
          Trails panel, so a box awaiting confirmation reads as uncommitted.
          It sits in the first right-hand slot below the persistent top badge:
          host-local flags never change the node's measured width, or the
          camera would frame the pre-proposal rect and clip the box. */}
      {proposed && (
        <div
          style={{
            position: 'absolute',
            top: 18,
            right: badgeEdge,
            zIndex: 1,
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[1],
            letterSpacing: 0.5,
            textTransform: 'uppercase',
            lineHeight: '17px',
            whiteSpace: 'nowrap',
            color: proposalColor,
            background: nodeBg,
            border: `2px solid ${proposalColor}`,
            borderRadius: badgeRadius,
            padding: '2px 8px',
            pointerEvents: 'none',
          }}
        >
          proposed
        </div>
      )}

      {/* Host-local working icon. Sits astride the top-right corner, mirroring
          the construct badge on the left, so it reads as a node-level state.
          An icon instead of a word keeps the marker compact and geometry-neutral;
          the label is exposed to assistive tech only. */}
      {working && (
        <div
          aria-label="working"
          title="working"
          style={{
            position: 'absolute',
            top: badgeTop,
            right: badgeEdge,
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 24,
            height: 24,
            color: workingColor,
            background: nodeBg,
            border: `1px solid ${workingColor}66`,
            borderRadius: badgeRadius,
            pointerEvents: 'none',
          }}
        >
          <WandSparkles
            className="agent-working-icon"
            size={14}
            strokeWidth={2}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Secondary badge cluster — the role badge, with store storage
          (retention backing) beside it since it is orthogonal to topology.
          Persistent; pointer-events pass through.
          Sits astride the bottom edge, centered (mirroring the top construct
          badge's straddle), so the top edge stays free for the construct tag. */}
      {(topRightLabel != null || storageLabel != null || deprecatedLabel != null) && (
        <div
          style={{
            position: 'absolute',
            bottom: badgeTop,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1,
            display: 'flex',
            gap: 6,
            whiteSpace: 'nowrap',
          }}
        >
          {storageLabel != null && storageColor != null && (
            <span
              style={{
                fontFamily: theme.fonts.monospace,
                fontSize: theme.fontSizes[1],
                letterSpacing: 0.5,
                textTransform: 'uppercase',
                lineHeight: '17px',
                color: storageColor,
                background: nodeBg,
                border: `2px solid ${storageColor}`,
                borderRadius: badgeRadius,
                padding: '2px 8px',
              }}
            >
              {storageLabel}
            </span>
          )}
          {topRightLabel != null && topRightColor != null && (
            <span
              style={{
                fontFamily: theme.fonts.monospace,
                fontSize: theme.fontSizes[1],
                letterSpacing: 0.5,
                textTransform: 'uppercase',
                lineHeight: '17px',
                color: topRightColor,
                background: nodeBg,
                border: `2px solid ${topRightColor}`,
                borderRadius: badgeRadius,
                padding: '2px 8px',
              }}
            >
              {topRightLabel}
            </span>
          )}
          {deprecatedLabel != null && deprecatedColor != null && (
            // Its own click target: stops propagation so opening the provenance
            // doesn't also select the node, and toggles a popover rather than
            // leaning on a title tooltip (which truncates the commit subject).
            <span
              role="button"
              tabIndex={0}
              aria-expanded={showRemoval}
              aria-label={
                removal
                  ? `Deprecated — removed in ${removal.commit}. Show removal details.`
                  : 'Deprecated — show removal details.'
              }
              onClick={(e) => {
                e.stopPropagation();
                setShowRemoval((v) => !v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  e.preventDefault();
                  setShowRemoval((v) => !v);
                }
              }}
              style={{
                position: 'relative',
                fontFamily: theme.fonts.monospace,
                fontSize: theme.fontSizes[1],
                letterSpacing: 0.5,
                textTransform: 'uppercase',
                lineHeight: '17px',
                color: deprecatedColor,
                background: nodeBg,
                border: `2px solid ${deprecatedColor}`,
                borderRadius: badgeRadius,
                padding: '2px 8px',
                cursor: 'pointer',
              }}
            >
              {deprecatedLabel}
            </span>
          )}
        </div>
      )}

      {/* Removal provenance popover — anchored above the deprecated badge, so it
          opens away from the node body and stays inside the canvas. */}
      {showRemoval && deprecatedLabel != null && (
        <div
          role="dialog"
          aria-label="Removal provenance"
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            bottom: '100%',
            left: '50%',
            transform: 'translateX(-50%)',
            marginBottom: 6,
            zIndex: 20,
            width: 260,
            padding: '8px 10px',
            borderRadius: 6,
            background: nodeBg,
            border: `1px solid ${DEPRECATED_COLOR}`,
            boxShadow: '0 6px 20px rgba(0,0,0,0.35)',
            fontFamily: theme.fonts.body,
            fontSize: theme.fontSizes[1],
            color: theme.colors.text,
            textAlign: 'left',
            whiteSpace: 'normal',
            cursor: 'default',
          }}
        >
          <div
            style={{
              fontWeight: 600,
              marginBottom: 4,
              color: DEPRECATED_COLOR,
            }}
          >
            Deprecated
          </div>
          {removal ? (
            <>
              <div style={{ fontFamily: theme.fonts.monospace, marginBottom: 4 }}>
                removed in {removal.commit}
              </div>
              {removal.reason && (
                <div style={{ color: theme.colors.textSecondary }}>{removal.reason}</div>
              )}
            </>
          ) : (
            <div style={{ color: theme.colors.textSecondary }}>
              This claim's source was removed upstream.
            </div>
          )}
        </div>
      )}

      {/* Purpose is no longer shown as a hover tooltip below the node — it
          lives in the declaration panel and the graphify detail payload. */}

      <div
        style={{
          fontSize: theme.fontSizes[2],
          fontWeight: 600,
          color: proposed ? proposalColor : theme.colors.text,
          textDecoration: removed ? 'line-through' : undefined,
          lineHeight: 1.2,
          textAlign: 'center',
          // Let long names wrap within the node's capped width (instead of
          // truncating), but cap each line so the node doesn't grow unbounded.
          whiteSpace: 'normal',
          overflowWrap: 'anywhere',
          maxWidth: '100%',
          fontFamily: theme.fonts.body,
        }}
      >
        {breakWords(displayName)}
      </div>

      {/* Hide the identity line when the symbol is just the title without its
          decoration (`()` or ` {}`) — only show it when it adds information
          (e.g. the dotted host on methods, or a different code identity). */}
      {c.symbol &&
        c.symbol !==
          displayName
            .replace(/ ?\{\}$/, '')
            .replace(/\(\)$/, '') && (
        <div
          style={{
            fontSize: theme.fontSizes[0],
            fontFamily: theme.fonts.monospace,
            color: proposed ? proposalColor : color,
            textDecoration: removed ? 'line-through' : undefined,
            marginTop: 1,
            textAlign: 'center',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            maxWidth: '100%',
          }}
          title={c.symbol}
        >
          {c.symbol}
        </div>
      )}

      {data.issue && <NodeIssueOverlay issue={data.issue} />}

      <Handle type="target" position={Position.Left} style={{ opacity: 0 }} />
      <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
    </div>
  );
}

/**
 * Boundary frame — a React Flow parent node for a process, package or module
 * region. Members render inside via `parentId`; this draws the container only
 * (no handles, no selection).
 *
 * Two chromes. A process or package is a container in the C4 sense, so it draws
 * as a container *card*: filled body, and the same header a `C4NodeCard` wears —
 * label, kind glyph, technology row, member count. A module or directory is a
 * code folder, not a container, so it keeps the bare dashed frame with a
 * collapsible path badge.
 */
export function SubsystemGroupNode(props: NodeProps<Node<SubsystemGroupNodeData, 'subsystem-group'>>) {
  const region = props.data.region;
  if (!region) return null;
  return isCardFrame(region) ? <CardFrame {...props} /> : <BadgeFrame {...props} />;
}

/**
 * The container-card chrome for a process / package frame.
 *
 * Colour follows the technology when we hold its mark (the C4 card's rule), so a
 * Bun process and a React renderer read apart at a glance; a region with no known
 * technology keeps the per-key hash, which is what keeps several unstated
 * processes distinguishable. Dash and radius keep the component graph's own
 * encoding: a process is a deployment unit (solid, slight radius), a package is
 * code organisation (dashed, rounded).
 */
function CardFrame(props: NodeProps<Node<SubsystemGroupNodeData, 'subsystem-group'>>) {
  const { theme } = useTheme();
  const { data, width, height, selected } = props as unknown as {
    data: SubsystemGroupNodeData;
    width?: number;
    height?: number;
    selected?: boolean;
  };
  const region = data.region;
  const brand = technologyBrand(region.technology);
  // Explicit host override wins; then the technology's brand hue; then the hash.
  const color = data.color ?? brand?.color ?? packageColor(region.key);
  const dimmed = data.dimmed === true;
  const hidden = (data as { hidden?: boolean }).hidden === true;
  const collapsed = data.collapsed === true;
  const isPackage = region.kind === 'package' || region.chrome === 'package';
  const frameStyle = !isPackage || selected ? 'solid' : 'dashed';
  const frameRadius = isPackage ? 12 : 4;
  const containerKind = region.containerKind ?? 'application';
  const Icon = isPackage ? Package : containerKind === 'data-store' ? Database : AppWindow;
  // The technology row falls back to the kind so it is never blank — the same
  // fallback the C4 card uses.
  const topLabel = region.technology ?? (isPackage ? 'package' : containerKind);
  const ToggleIcon = collapsed ? Maximize2 : Minimize2;

  return (
    <div
      title={region.description}
      style={{
        position: 'relative',
        width: width ?? (collapsed ? NODE_W : 400),
        height: height ?? (collapsed ? NODE_H : 300),
        boxSizing: 'border-box',
        borderRadius: frameRadius,
        border: `2px ${frameStyle} ${color}`,
        background: theme.colors.backgroundSecondary ?? theme.colors.background,
        boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
        opacity: hidden ? 0 : dimmed ? 0.35 : 1,
        // React Flow snaps the wrapper to the new size; this box eases between
        // the open frame and the closed card so the toggle reads as a grow /
        // shrink rather than a swap.
        transition: `opacity 150ms ease, width ${MORPH_MS}ms ease, height ${MORPH_MS}ms ease`,
        pointerEvents: 'none',
        fontFamily: theme.fonts.body,
      }}
    >
      {/* The header sits in the band ELK reserved above the members
          (`OPEN_HEADER_PAD`), inset by the card's own padding. */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: CARD_GAP,
          padding: `${CARD_PAD_Y}px ${CARD_PAD_X}px`,
          boxSizing: 'border-box',
        }}
      >
        <ContainerCardHeader
          label={region.label}
          Icon={Icon}
          iconLabel={isPackage ? 'package' : containerKind}
          color={color}
          topLabel={topLabel}
          brand={brand}
          hasTechRow
          count={{ value: region.memberAliases.length, Icon: Component }}
        />
      </div>
      {data.onToggleCollapse && (
        <button
          type="button"
          className="nodrag nopan"
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleCollapse?.();
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          aria-label={collapsed ? 'Show members' : 'Hide members'}
          aria-pressed={collapsed}
          style={{
            position: 'absolute',
            right: TOGGLE_INSET,
            bottom: TOGGLE_INSET,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: TOGGLE_SIZE,
            height: TOGGLE_SIZE,
            padding: 0,
            borderRadius: 4,
            border: `1px solid ${color}`,
            background: theme.colors.backgroundSecondary ?? theme.colors.background,
            color,
            cursor: 'pointer',
            lineHeight: 1,
            pointerEvents: 'auto',
          }}
        >
          <ToggleIcon size={13} strokeWidth={2.25} />
        </button>
      )}
      {data.issue && ISSUE_KIND_ICON[data.issue.kind] && (
        <IssueChip
          color={
            data.issue.severity === 'error'
              ? (theme.colors.error ?? '#e5534b')
              : (theme.colors.warning ?? '#d4a017')
          }
          Icon={ISSUE_KIND_ICON[data.issue.kind]!}
          count={data.issue.count}
          anchor={{ right: -9, bottom: -8 }}
        />
      )}
      {/* A closed card is an edge endpoint: the lines its members carried roll
          up onto it, and React Flow needs a handle on each end to draw them. */}
      {collapsed && (
        <>
          <Handle type="target" position={Position.Left} style={{ opacity: 0 }} />
          <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
        </>
      )}
    </div>
  );
}
/**
 * The bare-frame chrome for a module / directory region: dashed border,
 * transparent body, and a path badge astride the top edge that collapses a long
 * path to `first/…/last` and expands on click.
 */
function BadgeFrame(props: NodeProps<Node<SubsystemGroupNodeData, 'subsystem-group'>>) {
  const { theme } = useTheme();
  const { data, width, height, selected } = props as unknown as {
    data: SubsystemGroupNodeData;
    width?: number;
    height?: number;
    selected?: boolean;
  };
  const region = data.region;
  // Explicit host override wins over the derived frame color. Folder frames
  // (directory, or a module whose key names a folder) share one neutral hue;
  // everything else hashes per key.
  const color =
    data.color ?? (isFolderFrame(region) ? FOLDER_FRAME_COLOR : packageColor(region.key));
  const dimmed = data.dimmed === true;
  const hidden = (data as { hidden?: boolean }).hidden === true;
  // Label is the region identity alone (the path). Kind is carried by the
  // frame chrome — don't prefix `module ·` or the path reads twice.
  const label = region.label;
  const [expandedLabel, setExpandedLabel] = useState<string | null>(null);
  const expanded = expandedLabel === label;
  const availableBadgeWidth = Math.max(0, (width ?? 400) - MODULE_BADGE_INSET * 2 - 4);
  const collapsedLabel = moduleBadgeLabel(label, availableBadgeWidth);
  // A module badge is collapsible while something collapsed, and stays
  // togglable while expanded (so the full path can collapse back).
  const canToggle = expanded || collapsedLabel !== label;
  // Hover affords clickability by revealing more of the path — the badge
  // widens to fit real text (never stretched), hinting before the click.
  const [hover, setHover] = useState(false);
  const hoveredLabel = canToggle ? moduleBadgeHoverLabel(label, availableBadgeWidth) : label;
  const badgeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  // Code folders stay dashed until selected; the body is transparent so nested
  // frames don't stack washes.
  const frameStyle = selected ? 'solid' : 'dashed';

  return (
    <div
      style={{
        position: 'relative',
        width: width ?? 400,
        height: height ?? 300,
        boxSizing: 'border-box',
        borderRadius: 12,
        border: `2px ${frameStyle} ${color}`,
        background: 'transparent',
        opacity: hidden ? 0 : dimmed ? 0.35 : 1,
        transition: 'opacity 150ms ease',
        pointerEvents: 'none',
      }}
    >
      <div
        className="nodrag nopan"
        role={canToggle ? 'button' : undefined}
        tabIndex={canToggle && !hidden ? 0 : undefined}
        aria-expanded={canToggle ? expanded : undefined}
        aria-label={canToggle ? `${expanded ? 'Collapse' : 'Expand'} module path: ${label}` : undefined}
        onMouseEnter={canToggle ? () => setHover(true) : undefined}
        onMouseLeave={canToggle ? () => setHover(false) : undefined}
        onClick={canToggle ? (event) => {
          event.stopPropagation();
          setExpandedLabel(expanded ? null : label);
        } : undefined}
        onKeyDown={canToggle ? (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.stopPropagation();
            setExpandedLabel(expanded ? null : label);
          } else if (event.key === 'Escape' && expanded) {
            event.stopPropagation();
            setExpandedLabel(null);
          }
        } : undefined}
        style={{
          position: 'absolute',
          // Centred astride the top edge like component badges. Always set
          // left/transform explicitly — React Flow reuses group DOM nodes and
          // `undefined` does not clear a prior value.
          top: 0,
          left: 12,
          transform: 'translateY(-50%)',
          zIndex: canToggle ? 10 : undefined,
          // Width is explicit while collapsible so hover-reveal of more path
          // text animates; the cap keeps both states inside the frame.
          width:
            canToggle && !expanded
              ? hover
                ? Math.min(availableBadgeWidth, moduleBadgeWidth(hoveredLabel))
                : Math.min(availableBadgeWidth, moduleBadgeWidth(collapsedLabel))
              : undefined,
          transition: 'width 140ms ease, box-shadow 120ms ease',
          cursor: canToggle ? 'pointer' : undefined,
          // The trailing halo squares the rounded corners back off in the fill
          // colour, so an edge crossing a corner can't show through the notch.
          boxShadow: `${canToggle && hover ? `0 2px 10px ${color}55, ` : ''}0 0 0 1.5px ${badgeBg}`,
          fontFamily: theme.fonts.monospace,
          fontSize: theme.fontSizes[3],
          fontWeight: 700,
          letterSpacing: 0.6,
          color,
          background: badgeBg,
          border: `2px solid ${color}`,
          borderRadius: 4,
          padding: '3px 9px',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          boxSizing: 'border-box',
          pointerEvents: hidden ? 'none' : 'auto',
          // Cap the collapsed badge at the frame's inner width so it never
          // spills past the module — it gets the `…`/click-to-expand treatment
          // instead. Expanding lifts the cap so the full path grows the badge
          // past the frame's edge.
          maxWidth: expanded ? undefined : availableBadgeWidth,
        }}
      >
        {canToggle ? (
          <span style={{ whiteSpace: 'nowrap' }}>
            {expanded ? label : hover ? hoveredLabel : collapsedLabel}
          </span>
        ) : (
          label
        )}
      </div>
      {/* Boundary diagnostics badge — overhanging the bottom-right corner, the
          same anchor component chips wear. */}
      {data.issue && ISSUE_KIND_ICON[data.issue.kind] && (
        <IssueChip
          color={
            data.issue.severity === 'error'
              ? (theme.colors.error ?? '#e5534b')
              : (theme.colors.warning ?? '#d4a017')
          }
          Icon={ISSUE_KIND_ICON[data.issue.kind]!}
          count={data.issue.count}
          anchor={{ right: -9, bottom: -8 }}
        />
      )}
    </div>
  );
}
/** `#rrggbb` + alpha → `#rrggbbaa`. Used to dim a stroke/marker by color so
 *  each opacity gets its own SVG marker id — path `opacity` leaks across every
 *  edge that shares a `url(#marker)` (the focused edge's arrowhead dims). */
export function hexWithAlpha(hex: string, alpha: number): string {
  const raw = hex.replace('#', '');
  const full = raw.length === 3 ? [...raw].map((c) => c + c).join('') : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return hex;
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${full}${a}`;
}

/**
 * File-open spotlight flag for a node. `true` = lives in the open file,
 * `false` = dim, `undefined` = render neutrally.
 *
 * Focused-edge endpoints stay neutral when they don't live in the open file
 * (the target of a focused edge must not dim with the rest).
 */
export function fileMatchForNode(
  nodeFile: string | undefined,
  openFile: string | null,
  isFocusEndpoint: boolean,
): boolean | undefined {
  if (!openFile) return undefined;
  if (nodeFile === openFile) return true;
  if (isFocusEndpoint) return undefined;
  return false;
}

/**
 * Hide / dim a node or edge while flows are open.
 * - not in any opened flow → hidden
 * - in an opened flow, but not the selected flow/step → dimmed
 * - in the selected flow or step (or opened with nothing selected) → full
 */
export function flowElementVisibility(opts: {
  inOpened: boolean;
  inSelected: boolean;
  anyOpened: boolean;
  anySelected: boolean;
}): { hidden: boolean; dimmed: boolean } {
  const { inOpened, inSelected, anyOpened, anySelected } = opts;
  if (!anyOpened && !anySelected) return { hidden: false, dimmed: false };
  if (!inOpened && !inSelected) return { hidden: true, dimmed: false };
  if (anySelected && !inSelected) return { hidden: false, dimmed: true };
  return { hidden: false, dimmed: false };
}

/**
 * Hide / dim a canvas node (or a boundary frame, via its members) while
 * trails are open, focused, or hovered.
 *
 * Two signals sit on top of `flowElementVisibility`:
 *
 * - Hiding is the *opened-flow* gate only. With nothing expanded there is no
 *   opened set to be outside of, so hover / autoplay must never hide — a
 *   sidebar-less embed dims, it doesn't filter.
 * - Dimming follows the *spotlight* (hover preview, focused step, or focused
 *   issue), not the opened set: a node in the spotlight is never dimmed, and
 *   every node outside it is.
 *
 * The order matters. Feeding the raw `vis.hidden` into `dimmed` reads a
 * spotlight member as "outside every opened flow" and dims it along with the
 * rest of the graph — the whole-canvas dim on hover. Collapse the hidden
 * verdict first, then dim.
 */
export function flowNodeVisibility(opts: {
  inOpened: boolean;
  inSelected: boolean;
  /** Member of the dim source: hover preview ∪ focused step ∪ focused issue. */
  inSpotlight: boolean;
  anyOpened: boolean;
  anySelected: boolean;
  anySpotlight: boolean;
}): { hidden: boolean; dimmed: boolean } {
  const vis = flowElementVisibility({
    inOpened: opts.inOpened,
    inSelected: opts.inSelected,
    anyOpened: opts.anyOpened,
    anySelected: opts.anySelected,
  });
  const hidden = opts.anyOpened ? vis.hidden : false;
  const dimmed = opts.anySpotlight ? hidden || !opts.inSpotlight : vis.dimmed;
  return { hidden, dimmed };
}

export const EDGE_DIM_ALPHA = 0.15;

/** Subsystem edge — SVG path only. The mechanism label is rendered as an
 *  absolutely-positioned HTML overlay OUTSIDE the ReactFlow tree (by the
 *  parent Inner component) so it sits above the pane and receives pointer
 *  events. */
export function SubsystemEdge({
  data,
  markerEnd,
}: EdgeProps<SubsystemGraphEdge>) {
  const path = data?.elkPath ?? '';
  const mechanism = data?.mechanism ?? 'uses';
  // Color + dash resolve from provenance: subsystem mechanisms use the
  // MECHANISM_* tables, graphify-native relations use the separate
  // GRAPHIFY_RELATION_* palette (see edgeColor / edgeStrokeStyle).
  const edgeRef = { mechanism, provenance: data?.provenance };
  const ghost = data?.ghost === true;
  const proposed = data?.proposed === true;
  const color = proposed
    ? HOST_PROPOSAL_COLOR
    : edgeColor(edgeRef);
  // Dash style encodes provenance (graphify) and relationship kind (dashed =
  // inverted-control or observational: hierarchy, registration, watches).
  // Host-local proposal/previous-state edges are dashed too.
  const isDashed = proposed || ghost || edgeStrokeStyle(edgeRef) === 'dashed';
  const dimmed = data?.dimmed === true;
  // Dim the stroke by color, never via path `opacity`. SVG markers are shared
  // by id; opacity on the referencing path paints every arrowhead that uses
  // the same marker — including the focused edge's target.
  const stroke = proposed
    ? color
    : ghost
      ? hexWithAlpha(color, 0.45)
      : dimmed
        ? hexWithAlpha(color, EDGE_DIM_ALPHA)
        : color;

  return (
    <>
      {/* Invisible wide interaction path — React Flow's pane uses this for
          hit-testing onEdgeClick. Must be pointer-events:stroke so the pane
          delegates the click to onEdgeClick. */}
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        className="react-flow__edge-interaction"
      />
      {/* Visible edge line — pointer-events:none so it never intercepts the
          HTML label overlay rendered by the parent component. */}
      <path
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth={ghost || proposed ? 1 : 1.5}
        strokeDasharray={isDashed ? '6 4' : undefined}
        markerEnd={markerEnd}
        style={{ pointerEvents: 'none' }}
      />
    </>
  );
}

