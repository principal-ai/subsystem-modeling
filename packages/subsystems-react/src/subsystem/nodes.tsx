/**
 * Subsystem component/group node + edge renderers.
 *
 * Lightweight, purpose-built for the subsystem component graph: a component
 * renders a primary construct icon + label above its name, with secondary
 * role/storage/deprecation badges inside, under the title, and host-local state markers at the
 * corners. Groups render as package containers. Clicking a component calls
 * `onSelect` (to open the entry point / file).
 */

import { proposalAction, type SubsystemProposalAction } from "@principal-ai/subsystems-core";
import {
  createContext,
  useContext,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Handle,
  Position,
  type Node,
  type NodeProps,
  type EdgeProps,
} from "@xyflow/react";
import { useTheme } from "@principal-ade/industry-theme";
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
  PRIMARY_OPEN_BUTTON_SIZE,
  showsIdentityLine,
  SECONDARY_BADGE_HEIGHT,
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
} from "./model";
import { componentColor } from "../pierre/constructColors";
import { resolvePierreSyntaxThemeName } from "../pierre/pierreSyntaxTheme";
import { ISSUE_KIND_ICON } from "./IssueList";
import {
  CARD_GAP,
  CARD_PAD_X,
  CARD_PAD_Y,
  ContainerCardHeader,
  NODE_H,
  NODE_W,
  TOGGLE_INSET,
  TOGGLE_SIZE,
} from "./containerCard";
import { MORPH_MS } from "./graphMorph";
import {
  proposalActionColor,
  Tilde,
  trailChangeColor,
  type TrailChange,
} from "./TrailIcon";
import { TechMark, providerBrand, technologyBrand } from "./techIcons";
import { externalResourceView } from "./externalResource";
import { safeExternalUrl } from "./c4Deployment";
import {
  DEPRECATED_ICON,
  ROLE_ICON,
  STORAGE_ICON,
  iconForComponent,
} from "./nodeIconography";
import {
  AppWindow,
  Component,
  Database,
  ExternalLink,
  Maximize2,
  Minimize2,
  Minus,
  Package,
  Pencil,
  Plus,
  TriangleAlert,
  WandSparkles,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export const CONSTRUCT_LABEL: Record<string, string> = {
  class: "class",
  function: "function",
  method: "method",
  interface: "interface",
  type_alias: "type alias",
  enum: "enum",
  store: "store",
  external: "external",
  custom_entity: "entity",
};

/** Insert zero-width spaces at identifier word boundaries so long names wrap
 *  on naming conventions (snake_case `foo_`|`bar`, camelCase `foo`|`Bar`,
 *  PascalCase `Foo`|`Bar`, acronym `ABC`|`Def`) instead of mid-character. */
function breakWords(s: string): string {
  const zwsp = "\u200b";
  return (
    s
      // camelCase: lower/digit → Upper  (and the boundary before it holds)
      .replace(/([a-z0-9])([A-Z])/g, `$1${zwsp}$2`)
      // acronym → word: `ABC`|`Def` (two Uppercase then a lowercase)
      .replace(/([A-Z])([A-Z][a-z])/g, `$1${zwsp}$2`)
      // separators: break after `_`, `-`, `.`
      .replace(/([_\-.])([^_\-.\u200b])/g, `$1${zwsp}$2`)
  );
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
  /**
   * Open a resource's page outside the app. The node never navigates itself —
   * a desktop host opens the system browser, a web host a new tab. Without it
   * the open button is not drawn.
   */
  onOpenExternal?: (request: SubsystemOpenExternalRequest) => void;
}

/** What the host is told when a reader opens an external's resource. */
export interface SubsystemOpenExternalRequest {
  /** An http(s) URL. */
  url: string;
  /** What the page is, e.g. `Public page`. */
  label: string;
  /** The component the button was on. */
  componentAlias: string;
  resourceKey: string;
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

/** A compact host-local state marker, anchored over a node corner. */
function NodeStateMarker({
  label,
  color,
  Icon,
  anchor,
  count,
}: {
  label: string;
  color: string;
  Icon: LucideIcon;
  anchor: "top-right" | "top-left" | "bottom-right";
  count?: number;
}) {
  const { theme } = useTheme();
  const nodeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  const showCount = (count ?? 0) > 1;
  return (
    <div
      title={label}
      aria-label={showCount ? `${label}: ${count}` : label}
      style={{
        position: "absolute",
        zIndex: 2,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: showCount ? 4 : 0,
        width: showCount ? undefined : 26,
        minWidth: 26,
        height: 26,
        boxSizing: "border-box",
        padding: showCount ? "0 5px" : 0,
        border: `2px solid ${color}`,
        borderRadius: 5,
        background: nodeBg,
        color,
        fontFamily: theme.fonts.monospace,
        fontSize: theme.fontSizes[1],
        fontWeight: 700,
        lineHeight: 1.1,
        pointerEvents: "none",
        ...(anchor === "top-right"
          ? { top: -10, right: -8 }
          : anchor === "top-left"
            ? { top: -10, left: -8 }
            : { bottom: -8, right: -8 }),
      }}
    >
      <Icon
        className={label === "working" ? "agent-working-icon" : undefined}
        size={14}
        strokeWidth={2}
        aria-hidden="true"
      />
      {showCount ? <span>{count}</span> : null}
    </div>
  );
}

/** The proposal badge per action: its wording and glyph. Colour comes from
 *  `proposalActionColor`. */
const PROPOSAL_BADGE: Record<
  SubsystemProposalAction,
  { label: string; Icon: LucideIcon }
> = {
  add: { label: "proposed", Icon: Plus },
  change: { label: "proposed change", Icon: Pencil },
  remove: { label: "proposed removal", Icon: Minus },
};

const COMPONENT_CHANGE_LABEL: Record<TrailChange, string> = {
  added: "Added component",
  removed: "Removed component",
  changed: "Changed component",
};

/**
 * A component's change, as the same filled badge a trail carries — green + for added, red −
 * for removed, a yellow ~ for changed — at the node's scale. Anchored like the other state
 * markers, so it moves to the top-left while the working marker holds the top-right.
 */
function NodeChangeMarker({
  change,
  anchor,
}: {
  change: TrailChange;
  anchor: "top-right" | "top-left";
}) {
  const { theme } = useTheme();
  const tone = trailChangeColor(theme, change);
  const ring = theme.colors.backgroundSecondary ?? theme.colors.background;
  const label = COMPONENT_CHANGE_LABEL[change];
  return (
    <div
      title={label}
      aria-label={label}
      style={{
        position: "absolute",
        zIndex: 2,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 22,
        height: 22,
        borderRadius: "50%",
        background: tone,
        color: ring,
        boxShadow: `0 0 0 2px ${ring}`,
        pointerEvents: "none",
        top: -10,
        ...(anchor === "top-right" ? { right: -8 } : { left: -8 }),
      }}
    >
      {change === "added" ? (
        <Plus size={14} strokeWidth={3.5} aria-hidden="true" />
      ) : change === "removed" ? (
        <Minus size={14} strokeWidth={3.5} aria-hidden="true" />
      ) : (
        <Tilde size={14} strokeWidth={3.5} />
      )}
    </div>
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
        position: "absolute",
        zIndex: 2,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        minWidth: 22,
        padding: "3px 5px",
        borderRadius: 5,
        border: `2px solid ${color}`,
        background: badgeBg,
        color,
        fontFamily: theme.fonts.monospace,
        fontSize: theme.fontSizes[1],
        fontWeight: 700,
        lineHeight: 1.1,
        pointerEvents: "none",
        ...anchor,
      }}
    >
      <Icon size={14} color={color} />
      {count > 1 ? <span>{count}</span> : null}
    </div>
  );
}

