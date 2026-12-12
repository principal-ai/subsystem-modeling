/**
 * PackageGraph — a repo's packages and the dependencies between them.
 *
 * Reads left to right (or top to bottom): a dependent points at what it depends
 * on, so the packages everything else is built on collect at the far end. Pick
 * a package and the graph narrows to its reach in both directions — what it
 * pulls in, and what a change to it can break.
 *
 * Cards are a fixed size, so one ELK pass lays the graph out; there is no
 * measure-then-relayout sequence to hide.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { Boxes, Package, PackageOpen, X } from 'lucide-react';
import { useTheme } from '@principal-ade/industry-theme';
import { computeElkLayout, pointAlongPath, pointsToSmoothPath } from '../utils/elkLayout';
import { purlOwnerName, repoAvatarUrl } from './paths';
import { GRAPH_CANVAS_CLASS, GRAPH_NAV_PROPS, GraphChrome, GraphLayerStyle } from './graphChrome';
import {
  PACKAGE_DEPENDENCY_KINDS,
  packageReach,
  splitPackageName,
  visiblePackageGraph,
  type PackageDependencyKind,
  type PackageGraphEdge,
  type PackageGraphModel,
  type PackageGraphPackage,
} from './packageGraphModel';

export interface PackageGraphProps {
  model: PackageGraphModel;
  /** Which way dependencies flow. @default 'RIGHT' */
  direction?: 'RIGHT' | 'DOWN';
  /** Dependency kinds drawn at first. @default all four */
  defaultKinds?: readonly PackageDependencyKind[];
  /** Draw packages from outside the repo at first. @default false */
  defaultShowExternal?: boolean;
  /** Print the declared range on each line. @default true */
  showRanges?: boolean;
  onSelectPackage?: (pkg: PackageGraphPackage | null) => void;
}

const NODE_W = 240;
const NODE_H = 66;
const LABEL_H = 20;
const LABEL_FONT = 11;
const DIM = 0.16;

const KIND_LABEL: Record<PackageDependencyKind, string> = {
  production: 'dependency',
  development: 'dev',
  peer: 'peer',
  optional: 'optional',
};

const KIND_DASH: Record<PackageDependencyKind, string | undefined> = {
  production: undefined,
  peer: '2 4',
  optional: '10 4 2 4',
  development: '6 4',
};

const labelWidth = (text: string) => Math.round(text.length * 6.7) + 14;

type Role = 'selected' | 'dependency' | 'dependent' | 'unrelated' | 'idle';

interface PackageNodeData extends Record<string, unknown> {
  pkg: PackageGraphPackage;
  role: Role;
  drifted: boolean;
  vertical: boolean;
}

interface PackageEdgeData extends Record<string, unknown> {
  path?: string;
  color: string;
  dash?: string;
  label?: string;
  labelX?: number;
  labelY?: number;
  dimmed: boolean;
  emphasized: boolean;
  drift: boolean;
}

function Badge({ children, color }: { children: ReactNode; color: string }) {
  const { theme } = useTheme();
  return (
    <span
      style={{
        flexShrink: 0,
        padding: '0 5px',
        borderRadius: 4,
        border: `1px solid ${color}`,
        color,
        fontFamily: theme.fonts.monospace,
        fontSize: 9.5,
        lineHeight: '14px',
        letterSpacing: 0.3,
        textTransform: 'uppercase',
      }}
    >
      {children}
    </span>
  );
}

/**
 * The package's mark: its own logo, else its repo owner's avatar, else a plain
 * box. An image that fails to load falls back to the box instead of leaving a
 * broken-image glyph on the card.
 */
function PackageMark({ pkg, size }: { pkg: PackageGraphPackage; size: number }) {
  const { theme } = useTheme();
  const src = pkg.logo ?? repoAvatarUrl(pkg.repository);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (src && failedSrc !== src) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        draggable={false}
        onError={() => setFailedSrc(src)}
        style={{ flexShrink: 0, borderRadius: 4, objectFit: 'cover', opacity: pkg.external ? 0.85 : 1 }}
      />
    );
  }
  const Icon = pkg.root ? Boxes : pkg.external ? PackageOpen : Package;
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  return (
    <Icon
      size={Math.round(size * 0.85)}
      color={pkg.external ? muted : theme.colors.primary}
      style={{ flexShrink: 0 }}
    />
  );
}

function PackageNodeView({ data }: NodeProps<Node<PackageNodeData>>) {
  const { theme } = useTheme();
  const { pkg, role, drifted, vertical } = data;
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const warning = theme.colors.warning ?? theme.colors.accent ?? theme.colors.primary;
  const { scope, name } = splitPackageName(pkg.name);
  const borderColor =
    role === 'selected'
      ? theme.colors.primary
      : drifted
        ? warning
        : (theme.colors.border ?? '#333');
  return (
    <div
      title={[pkg.name, pkg.path, pkg.description].filter(Boolean).join('\n')}
      style={{
        width: NODE_W,
        height: NODE_H,
        boxSizing: 'border-box',
        padding: '9px 11px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        borderRadius: 8,
        border: `${role === 'selected' ? 2 : 1}px ${pkg.external ? 'dashed' : 'solid'} ${borderColor}`,
        background: pkg.external
          ? theme.colors.background
          : (theme.colors.backgroundSecondary ?? theme.colors.background),
        opacity: role === 'unrelated' ? DIM : 1,
        transition: 'opacity 200ms ease, border-color 200ms ease',
        cursor: 'pointer',
        fontFamily: theme.fonts.body,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <PackageMark pkg={pkg} size={18} />
        <span
          style={{
            minWidth: 0,
            flex: 1,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: theme.fontSizes[1],
            color: theme.colors.text,
          }}
        >
          <span style={{ fontWeight: 600 }}>{name}</span>
        </span>
        {pkg.root && <Badge color={muted}>root</Badge>}
        {pkg.private && !pkg.root && <Badge color={muted}>private</Badge>}
        {pkg.external && <Badge color={muted}>external</Badge>}
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          minWidth: 0,
          fontFamily: theme.fonts.monospace,
          fontSize: theme.fontSizes[0],
          color: muted,
        }}
      >
        {pkg.version && <span style={{ color: theme.colors.textSecondary }}>{pkg.version}</span>}
        <span
          style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {scope ?? (pkg.external ? pkg.ecosystem : pkg.path) ?? ''}
        </span>
      </div>
      <Handle type="target" position={vertical ? Position.Top : Position.Left} style={{ opacity: 0 }} />
      <Handle type="source" position={vertical ? Position.Bottom : Position.Right} style={{ opacity: 0 }} />
    </div>
  );
}