export function SubsystemComponentNode(
  props: NodeProps<Node<SubsystemGraphNodeData, "subsystem-component">>,
) {
  const { theme, mode } = useTheme();
  const callbacks = useSubsystemCallbacks();
  const { data, selected, width: nodeWidth, height: nodeHeight } = props;
  const c = data.component;
  const [hover, setHover] = useState(false);
  // Construct owns node color, derived from the active Pierre syntax theme —
  // the same palette the declaration panel and file drawer render with. A
  // component-authored `color` override wins over the construct.
  const color = componentColor(c, resolvePierreSyntaxThemeName(mode));
  // What a proposal would do to this component: named by the host, read from
  // the model's `status`, or — for a host that only says "proposed" — an add.
  const proposal: SubsystemProposalAction | undefined =
    data.proposal ?? proposalAction(c) ?? (data.proposed === true ? "add" : undefined);
  // Only an addition is not there yet. A change or a removal is drawn on the
  // built node, so its border stays solid.
  const unbuilt = proposal === "add";
  const working = data.working === true;
  const workingColor = theme.colors.accent ?? theme.colors.primary ?? "#a78bfa";
  const removed = data.removed === true;
  const removedColor = DEPRECATED_COLOR;
  // The host's explicit change wins; the older flags read as added / removed.
  const change: TrailChange | undefined =
    data.change ?? (removed ? "removed" : undefined);
  const issue = data.issue;
  const issueColor =
    issue?.severity === "error"
      ? (theme.colors.error ?? "#e5534b")
      : (theme.colors.warning ?? "#d4a017");
  // Primary identity: framework stereotypes may override the construct glyph
  // with an official technology mark; custom entities use their authored kind.
  const PrimaryIcon = iconForComponent(c);
  // An external that names a resource wears its provider's mark, when we hold
  // one, and offers the resource's first page.
  const resourceView = externalResourceView(c);
  const primaryBrand = resourceView
    ? providerBrand(resourceView.resource.provider)
    : c.framework && c.stereotype
      ? technologyBrand(c.framework)
      : undefined;
  const openLink = resourceView?.links[0];
  const openUrl = callbacks.onOpenExternal ? safeExternalUrl(openLink?.url) : undefined;
  const primaryLabel = constructBadgeLabel(c);
  const nodeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  const primaryColor = constructBadgeColor(c) ?? color;
  const configuredMax = callbacks.maxNodeWidth;
  const maxWidth = configuredMax ?? 300;
  const displayName = deriveNameFromSymbol(
    c.symbol,
    c.construct,
    c.name,
    c.file,
    c.stereotype,
  );
  const badgeMinWidth = nodeMinWidthForBadges(c);
  const roleLabel = rightBadgeLabel(c);
  const roleColor = rightBadgeColor(c);
  const RoleIcon =
    roleLabel === "entry" || roleLabel === "service"
      ? ROLE_ICON[roleLabel]
      : undefined;
  const storageLabel = storageBadgeLabel(c);
  const storageColor = storageBadgeColor(c);
  const storageIconKey =
    storageLabel === "db" ? "external" : storageLabel?.toLowerCase();
  const StorageIcon = storageIconKey ? STORAGE_ICON[storageIconKey] : undefined;
  const deprecatedLabel = deprecatedBadgeLabel(c);
  const deprecatedColor = deprecatedBadgeColor(c);
  const removal = c.removedIn;
  const [showRemoval, setShowRemoval] = useState(false);
  const fileMatch = data.fileMatch as boolean | undefined;
  const hoverBg =
    theme.colors.backgroundHover ?? theme.colors.backgroundTertiary ?? nodeBg;
  // State rides on markers, badges and border style, not on a different border hue.
  const borderColor = removed
    ? removedColor
    : fileMatch
      ? theme.colors.primary
      : color;
  const isSelected =
    selected || (data.isSelected as boolean | undefined) === true;
  const isExternal = c.construct === "external";
  const nodeRadius = isExternal ? 0 : 8;
  const badgeRadius = isExternal ? 0 : 4;
  const borderW = unbuilt ? 3 : isSelected || fileMatch ? 4 : 2;
  const ProposalIcon = proposal ? PROPOSAL_BADGE[proposal].Icon : Plus;
  const borderStyle = removed || unbuilt ? "dashed" : "solid";
  const secondaryBadgeStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
    gap: 5,
    height: SECONDARY_BADGE_HEIGHT,
    padding: "0 8px",
    fontFamily: theme.fonts.monospace,
    fontSize: theme.fontSizes[1],
    fontWeight: 700,
    letterSpacing: 0.5,
    lineHeight: "17px",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
    border: `1px solid currentColor`,
    borderRadius: badgeRadius,
  };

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
        position: "relative",
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-start",
        alignItems: "center",
        boxSizing: "border-box",
        width: nodeWidth,
        height: nodeHeight,
        minWidth: badgeMinWidth,
        maxWidth,
        gap: 8,
        padding: "14px 16px 0",
        overflow: "visible",
        borderRadius: nodeRadius,
        background: hover ? hoverBg : nodeBg,
        // Selection / file-match thickens the border. Proposed and removed
        // ghosts are dashed; all other states keep the construct-colored border.
        borderWidth: borderW,
        borderStyle,
        borderColor,
        boxShadow: working
          ? `0 0 0 3px ${workingColor}55, 0 0 18px ${workingColor}44`
          : fileMatch
            ? `0 1px 4px rgba(0,0,0,0.25), 0 0 12px ${theme.colors.primary}55`
            : "0 1px 4px rgba(0,0,0,0.25)",
        opacity: removed
          ? 0.45
          : working || (fileMatch !== false && data.dimmed !== true)
            ? 1
            : 0.18,
        transition: "opacity 150ms ease, background-color 120ms ease",
        cursor: "pointer",
        fontFamily: theme.fonts.body,
      }}
    >
      {/* Primary identity — construct / framework / entity icon and label. */}
      <div
        title={primaryLabel}
        aria-label={primaryLabel}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          maxWidth: "100%",
          height: 24,
          flex: "0 0 auto",
          color: primaryColor,
          lineHeight: 1,
        }}
      >
        {primaryBrand ? (
          <TechMark
            brand={primaryBrand}
            size={24}
            showTitle={false}
            color={theme.colors.text}
          />
        ) : (
          <PrimaryIcon
            size={c.construct === "function" ? 34 : 24}
            strokeWidth={2}
            aria-hidden="true"
          />
        )}
        <span
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[1],
            fontWeight: 600,
            letterSpacing: 0.25,
            lineHeight: "16px",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
          }}
        >
          {primaryLabel.toUpperCase()}
        </span>
        {resourceView && openLink && openUrl && (
          <button
            type="button"
            className="nodrag nopan"
            title={`Open ${openLink.label.toLowerCase()} — ${resourceView.resource.name}`}
            aria-label={`Open ${openLink.label.toLowerCase()} for ${resourceView.resource.name}`}
            onClick={(e) => {
              // The node's own click selects it; this one leaves the diagram.
              e.stopPropagation();
              callbacks.onOpenExternal?.({
                url: openUrl,
                label: openLink.label,
                componentAlias: c.alias,
                resourceKey: resourceView.resource.resourceKey,
              });
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flex: "0 0 auto",
              width: PRIMARY_OPEN_BUTTON_SIZE,
              height: PRIMARY_OPEN_BUTTON_SIZE,
              padding: 0,
              cursor: "pointer",
              color: "inherit",
              background: `color-mix(in srgb, ${primaryColor} 14%, transparent)`,
              border: `1px solid color-mix(in srgb, ${primaryColor} 45%, transparent)`,
              borderRadius: 4,
            }}
          >
            <ExternalLink size={13} strokeWidth={2.25} aria-hidden="true" />
          </button>
        )}
      </div>

      {working && (
        <NodeStateMarker
          label="working"
          color={workingColor}
          Icon={WandSparkles}
          anchor="top-right"
        />
      )}
      {issue && (
        <NodeStateMarker
          label="issue"
          color={issueColor}
          Icon={TriangleAlert}
          anchor="bottom-right"
          count={issue.count}
        />
      )}
      {change && (
        <NodeChangeMarker
          change={change}
          anchor={working ? "top-left" : "top-right"}
        />
      )}
      {/* Proposed — a badge astride the top edge, worded and coloured by what
          the proposal does (green add, yellow change, red removal — the same
          tones a trail's change badge uses), whatever the construct. The node
          keeps its construct colour and the normal name colour. */}
      {proposal && (
        <span
          title={PROPOSAL_BADGE[proposal].label}
          aria-label={PROPOSAL_BADGE[proposal].label}
          data-proposal={proposal}
          style={{
            position: "absolute",
            top: -13 - borderW,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            boxSizing: "border-box",
            gap: 5,
            height: 26,
            padding: "2px 8px",
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[1],
            fontWeight: 700,
            letterSpacing: 0.5,
            lineHeight: "17px",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
            color: proposalActionColor(theme, proposal),
            background: nodeBg,
            border: `2px solid currentColor`,
            borderRadius: badgeRadius,
          }}
        >
          <ProposalIcon size={14} strokeWidth={2.5} aria-hidden="true" />
          <span>{PROPOSAL_BADGE[proposal].label}</span>
        </span>
      )}

      {/* Removal provenance popover — anchored above the deprecated badge, so it
          opens away from the node body and stays inside the canvas. */}
      {showRemoval && deprecatedLabel != null && (
        <div
          role="dialog"
          aria-label="Removal provenance"
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "absolute",
            bottom: "100%",
            left: "50%",
            transform: "translateX(-50%)",
            marginBottom: 6,
            zIndex: 20,
            width: 260,
            padding: "8px 10px",
            borderRadius: 6,
            background: nodeBg,
            border: `1px solid ${DEPRECATED_COLOR}`,
            boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
            fontFamily: theme.fonts.body,
            fontSize: theme.fontSizes[1],
            color: theme.colors.text,
            textAlign: "left",
            whiteSpace: "normal",
            cursor: "default",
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
              <div
                style={{ fontFamily: theme.fonts.monospace, marginBottom: 4 }}
              >
                removed in {removal.commit}
              </div>
              {removal.reason && (
                <div style={{ color: theme.colors.textSecondary }}>
                  {removal.reason}
                </div>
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
          color: theme.colors.text,
          textDecoration:
            removed || proposal === "remove" ? "line-through" : undefined,
          lineHeight: 1.2,
          textAlign: "center",
          // Let long names wrap within the node's capped width (instead of
          // truncating), but cap each line so the node doesn't grow unbounded.
          whiteSpace: "normal",
          overflowWrap: "anywhere",
          maxWidth: "100%",
          fontFamily: theme.fonts.body,
        }}
      >
        {breakWords(displayName)}
      </div>

      {/* Hide the identity line when the symbol is just the title without its
          decoration (`()` or ` {}`) — only show it when it adds information
          (e.g. the dotted host on methods, or a different code identity). */}
      {showsIdentityLine(c) && (
          <div
            style={{
              fontSize: theme.fontSizes[0],
              fontFamily: theme.fonts.monospace,
              color,
              textDecoration: removed ? "line-through" : undefined,
              marginTop: 1,
              textAlign: "center",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: "100%",
            }}
            title={c.symbol}
          >
            {c.symbol}
          </div>
        )}

      {/* Secondary badges — orthogonal role, storage backing, and deprecation —
          in a row inside the node, under the title. `componentNodeHeight`
          reserves the row. */}
      {(roleLabel != null ||
        storageLabel != null ||
        deprecatedLabel != null) && (
        <div
          style={{
            display: "flex",
            flex: "0 0 auto",
            justifyContent: "center",
            gap: 6,
            whiteSpace: "nowrap",
          }}
        >
          {storageLabel != null && storageColor != null && StorageIcon && (
            <span
              title={storageLabel}
              aria-label={storageLabel}
              style={{ ...secondaryBadgeStyle, color: storageColor }}
            >
              <StorageIcon size={14} strokeWidth={2} aria-hidden="true" />
              <span>{storageLabel}</span>
            </span>
          )}
          {roleLabel != null && roleColor != null && RoleIcon && (
            <span
              title={roleLabel}
              aria-label={roleLabel}
              style={{ ...secondaryBadgeStyle, color: roleColor }}
            >
              <RoleIcon size={14} strokeWidth={2} aria-hidden="true" />
              <span>{roleLabel}</span>
            </span>
          )}
          {deprecatedLabel != null && deprecatedColor != null && (
            <span
              role="button"
              tabIndex={0}
              aria-expanded={showRemoval}
              aria-label={
                removal
                  ? `Deprecated — removed in ${removal.commit}. Show removal details.`
                  : "Deprecated — show removal details."
              }
              onClick={(e) => {
                e.stopPropagation();
                setShowRemoval((v) => !v);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation();
                  e.preventDefault();
                  setShowRemoval((v) => !v);
                }
              }}
              style={{
                ...secondaryBadgeStyle,
                color: deprecatedColor,
                cursor: "pointer",
              }}
            >
              <DEPRECATED_ICON size={14} strokeWidth={2} aria-hidden="true" />
              <span>{deprecatedLabel}</span>
            </span>
          )}
        </div>
      )}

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
export function SubsystemGroupNode(
  props: NodeProps<Node<SubsystemGroupNodeData, "subsystem-group">>,
) {
  const region = props.data.region;
  if (!region) return null;
  return isCardFrame(region) ? (
    <CardFrame {...props} />
  ) : (
    <BadgeFrame {...props} />
  );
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
function CardFrame(
  props: NodeProps<Node<SubsystemGroupNodeData, "subsystem-group">>,
) {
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
  const isPackage = region.kind === "package" || region.chrome === "package";
  const frameStyle = !isPackage || selected ? "solid" : "dashed";
  const frameRadius = isPackage ? 12 : 4;
  const containerKind = region.containerKind ?? "application";
  const Icon = isPackage
    ? Package
    : containerKind === "data-store"
      ? Database
      : AppWindow;
  // The technology row falls back to the kind so it is never blank — the same
  // fallback the C4 card uses.
  const topLabel = region.technology ?? (isPackage ? "package" : containerKind);
  const ToggleIcon = collapsed ? Maximize2 : Minimize2;

  return (
    <div
      title={region.description}
      style={{
        position: "relative",
        width: width ?? (collapsed ? NODE_W : 400),
        height: height ?? (collapsed ? NODE_H : 300),
        boxSizing: "border-box",
        borderRadius: frameRadius,
        border: `2px ${frameStyle} ${color}`,
        background: theme.colors.backgroundSecondary ?? theme.colors.background,
        boxShadow: "0 1px 4px rgba(0,0,0,0.25)",
        opacity: hidden ? 0 : dimmed ? 0.35 : 1,
        // React Flow snaps the wrapper to the new size; this box eases between
        // the open frame and the closed card so the toggle reads as a grow /
        // shrink rather than a swap.
        transition: `opacity 150ms ease, width ${MORPH_MS}ms ease, height ${MORPH_MS}ms ease`,
        pointerEvents: "none",
        fontFamily: theme.fonts.body,
      }}
    >
      {/* The header sits in the band ELK reserved above the members
          (`OPEN_HEADER_PAD`), inset by the card's own padding. */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          display: "flex",
          flexDirection: "column",
          gap: CARD_GAP,
          padding: `${CARD_PAD_Y}px ${CARD_PAD_X}px`,
          boxSizing: "border-box",
        }}
      >
        <ContainerCardHeader
          label={region.label}
          Icon={Icon}
          iconLabel={isPackage ? "package" : containerKind}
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
          aria-label={collapsed ? "Show members" : "Hide members"}
          aria-pressed={collapsed}
          style={{
            position: "absolute",
            right: TOGGLE_INSET,
            bottom: TOGGLE_INSET,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: TOGGLE_SIZE,
            height: TOGGLE_SIZE,
            padding: 0,
            borderRadius: 4,
            border: `1px solid ${color}`,
            background:
              theme.colors.backgroundSecondary ?? theme.colors.background,
            color,
            cursor: "pointer",
            lineHeight: 1,
            pointerEvents: "auto",
          }}
        >
          <ToggleIcon size={13} strokeWidth={2.25} />
        </button>
      )}
      {data.issue && ISSUE_KIND_ICON[data.issue.kind] && (
        <IssueChip
          color={
            data.issue.severity === "error"
              ? (theme.colors.error ?? "#e5534b")
              : (theme.colors.warning ?? "#d4a017")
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
          <Handle
            type="target"
            position={Position.Left}
            style={{ opacity: 0 }}
          />
          <Handle
            type="source"
            position={Position.Right}
            style={{ opacity: 0 }}
          />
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
function BadgeFrame(
  props: NodeProps<Node<SubsystemGroupNodeData, "subsystem-group">>,
) {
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
    data.color ??
    (isFolderFrame(region) ? FOLDER_FRAME_COLOR : packageColor(region.key));
  const dimmed = data.dimmed === true;
  const hidden = (data as { hidden?: boolean }).hidden === true;
  // Label is the region identity alone (the path). Kind is carried by the
  // frame chrome — don't prefix `module ·` or the path reads twice.
  const label = region.label;
  const [expandedLabel, setExpandedLabel] = useState<string | null>(null);
  const expanded = expandedLabel === label;
  const availableBadgeWidth = Math.max(
    0,
    (width ?? 400) - MODULE_BADGE_INSET * 2 - 4,
  );
  const collapsedLabel = moduleBadgeLabel(label, availableBadgeWidth);
  // A module badge is collapsible while something collapsed, and stays
  // togglable while expanded (so the full path can collapse back).
  const canToggle = expanded || collapsedLabel !== label;
  // Hover affords clickability by revealing more of the path — the badge
  // widens to fit real text (never stretched), hinting before the click.
  const [hover, setHover] = useState(false);
  const hoveredLabel = canToggle
    ? moduleBadgeHoverLabel(label, availableBadgeWidth)
    : label;
  const badgeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  // Code folders stay dashed until selected; the body is transparent so nested
  // frames don't stack washes.
  const frameStyle = selected ? "solid" : "dashed";

  return (
    <div
      style={{
        position: "relative",
        width: width ?? 400,
        height: height ?? 300,
        boxSizing: "border-box",
        borderRadius: 12,
        border: `2px ${frameStyle} ${color}`,
        background: "transparent",
        opacity: hidden ? 0 : dimmed ? 0.35 : 1,
        transition: "opacity 150ms ease",
        pointerEvents: "none",
      }}
    >
      <div
        className="nodrag nopan"
        role={canToggle ? "button" : undefined}
        tabIndex={canToggle && !hidden ? 0 : undefined}
        aria-expanded={canToggle ? expanded : undefined}
        aria-label={
          canToggle
            ? `${expanded ? "Collapse" : "Expand"} module path: ${label}`
            : undefined
        }
        onMouseEnter={canToggle ? () => setHover(true) : undefined}
        onMouseLeave={canToggle ? () => setHover(false) : undefined}
        onClick={
          canToggle
            ? (event) => {
                event.stopPropagation();
                setExpandedLabel(expanded ? null : label);
              }
            : undefined
        }
        onKeyDown={
          canToggle
            ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  setExpandedLabel(expanded ? null : label);
                } else if (event.key === "Escape" && expanded) {
                  event.stopPropagation();
                  setExpandedLabel(null);
                }
              }
            : undefined
        }
        style={{
          position: "absolute",
          // Centred astride the top edge like component badges. Always set
          // left/transform explicitly — React Flow reuses group DOM nodes and
          // `undefined` does not clear a prior value.
          top: 0,
          left: 12,
          transform: "translateY(-50%)",
          zIndex: canToggle ? 10 : undefined,
          // Width is explicit while collapsible so hover-reveal of more path
          // text animates; the cap keeps both states inside the frame.
          width:
            canToggle && !expanded
              ? hover
                ? Math.min(availableBadgeWidth, moduleBadgeWidth(hoveredLabel))
                : Math.min(
                    availableBadgeWidth,
                    moduleBadgeWidth(collapsedLabel),
                  )
              : undefined,
          transition: "width 140ms ease, box-shadow 120ms ease",
          cursor: canToggle ? "pointer" : undefined,
          // The trailing halo squares the rounded corners back off in the fill
          // colour, so an edge crossing a corner can't show through the notch.
          boxShadow: `${canToggle && hover ? `0 2px 10px ${color}55, ` : ""}0 0 0 1.5px ${badgeBg}`,
          fontFamily: theme.fonts.monospace,
          fontSize: theme.fontSizes[3],
          fontWeight: 700,
          letterSpacing: 0.6,
          color,
          background: badgeBg,
          border: `2px solid ${color}`,
          borderRadius: 4,
          padding: "3px 9px",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          boxSizing: "border-box",
          pointerEvents: hidden ? "none" : "auto",
          // Cap the collapsed badge at the frame's inner width so it never
          // spills past the module — it gets the `…`/click-to-expand treatment
          // instead. Expanding lifts the cap so the full path grows the badge
          // past the frame's edge.
          maxWidth: expanded ? undefined : availableBadgeWidth,
        }}
      >
        {canToggle ? (
          <span style={{ whiteSpace: "nowrap" }}>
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
            data.issue.severity === "error"
              ? (theme.colors.error ?? "#e5534b")
              : (theme.colors.warning ?? "#d4a017")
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
  const raw = hex.replace("#", "");
  const full = raw.length === 3 ? [...raw].map((c) => c + c).join("") : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return hex;
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, "0");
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
  const path = data?.elkPath ?? "";
  const mechanism = data?.mechanism ?? "uses";
  // Color + dash resolve from provenance: subsystem mechanisms use the
  // MECHANISM_* tables, graphify-native relations use the separate
  // GRAPHIFY_RELATION_* palette (see edgeColor / edgeStrokeStyle).
  const edgeRef = { mechanism, provenance: data?.provenance };
  const ghost = data?.ghost === true;
  const proposed = data?.proposed === true;
  const color = proposed
    ? (data?.proposalColor ?? HOST_PROPOSAL_COLOR)
    : edgeColor(edgeRef);
  // Dash style encodes provenance (graphify) and relationship kind (dashed =
  // inverted-control or observational: hierarchy, registration, watches).
  // Host-local proposal/previous-state edges are dashed too.
  const isDashed = proposed || ghost || edgeStrokeStyle(edgeRef) === "dashed";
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
        strokeDasharray={isDashed ? "6 4" : undefined}
        markerEnd={markerEnd}
        style={{ pointerEvents: "none" }}
      />
    </>
  );
}