/** Draws ELK's route, with the declared range riding the same geometry. */
function PackageEdgeView({ data, markerEnd }: EdgeProps<Edge<PackageEdgeData>>) {
  const { theme } = useTheme();
  if (!data?.path) return null;
  const opacity = data.dimmed ? DIM : 1;
  return (
    <>
      <path
        d={data.path}
        fill="none"
        stroke={data.color}
        strokeWidth={data.emphasized ? 2 : 1.25}
        strokeDasharray={data.dash}
        markerEnd={markerEnd}
        style={{ opacity, transition: 'opacity 200ms ease' }}
      />
      {data.label && data.labelX !== undefined && data.labelY !== undefined && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${data.labelX}px, ${data.labelY}px)`,
              width: labelWidth(data.label),
              height: LABEL_H,
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: LABEL_H / 2,
              border: `1px solid ${data.drift ? data.color : (theme.colors.border ?? '#333')}`,
              background: theme.colors.background,
              color: data.drift ? data.color : theme.colors.textSecondary,
              fontFamily: theme.fonts.monospace,
              fontSize: LABEL_FONT,
              whiteSpace: 'nowrap',
              opacity,
              transition: 'opacity 200ms ease',
              pointerEvents: 'none',
            }}
          >
            {data.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { package: PackageNodeView };
const edgeTypes = { package: PackageEdgeView };

interface Laid {
  key: string;
  positions: Map<string, { x: number; y: number }>;
  routes: Map<string, { path: string; labelX: number; labelY: number }>;
}

function PackageGraphInner({
  model,
  direction = 'RIGHT',
  defaultKinds = PACKAGE_DEPENDENCY_KINDS,
  defaultShowExternal = false,
  showRanges = true,
  onSelectPackage,
}: PackageGraphProps) {
  const { theme } = useTheme();
  const { fitView } = useReactFlow();
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const warning = theme.colors.warning ?? theme.colors.accent ?? theme.colors.primary;

  const [kinds, setKinds] = useState<ReadonlySet<PackageDependencyKind>>(() => new Set(defaultKinds));
  const [showExternal, setShowExternal] = useState(defaultShowExternal);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [laid, setLaid] = useState<Laid | null>(null);

  const hasExternal = useMemo(() => model.packages.some((p) => p.external), [model]);
  const presentKinds = useMemo(
    () => PACKAGE_DEPENDENCY_KINDS.filter((k) => model.dependencies.some((d) => d.kind === k)),
    [model],
  );
  const visible = useMemo(
    () => visiblePackageGraph(model, { kinds, showExternal }),
    [model, kinds, showExternal],
  );
  const byId = useMemo(() => new Map(visible.packages.map((p) => [p.id, p])), [visible]);

  // A selection that the filter just hid is no selection.
  const selected = selectedId ? (byId.get(selectedId) ?? null) : null;
  const focusId = hoveredId && byId.has(hoveredId) ? hoveredId : (selected?.id ?? null);
  const reach = useMemo(
    () => (focusId ? packageReach(visible.edges, focusId) : null),
    [visible, focusId],
  );

  const edgeLabel = (e: PackageGraphEdge) => (showRanges ? e.range : undefined);
  const layoutKey = useMemo(
    () =>
      [
        direction,
        showRanges ? 'r' : '',
        visible.packages.map((p) => p.id).join(','),
        visible.edges.map((e) => `${e.id}:${e.range ?? ''}`).join(','),
      ].join('|'),
    [direction, showRanges, visible],
  );

  useEffect(() => {
    let alive = true;
    const rfNodes: Node[] = visible.packages.map((p, i) => ({
      id: p.id,
      type: 'package',
      position: { x: (i % 4) * (NODE_W + 60), y: Math.floor(i / 4) * (NODE_H + 40) },
      width: NODE_W,
      height: NODE_H,
      data: {},
    }));
    const rfEdges: Edge[] = visible.edges.map((e) => {
      const label = edgeLabel(e);
      return { id: e.id, source: e.from, target: e.to, ...(label ? { label } : {}) };
    });
    const grid = () => new Map(rfNodes.map((n) => [n.id, n.position]));
    void computeElkLayout(rfNodes, rfEdges, {
      direction,
      preserveNodePositions: false,
      thoroughness: 20,
      nodeSpacing: 28,
      interLayerSpacing: 36,
      edgeLabels: { enabled: showRanges, placement: 'CENTER', measure: labelWidth, height: LABEL_H },
      // Externals band at the far end instead of threading between our own packages.
      partitionByNode: new Map(visible.packages.map((p) => [p.id, p.external ? 1 : 0])),
    })
      .then((result) => {
        if (!alive) return;
        const routes = new Map<string, { path: string; labelX: number; labelY: number }>();
        for (const e of rfEdges) {
          const pts = result.edgePathPoints.get(e.id);
          if (!pts || pts.length === 0) continue;
          const mid = pointAlongPath(pts, 0.5);
          routes.set(e.id, { path: pointsToSmoothPath(pts, 10), labelX: mid.x, labelY: mid.y });
        }
        setLaid({
          key: layoutKey,
          positions: new Map(result.nodes.map((n) => [n.id, n.position])),
          routes,
        });
      })
      .catch((err) => {
        if (!alive) return;
        console.warn('[package-graph] ELK layout failed, using grid:', err);
        setLaid({ key: layoutKey, positions: grid(), routes: new Map() });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);

  const ready = laid?.key === layoutKey;
  // Refit when the layout changes and when the canvas box changes size — the
  // detail panel takes its width out of the canvas when it opens. Keyed on the
  // observed size rather than on the selection, so the fit runs after React
  // Flow has measured the new box. The top inset keeps the graph clear of the
  // toolbar.
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState('');
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setCanvasSize(`${el.clientWidth}x${el.clientHeight}`));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(
      () =>
        void fitView({
          padding: { top: '76px', right: '28px', bottom: '28px', left: '28px' },
          duration: 250,
        }),
    );
    return () => cancelAnimationFrame(frame);
  }, [ready, layoutKey, canvasSize, fitView]);

  const driftedDependents = useMemo(
    () => new Set(visible.edges.filter((e) => e.drift).map((e) => e.from)),
    [visible],
  );

  const kindColor = (kind: PackageDependencyKind) =>
    kind === 'production'
      ? theme.colors.primary
      : kind === 'peer'
        ? (theme.colors.info ?? theme.colors.accent ?? theme.colors.primary)
        : muted;

  const nodes = useMemo<Node<PackageNodeData>[]>(() => {
    if (!laid || !ready) return [];
    return visible.packages.map((pkg) => {
      const role: Role = !focusId
        ? 'idle'
        : pkg.id === focusId
          ? 'selected'
          : reach?.dependencies.has(pkg.id)
            ? 'dependency'
            : reach?.dependents.has(pkg.id)
              ? 'dependent'
              : 'unrelated';
      return {
        id: pkg.id,
        type: 'package',
        position: laid.positions.get(pkg.id) ?? { x: 0, y: 0 },
        width: NODE_W,
        height: NODE_H,
        data: {
          pkg,
          role: pkg.id === selected?.id ? 'selected' : role,
          drifted: driftedDependents.has(pkg.id),
          vertical: direction === 'DOWN',
        },
      };
    });
  }, [laid, ready, visible, focusId, reach, selected, driftedDependents, direction]);

  const edges = useMemo<Edge<PackageEdgeData>[]>(() => {
    if (!laid || !ready) return [];
    const inReach = (id: string) =>
      id === focusId || reach?.dependencies.has(id) === true || reach?.dependents.has(id) === true;
    return visible.edges.map((e) => {
      const route = laid.routes.get(e.id);
      const color = e.drift ? warning : kindColor(e.kind);
      // A line belongs to the focus when it lies on a path through it: both
      // ends in reach, and on the same side of the focused package.
      const onPath =
        !focusId ||
        (inReach(e.from) &&
          inReach(e.to) &&
          (e.from === focusId ||
            e.to === focusId ||
            (reach!.dependencies.has(e.from) && reach!.dependencies.has(e.to)) ||
            (reach!.dependents.has(e.from) && reach!.dependents.has(e.to))));
      const label = edgeLabel(e);
      return {
        id: e.id,
        source: e.from,
        target: e.to,
        type: 'package',
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
        data: {
          ...(route ? { path: route.path, labelX: route.labelX, labelY: route.labelY } : {}),
          color,
          ...(KIND_DASH[e.kind] ? { dash: KIND_DASH[e.kind] } : {}),
          ...(label ? { label } : {}),
          dimmed: !onPath,
          emphasized: focusId !== null && onPath,
          drift: e.drift,
        },
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laid, ready, visible, focusId, reach, showRanges, theme]);

  const select = (id: string | null) => {
    setSelectedId(id);
    onSelectPackage?.(id ? (byId.get(id) ?? null) : null);
  };

  const chip = (active: boolean): CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '3px 9px',
    borderRadius: 999,
    border: `1px solid ${theme.colors.border ?? '#333'}`,
    background: active ? (theme.colors.backgroundSecondary ?? theme.colors.background) : 'transparent',
    color: active ? theme.colors.text : muted,
    opacity: active ? 1 : 0.6,
    fontFamily: theme.fonts.body,
    fontSize: theme.fontSizes[0],
    cursor: 'pointer',
  });

  const driftCount = visible.edges.filter((e) => e.drift).length;
  const internalCount = visible.packages.filter((p) => !p.external).length;

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        background: theme.colors.background,
      }}
    >
      <div ref={canvasRef} style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <GraphLayerStyle />
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          className={GRAPH_CANVAS_CLASS}
          {...GRAPH_NAV_PROPS}
          onNodeClick={(_e, node) => select(node.id === selectedId ? null : node.id)}
          onNodeMouseEnter={(_e, node) => setHoveredId(node.id)}
          onNodeMouseLeave={() => setHoveredId(null)}
          onPaneClick={() => select(null)}
          proOptions={{ hideAttribution: true }}
        >
          <GraphChrome />
        </ReactFlow>

        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            right: 12,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              padding: '6px 10px',
              borderRadius: 10,
              border: `1px solid ${theme.colors.border ?? '#333'}`,
              background: theme.colors.background,
              pointerEvents: 'auto',
            }}
          >
            <span
              style={{
                fontFamily: theme.fonts.body,
                fontSize: theme.fontSizes[1],
                fontWeight: 600,
                color: theme.colors.text,
              }}
            >
              {model.title ?? 'Packages'}
            </span>
            <span style={{ fontFamily: theme.fonts.monospace, fontSize: theme.fontSizes[0], color: muted }}>
              {internalCount} packages · {visible.edges.length} dependencies
            </span>
            {presentKinds.map((kind) => {
              const active = kinds.has(kind);
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setKinds((prev) => {
                      const next = new Set(prev);
                      if (next.has(kind)) next.delete(kind);
                      else next.add(kind);
                      return next;
                    })
                  }
                  style={chip(active)}
                >
                  <svg width={22} height={6} aria-hidden>
                    <line
                      x1={0}
                      y1={3}
                      x2={22}
                      y2={3}
                      stroke={kindColor(kind)}
                      strokeWidth={1.5}
                      strokeDasharray={KIND_DASH[kind]}
                    />
                  </svg>
                  {KIND_LABEL[kind]}
                </button>
              );
            })}
            {hasExternal && (
              <button
                type="button"
                aria-pressed={showExternal}
                onClick={() => setShowExternal((v) => !v)}
                style={chip(showExternal)}
              >
                external
              </button>
            )}
            {driftCount > 0 && (
              <span
                title="Declared range does not accept the version on disk"
                style={{ fontFamily: theme.fonts.monospace, fontSize: theme.fontSizes[0], color: warning }}
              >
                {driftCount} drifted
              </span>
            )}
          </div>
        </div>

        {!ready && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: theme.colors.background,
              color: muted,
              fontFamily: theme.fonts.monospace,
              fontSize: theme.fontSizes[0],
              pointerEvents: 'none',
            }}
          >
            {visible.packages.length === 0 ? 'No packages' : 'Laying out graph…'}
          </div>
        )}
      </div>

      {selected && (
        <PackageDetail
          pkg={selected}
          edges={visible.edges}
          byId={byId}
          reach={packageReach(visible.edges, selected.id)}
          kindColor={kindColor}
          warning={warning}
          onSelect={select}
        />
      )}
    </div>
  );
}

/**
 * One dependency in the detail panel. Two lines, so nothing has to truncate:
 * the package's full name on the first, how it is declared on the second.
 */
function DependencyRow({
  edge,
  other,
  fallbackName,
  kindColor,
  warning,
  onSelect,
}: {
  edge: PackageGraphEdge;
  other: PackageGraphPackage | undefined;
  fallbackName: string;
  kindColor: (kind: PackageDependencyKind) => string;
  warning: string;
  onSelect: () => void;
}) {
  const { theme } = useTheme();
  const [hovered, setHovered] = useState(false);
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const { scope, name } = splitPackageName(other?.name ?? fallbackName);
  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 10,
        width: '100%',
        padding: '8px 16px',
        border: 'none',
        background: hovered ? (theme.colors.backgroundSecondary ?? 'transparent') : 'transparent',
        textAlign: 'left',
        cursor: 'pointer',
        fontFamily: theme.fonts.body,
        color: theme.colors.text,
        transition: 'background 120ms ease',
      }}
    >
      <span style={{ display: 'inline-flex', marginTop: 1 }}>
        {other ? <PackageMark pkg={other} size={18} /> : <Package size={15} color={muted} />}
      </span>
      <span style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: theme.fontSizes[1], lineHeight: 1.3, overflowWrap: 'anywhere' }}>
          {scope && <span style={{ color: muted }}>{scope}/</span>}
          <span style={{ fontWeight: 600 }}>{name}</span>
        </span>
        <span
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[0],
          }}
        >
          {edge.kinds.map((kind) => (
            <Badge key={kind} color={kindColor(kind)}>
              {KIND_LABEL[kind]}
            </Badge>
          ))}
          {edge.range && (
            <span style={{ color: edge.drift ? warning : theme.colors.textSecondary }}>{edge.range}</span>
          )}
          {edge.drift && <span style={{ color: warning }}>drifted</span>}
        </span>
      </span>
    </button>
  );
}

function PackageDetail({
  pkg,
  edges,
  byId,
  reach,
  kindColor,
  warning,
  onSelect,
}: {
  pkg: PackageGraphPackage;
  edges: readonly PackageGraphEdge[];
  byId: ReadonlyMap<string, PackageGraphPackage>;
  reach: { dependencies: Set<string>; dependents: Set<string> };
  kindColor: (kind: PackageDependencyKind) => string;
  warning: string;
  onSelect: (id: string | null) => void;
}) {
  const { theme } = useTheme();
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const border = theme.colors.border ?? '#333';
  const out = edges.filter((e) => e.from === pkg.id);
  const into = edges.filter((e) => e.to === pkg.id);

  const row = (e: PackageGraphEdge, otherId: string) => (
    <DependencyRow
      key={e.id}
      edge={e}
      other={byId.get(otherId)}
      fallbackName={otherId}
      kindColor={kindColor}
      warning={warning}
      onSelect={() => onSelect(otherId)}
    />
  );

  const section = (title: string, total: number, rows: ReactNode[]) => (
    <div style={{ padding: '12px 0 6px', borderTop: `1px solid ${border}` }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          padding: '0 16px',
          marginBottom: 4,
          fontFamily: theme.fonts.monospace,
          fontSize: theme.fontSizes[0],
          letterSpacing: 0.4,
          textTransform: 'uppercase',
          color: muted,
        }}
      >
        <span>{title}</span>
        <span>
          {rows.length} direct · {total} total
        </span>
      </div>
      {rows.length > 0 ? rows : <div style={{ padding: '4px 16px 6px', fontSize: theme.fontSizes[0], color: muted }}>None</div>}
    </div>
  );

  const drifted = out.filter((e) => e.drift);

  return (
    <aside
      style={{
        width: 320,
        flexShrink: 0,
        overflowY: 'auto',
        borderLeft: `1px solid ${border}`,
        background: theme.colors.background,
        fontFamily: theme.fonts.body,
        color: theme.colors.text,
      }}
    >
      <div style={{ padding: '14px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <PackageMark pkg={pkg} size={22} />
          <div style={{ minWidth: 0, flex: 1, fontSize: theme.fontSizes[2], fontWeight: 600, wordBreak: 'break-word' }}>
            {pkg.name}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => onSelect(null)}
            style={{ border: 'none', background: 'transparent', color: muted, cursor: 'pointer', padding: 2 }}
          >
            <X size={14} />
          </button>
        </div>
        <div
          style={{ marginTop: 4, fontFamily: theme.fonts.monospace, fontSize: theme.fontSizes[0], color: muted }}
        >
          {[
            pkg.version,
            pkg.ecosystem,
            pkg.path,
            purlOwnerName(pkg.repository),
            pkg.private ? 'private' : null,
            pkg.external ? 'external' : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
        {pkg.description && (
          <p style={{ margin: '10px 0 0', fontSize: theme.fontSizes[1], color: theme.colors.textSecondary }}>
            {pkg.description}
          </p>
        )}
        {drifted.length > 0 && (
          <p style={{ margin: '10px 0 0', fontSize: theme.fontSizes[0], color: warning }}>
            {drifted.length === 1 ? '1 declared range does' : `${drifted.length} declared ranges do`} not accept
            the version on disk.
          </p>
        )}
      </div>
      {section('Depends on', reach.dependencies.size, out.map((e) => row(e, e.to)))}
      {section('Used by', reach.dependents.size, into.map((e) => row(e, e.from)))}
    </aside>
  );
}

export function PackageGraph(props: PackageGraphProps) {
  return (
    <ReactFlowProvider>
      <PackageGraphInner {...props} />
    </ReactFlowProvider>
  );
}
