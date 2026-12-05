/**
 * TrailsPanel — the sidebar's flows panel: the ordered list of a
 * subsystem's trails, each rendered as a collapsible `TrailFlow`
 * row. Extracted from `SubsystemComponentGraph`'s `Inner` so the panel (and the
 * drag-to-reorder controller it hosts) is a component boundary of its own.
 *
 * Ordering is authored order: the list renders `trails` in array order.
 * When `onReorder` is supplied, each row grows a grip in its header and dropping
 * a row onto another emits the reordered array (see `reorderTrails`); the
 * host owns persistence.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, ReactNode } from 'react';
import { useTheme } from '@principal-ade/industry-theme';
import { Check, ChevronDown, Focus, GripVertical, Minimize2, Pause, Play, Star } from 'lucide-react';
import { IndustryMarkdownSlide } from 'themed-markdown';
import {
  reorderTargetIndex,
  reorderTrails,
  trailStepGraphEdgeId,
  HOST_PROPOSAL_COLOR,
  type SubsystemTrail,
  type SubsystemTrailStep,
} from './model';
import { buildStepBrief } from './trailBrief';
import { emphasisKey, type StepEmphasisMap } from './stepEmphasis';
import {
  trailStepDisplay,
  type TrailComponentLabels,
} from './trailStepDisplay';
import { buildTrailStack } from './trailStack';
import { TrailStepsNav } from './TrailStepsNav';
import { ChangeBadge, TrailIcon, trailChangeColor, type TrailChange } from './TrailIcon';

/** Pause (ms) between steps when a trail autoplays. */
export const TRAIL_PLAY_PAUSE_MS = 2500;

/** Single accent for a key step (no kind vocabulary — the mark is a star). */
const EMPHASIS_COLOR = '#f5a524';

/**
 * Dwell time (ms) before a hover preview reaches the canvas.
 *
 * The row's own highlight stays immediate; the canvas preview (dimming +
 * camera frame) waits this long, so sweeping the pointer across steps does not
 * fire a reframe per step. Leaving hover clears immediately.
 */
export const TRAIL_HOVER_PREVIEW_MS = 150;

/** Host-local before/after view retained when a step replacement is accepted. */
export interface TrailsStepChange {
  trailId: string;
  stepIndex: number;
  previous: SubsystemTrailStep;
}

/** Tooltip for a step the host marks as changed. */
const STEP_CHANGE_LABEL: Record<TrailChange, string> = {
  added: 'Added step',
  removed: 'Removed step',
  changed: 'Changed step',
};

/** How long a step's number shows its "copied" checkmark (ms). */
export const STEP_COPY_FEEDBACK_MS = 2000;

/** Width (px) of a trail header's Play/Collapse control. */
const TRAIL_CONTROL_SIZE = 34;

/** Drag state handed to a row's grip while a reorder is in flight. */
interface TrailReorderHandle {
  index: number;
  isDragging: boolean;
  onDragStart: (index: number, e: ReactDragEvent) => void;
  onDragEnd: () => void;
}

/** One collapsible trail in the sidebar's flows panel. Clicking the
 *  title: closed → open + select; open with a step selected → select the whole
 *  flow (deselect the step, stay open); open with the whole flow selected →
 *  close + clear focus. The right-aligned close button collapses without
 *  selecting. A step row focuses that step's edge. */
function TrailFlow({
  trail,
  collapsed,
  active,
  focusedStepIndex,
  onToggleCollapsed,
  onFocusFlow,
  onClearFocus,
  onFocusStep,
  onHoverStep,
  onHoverFlow,
  onLeaveStep,
  reorder,
  dragActive,
  isHoverSuppressed,
  layoutFocused,
  onToggleLayoutFocus,
  stepEmphasis,
  onRemoveStepEmphasis,
  componentByAlias,
  hideHeader = false,
  proposed = false,
  change,
  stepChanges,
  proposedStepKeys,
  focusedVariationStepIndexes,
  stepNumberLabels,
  stepChange,
}: {
  trail: SubsystemTrail;
  collapsed: boolean;
  /** `{ stepIndex: null }` = whole flow focused; `{ stepIndex }` = one step. */
  active: { stepIndex: number | null } | null;
  /**
   * The step currently focused by the host (not merely hovered). The guidance
   * body follows this, so sweeping the pointer does not expand every step.
   */
  focusedStepIndex: number | null;
  onToggleCollapsed: (tlId: string) => void;
  onFocusFlow: (tl: SubsystemTrail) => void;
  onClearFocus: () => void;
  onFocusStep: (tl: SubsystemTrail, stepIndex: number) => void;
  onHoverStep: (tl: SubsystemTrail, stepIndex: number) => void;
  /** Preview the whole flow on the canvas (used while the row is collapsed). */
  onHoverFlow: (tl: SubsystemTrail) => void;
  onLeaveStep: () => void;
  /** When set, renders a grip in the header that starts a reorder drag. */
  reorder?: TrailReorderHandle;
  /** True while any row is mid-drag; used to reset stale hover styling. */
  dragActive?: boolean;
  /** True just after a drop; ignores the browser's synthetic hover until the pointer moves. */
  isHoverSuppressed?: () => boolean;
  /** This flow's components are the only ones laid out right now. */
  layoutFocused?: boolean;
  /** Solo this flow's components in the layout, or restore the full model. */
  onToggleLayoutFocus?: (tl: SubsystemTrail) => void;
  /**
   * Host-owned emphasis augmentations for this model. Absent = no marks. The
   * map is keyed by `emphasisKey` (trail + claim fingerprint), so reordering
   * steps keeps marks attached.
   */
  stepEmphasis?: StepEmphasisMap;
  /** Toggle a step's guidance off. Omit to hide the remove action. */
  onRemoveStepEmphasis?: (tl: SubsystemTrail, stepIndex: number) => void;
  /** Alias → component, for turning hops into human display names. */
  componentByAlias?: TrailComponentLabels;
  /** The shared drill-down navigation supplies the trail header. */
  hideHeader?: boolean;
  /** Host-local proposal: colour the flow icon without changing the title. */
  proposed?: boolean;
  /** What the host says is happening to this trail; its icon shows it. */
  change?: TrailChange;
  /** What the host says is happening to individual steps, by index; the step's number shows it. */
  stepChanges?: ReadonlyMap<number, TrailChange>;
  /** Host-local proposed steps, keyed by `emphasisKey(trailId, step)`. */
  proposedStepKeys?: Set<string>;
  /** Step indexes that belong to one focused variation group in this flow. */
  focusedVariationStepIndexes?: ReadonlySet<number>;
  /** Display labels overriding the default `i + 1`, keyed by `emphasisKey`. */
  stepNumberLabels?: ReadonlyMap<string, string>;
  /** Host-local before/after view for an accepted step replacement. */
  stepChange?: TrailsStepChange | null;
}) {
  const { theme } = useTheme();
  const proposalColor = HOST_PROPOSAL_COLOR;
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const hoverBg = theme.colors.background;
  const wholeFlowActive = active !== null && active.stepIndex === null;
  // Emphasis is keyed by trail + claim fingerprint, so the count follows the
  // steps through a reorder.
  const emphasisCount = stepEmphasis
    ? trail.steps.reduce(
        (count, step) => count + (stepEmphasis.has(emphasisKey(trail.id, step)) ? 1 : 0),
        0,
      )
    : 0;
  const [headerHover, setHeaderHover] = useState(false);
  const [collapseHover, setCollapseHover] = useState(false);
  const [playHover, setPlayHover] = useState(false);
  const [focusHover, setFocusHover] = useState(false);
  const [gripHover, setGripHover] = useState(false);
  const [hoveredStep, setHoveredStep] = useState<number | null>(null);
  // Dwell timer for the canvas preview. The row highlight is immediate; only
  // the `onHover*` callbacks (dim + camera) are delayed.
  const hoverPreviewTimerRef = useRef<number | null>(null);
  const cancelHoverPreview = useCallback(() => {
    if (hoverPreviewTimerRef.current != null) {
      window.clearTimeout(hoverPreviewTimerRef.current);
      hoverPreviewTimerRef.current = null;
    }
  }, []);
  const scheduleHoverPreview = useCallback(
    (run: () => void) => {
      cancelHoverPreview();
      hoverPreviewTimerRef.current = window.setTimeout(() => {
        hoverPreviewTimerRef.current = null;
        run();
      }, TRAIL_HOVER_PREVIEW_MS);
    },
    [cancelHoverPreview],
  );
  // A pending preview must not fire after the row unmounts or collapses.
  useEffect(() => () => cancelHoverPreview(), [cancelHoverPreview]);
  const stepButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [copiedStep, setCopiedStep] = useState<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  // Autoplay: stepping through the flow's steps with a pause between each.
  const [playing, setPlaying] = useState(false);
  const playTimerRef = useRef<number | null>(null);

  const stopPlaying = useCallback(() => {
    if (playTimerRef.current != null) {
      window.clearTimeout(playTimerRef.current);
      playTimerRef.current = null;
    }
    setPlaying(false);
  }, []);

  // Clear any pending timer on unmount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => stopPlaying(), []);

  const copyStep = useCallback(
    (stepIndex: number) => {
      const brief = buildStepBrief(trail, stepIndex);
      if (brief.length === 0) return;
      const clipboard = navigator.clipboard;
      if (!clipboard) return;
      void clipboard
        .writeText(brief)
        .then(() => {
          setCopiedStep(stepIndex);
          if (copyTimerRef.current != null) {
            window.clearTimeout(copyTimerRef.current);
          }
          copyTimerRef.current = window.setTimeout(
            () => setCopiedStep(null),
            STEP_COPY_FEEDBACK_MS,
          );
        })
        .catch(() => {
          // best-effort — show nothing when the clipboard is unavailable
        });
    },
    [trail],
  );

  useEffect(
    () => () => {
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  // Native HTML5 drag suppresses mouse events, so a row hovered when the drag
  // began never gets its mouseleave — its hover styling would stick after the
  // drop. Reset every row's hover whenever a drag starts or ends.
  useEffect(() => {
    setHeaderHover(false);
    setCollapseHover(false);
    setPlayHover(false);
    setGripHover(false);
    setHoveredStep(null);
  }, [dragActive]);

  // Expanding / collapsing swaps which preview applies (header flow vs step
  // list). Drop any pending preview so it cannot fire against the new shape.
  useEffect(() => {
    cancelHoverPreview();
  }, [collapsed, cancelHoverPreview]);

  const startPlaying = useCallback(() => {
    if (collapsed) onToggleCollapsed(trail.id);
    if (active === null || active.stepIndex !== null) onFocusFlow(trail);
    const stepCount = trail.steps.length;
    if (stepCount === 0) return;
    setPlaying(true);
    let i = 0;
    const tick = () => {
      if (i >= stepCount) {
        playTimerRef.current = null;
        setPlaying(false);
        return;
      }
      onFocusStep(trail, i);
      i += 1;
      playTimerRef.current = window.setTimeout(tick, TRAIL_PLAY_PAUSE_MS);
    };
    tick();
  }, [collapsed, active, onToggleCollapsed, onFocusFlow, trail, onFocusStep]);

  const togglePlay = useCallback(() => {
    if (playing) {
      stopPlaying();
    } else {
      startPlaying();
    }
  }, [playing, stopPlaying, startPlaying]);

  // Keep DOM focus on the active step so the browser focus ring (and
  // subsequent arrow keys) follow arrow navigation, not the originally
  // clicked button.
  useEffect(() => {
    if (active?.stepIndex == null) return;
    stepButtonRefs.current[active.stepIndex]?.focus({ preventScroll: true });
  }, [active?.stepIndex]);

  return (
    <div>
      {!hideHeader && <div
        onMouseEnter={() => {
          if (isHoverSuppressed?.()) return;
          setHeaderHover(true);
          if (collapsed) scheduleHoverPreview(() => onHoverFlow(trail));
        }}
        onMouseLeave={() => {
          setHeaderHover(false);
          if (collapsed) {
            cancelHoverPreview();
            onLeaveStep();
          }
        }}
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 4,
          padding: '14px 16px',
          // A collapsed row follows the pointer, not the delayed graph preview.
          background: headerHover || (!collapsed && wholeFlowActive) ? hoverBg : 'transparent',
        }}
      >
        <button
          type="button"
          onClick={() => {
            if (collapsed) {
              onToggleCollapsed(trail.id);
              onFocusFlow(trail);
            } else if (active !== null && active.stepIndex === null) {
              // Whole flow already selected → collapse + clear.
              onToggleCollapsed(trail.id);
              onClearFocus();
            } else {
              // Expanded with nothing (or a step) selected → select the whole
              // flow, which deselects any focused step without collapsing.
              onFocusFlow(trail);
            }
          }}
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'flex-start',
            minWidth: 0,
            gap: 8,
            padding: 0,
            border: 'none',
            background: 'transparent',
            textAlign: 'left',
            cursor: 'pointer',
          }}
        >
          <TrailIcon
            change={change}
            size={14}
            strokeWidth={2}
            style={{ flexShrink: 0, marginTop: 3 }}
            color={
              proposed
                ? proposalColor
                : headerHover || (!collapsed && wholeFlowActive)
                  ? theme.colors.primary
                  : muted
            }
          />
          <span
            style={{
              minWidth: 0,
              overflowWrap: 'anywhere',
              fontSize: theme.fontSizes[1],
              fontFamily: theme.fonts.monospace,
              fontWeight: 600,
              lineHeight: '20px',
              color: theme.colors.text,
            }}
          >
            {trail.title}
          </span>
        </button>
        {emphasisCount > 0 && (
          <span
            title={`${emphasisCount} emphasized step${emphasisCount === 1 ? '' : 's'}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              flexShrink: 0,
              marginRight: 4,
              height: 20,
              fontSize: theme.fontSizes[0],
              fontFamily: theme.fonts.monospace,
              color: theme.colors.accent ?? theme.colors.primary ?? muted,
            }}
          >
            <Star size={11} strokeWidth={2} fill="currentColor" />
            {emphasisCount}
          </span>
        )}
        {!collapsed && (
          <>
          {onToggleLayoutFocus && trail.steps.length > 0 && (
            <button
              type="button"
              aria-label={
                layoutFocused
                  ? `Exit focus layout for ${trail.title}`
                  : `Focus layout on ${trail.title}`
              }
              aria-pressed={!!layoutFocused}
              title={
                layoutFocused
                  ? 'Show the full model again'
                  : 'Lay out only this flow’s components'
              }
              onMouseEnter={() => setFocusHover(true)}
              onMouseLeave={() => setFocusHover(false)}
              onClick={(e) => {
                e.stopPropagation();
                onToggleLayoutFocus(trail);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                height: 20,
                width: TRAIL_CONTROL_SIZE,
                padding: 0,
                border: 'none',
                borderRadius: 0,
                background: layoutFocused || focusHover ? theme.colors.border : 'transparent',
                color: layoutFocused || focusHover ? theme.colors.text : muted,
                cursor: 'pointer',
                transition: 'background 120ms ease, color 120ms ease',
              }}
            >
              {layoutFocused ? (
                <Minimize2 size={12} strokeWidth={2} />
              ) : (
                <Focus size={13} strokeWidth={2} />
              )}
            </button>
          )}
          <button
            type="button"
            aria-label={playing ? `Pause ${trail.title} autoplay` : `Play ${trail.title}`}
            title={playing ? 'Pause' : 'Play through steps'}
            onMouseEnter={() => setPlayHover(true)}
            onMouseLeave={() => setPlayHover(false)}
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              height: 20,
              width: TRAIL_CONTROL_SIZE,
              padding: 0,
              border: 'none',
              borderRadius: 0,
              background: playing || playHover ? theme.colors.border : 'transparent',
              color: playing || playHover ? theme.colors.text : muted,
              cursor: 'pointer',
              transition: 'background 120ms ease, color 120ms ease',
            }}
          >
            {playing ? <Pause size={12} strokeWidth={2} /> : <Play size={12} strokeWidth={2} />}
          </button>
          <button
            type="button"
            aria-label={`Collapse ${trail.title}`}
            title="Collapse"
            onMouseEnter={() => setCollapseHover(true)}
            onMouseLeave={() => setCollapseHover(false)}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapsed(trail.id);
              if (active !== null) onClearFocus();
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              height: 20,
              width: TRAIL_CONTROL_SIZE,
              padding: 0,
              border: 'none',
              borderRadius: 0,
              background: collapseHover ? theme.colors.border : 'transparent',
              color: collapseHover ? theme.colors.text : muted,
              cursor: 'pointer',
              transition: 'background 120ms ease, color 120ms ease',
            }}
          >
            <ChevronDown size={14} strokeWidth={2} />
          </button>
          </>
        )}
        {reorder && (
          <span
            role="button"
            tabIndex={-1}
            draggable
            aria-label={`Reorder ${trail.title}`}
            title="Drag to reorder"
            onMouseEnter={() => {
              if (!isHoverSuppressed?.()) setGripHover(true);
            }}
            onMouseLeave={() => setGripHover(false)}
            onDragStart={(e) => reorder.onDragStart(reorder.index, e)}
            onDragEnd={reorder.onDragEnd}
            onClick={(e) => e.stopPropagation()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              flexShrink: 0,
              height: 20,
              padding: 0,
              color: gripHover || reorder.isDragging ? theme.colors.text : muted,
              cursor: reorder.isDragging ? 'grabbing' : 'grab',
              transition: 'color 120ms ease',
            }}
          >
            <GripVertical size={14} strokeWidth={2} />
          </span>
        )}
      </div>}
      {!collapsed && (
        <div
          style={{ display: 'flex', flexDirection: 'column' }}
          onMouseLeave={() => {
            cancelHoverPreview();
            setHoveredStep(null);
            onLeaveStep();
          }}
        >
          {trail.steps.map((step, i) => {
            // A staged variation and the step it would replace are focused as
            // one group, even though the host only names one active step.
            const stepActive =
              (active !== null && active.stepIndex === i) ||
              (focusedVariationStepIndexes?.has(i) ?? false);
            const copied = copiedStep === i;
            const stepKey = emphasisKey(trail.id, step);
            const record = stepEmphasis?.get(stepKey);
            const stepProposed = proposed || (proposedStepKeys?.has(stepKey) ?? false);
            const stepNumber = stepNumberLabels?.get(stepKey) ?? String(i + 1);
            const stepChangeMark = stepChanges?.get(i);
            const stepTone = stepChangeMark ? trailChangeColor(theme, stepChangeMark) : null;
            const display = trailStepDisplay(step, componentByAlias);
            // The original step keeps its row after acceptance; only its
            // annotation is greyed. Its `2a` variation stays beside it.
            const previousStep =
              stepChange?.trailId === trail.id && stepChange.stepIndex === i
                ? stepChange.previous
                : null;
            // Calls nest; uses/data steps sit at their anchor frame's depth.
            const stackDepth = buildTrailStack(
              trail,
              i,
              componentByAlias,
            ).frames.length;
            const stepInset = (hideHeader ? 12 : 16) + Math.max(0, stackDepth - 1) * 10;
            // The guidance body follows step focus: clicking a step opens it,
            // clicking the focused step again returns to the flow. Hover is
            // deliberately not enough — the list would flutter on sweep.
            const guidanceVisible = focusedStepIndex === i && !!record?.guidance;
            return (
              <div
                key={`${trailStepGraphEdgeId(step)}-${i}`}
                style={{ position: 'relative' }}
              >
                {/* The row's absolute star is scoped to
                    this wrapper so the guidance body below cannot stretch
                    them — `top:0;bottom:0` on the outer row would grow their
                    hit area with the markdown block. */}
                <div style={{ position: 'relative' }}>
                <button
                  ref={(el) => {
                    stepButtonRefs.current[i] = el;
                  }}
                  type="button"
                  onMouseEnter={() => {
                    setHoveredStep(i);
                    scheduleHoverPreview(() => onHoverStep(trail, i));
                  }}
                  onClick={(e) => {
                    if (e.metaKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      cancelHoverPreview();
                      copyStep(i);
                      return;
                    }
                    onFocusStep(trail, i);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    minWidth: 0,
                    width: '100%',
                    padding: `14px 36px 14px ${stepInset}px`,
                    textAlign: 'left',
                    borderRadius: 0,
                    border: 'none',
                    outline: 'none',
                    background: stepActive || hoveredStep === i ? hoverBg : 'transparent',
                    cursor: 'pointer',
                    transition: 'background 120ms ease',
                  }}
                >
                  <span
                    role={copied ? 'status' : undefined}
                    aria-label={copied ? 'Copied' : undefined}
                    title={stepChangeMark ? STEP_CHANGE_LABEL[stepChangeMark] : undefined}
                    style={{
                      position: 'relative',
                      flexShrink: 0,
                      width: 14,
                      textAlign: 'center',
                      paddingTop: 1,
                      fontSize: theme.fontSizes[0],
                      fontFamily: theme.fonts.monospace,
                      fontWeight: record || stepTone ? 700 : undefined,
                      color: copied
                        ? theme.colors.primary
                        : stepTone
                          ? stepTone
                          : stepProposed
                            ? proposalColor
                            : record
                              ? EMPHASIS_COLOR
                              : stepActive
                                ? theme.colors.text
                                : muted,
                    }}
                  >
                    {copied ? <Check size={12} strokeWidth={2} aria-hidden /> : stepNumber}
                    {stepChangeMark && stepTone && !copied && (
                      <ChangeBadge
                        change={stepChangeMark}
                        size={14}
                        tone={stepTone}
                        ring={theme.colors.backgroundSecondary ?? theme.colors.background}
                      />
                    )}
                  </span>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                      overflowWrap: 'anywhere',
                      whiteSpace: 'normal',
                    }}
                  >
                    {step.annotation && (
                      <span
                        style={{
                          minWidth: 0,
                          overflowWrap: 'anywhere',
                          fontSize: theme.fontSizes[1],
                          fontFamily: theme.fonts.monospace,
                          color: previousStep
                            ? muted
                            : stepProposed
                              ? proposalColor
                              : theme.colors.primary,
                          lineHeight: 1.35,
                        }}
                      >
                        {step.annotation}
                      </span>
                    )}
                    <span
                      style={{
                        minWidth: 0,
                        overflowWrap: 'anywhere',
                        fontSize: theme.fontSizes[1],
                        fontFamily: theme.fonts.body,
                        color: record ? EMPHASIS_COLOR : theme.colors.text,
                      }}
                    >
                      {display.primary}
                    </span>
                  </span>
                </button>
                {record && (
                  <span
                    aria-hidden
                    title="Key step"
                    style={{
                      position: 'absolute',
                      right: 12,
                      top: 0,
                      bottom: 0,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: 'auto',
                      aspectRatio: '1 / 1',
                      pointerEvents: 'none',
                      color: EMPHASIS_COLOR,
                    }}
                  >
                    <Star size={12} strokeWidth={2} fill={EMPHASIS_COLOR} />
                  </span>
                )}
                </div>
                {guidanceVisible && record?.guidance && (
                  <div
                    style={{
                      // Follow the row inset, number column, and text gap.
                      padding: `2px 12px 10px ${stepInset + 14 + 8}px`,
                      fontSize: theme.fontSizes[0],
                      lineHeight: 1.5,
                    }}
                  >
                    <IndustryMarkdownSlide
                      content={record.guidance}
                      slideIdPrefix={`step-guidance-${trail.id}-${i}`}
                      slideIndex={0}
                      isVisible={true}
                      theme={theme}
                      disableScroll={true}
                      disableBasePadding
                      transparentBackground
                      enableKeyboardScrolling={false}
                      autoFocusOnVisible={false}
                    />
                    {onRemoveStepEmphasis && (
                      <button
                        type="button"
                        onClick={() => onRemoveStepEmphasis(trail, i)}
                        style={{
                          marginTop: 6,
                          padding: 0,
                          border: 'none',
                          background: 'transparent',
                          color: muted,
                          fontFamily: theme.fonts.monospace,
                          fontSize: theme.fontSizes[0],
                          textDecoration: 'underline',
                          cursor: 'pointer',
                        }}
                      >
                        Remove guidance
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface TrailsPanelProps {
  /** Ordered trails — the list renders them in array order. */
  trails: SubsystemTrail[];
  /** Ids of the rows whose step lists are expanded. */
  expandedTrails: Set<string>;
  focusedTrailId: string | null;
  focusedStepIndex: number | null;
  hoveredTrailStep: {
    trailId: string;
    stepIndex: number | null;
  } | null;
  onToggleCollapsed: (tlId: string) => void;
  onFocusFlow: (tl: SubsystemTrail) => void;
  onClearFocus: () => void;
  onFocusStep: (tl: SubsystemTrail, stepIndex: number) => void;
  onHoverStep: (tl: SubsystemTrail, stepIndex: number) => void;
  onHoverFlow: (tl: SubsystemTrail) => void;
  onLeaveStep: () => void;
  /**
   * When set, rows grow a drag grip (and become drop targets) so a drop emits
   * the reordered array. Grips show only while every row is collapsed. Omit
   * for a read-only panel.
   */
  onReorder?: (next: SubsystemTrail[]) => void;
  /** Trail whose components are the only ones laid out on the canvas, if any. */
  layoutFocusedTrailId?: string | null;
  /**
   * Toggle the solo layout for a flow: relayout the canvas with just that
   * flow's components and edges. Omit to hide the per-row focus control.
   */
  onFocusLayout?: (trailId: string) => void;
  /** Host-owned step emphasis augmentations, keyed by trail + claim fingerprint. */
  stepEmphasis?: StepEmphasisMap;
  /** Toggle a step's guidance off. Omit to hide the remove action. */
  onRemoveStepEmphasis?: (tl: SubsystemTrail, stepIndex: number) => void;
  /** Alias → component, for turning hops into human display names. */
  componentByAlias?: TrailComponentLabels;
  /** Slide from the trail list into its steps, without playback controls. */
  drilldown?: boolean;
  /** Files or issues for the selected trail, beneath its shared header. */
  detailContent?: ReactNode;
  /** Host-local trails awaiting confirmation; their icons use proposal color. */
  proposedTrailIds?: Set<string>;
  /**
   * Host-driven emphasis: when set (and non-empty), rows for trails outside it
   * recede. Rows are never hidden or reordered.
   */
  highlightedTrailIds?: ReadonlySet<string>;
  /** What the host says is happening to each trail, by id. Marks the trail's icon. */
  trailChanges?: ReadonlyMap<string, TrailChange>;
  /** What the host says is happening to individual steps: trail id → step index → change. */
  stepChanges?: ReadonlyMap<string, ReadonlyMap<number, TrailChange>>;
  /** Host-local steps awaiting confirmation, keyed by `emphasisKey`. */
  proposedStepKeys?: Set<string>;
  /** Step indexes that belong to one focused variation group, by trail id. */
  focusedVariationStepIndexes?: ReadonlyMap<string, ReadonlySet<number>>;
  /** Display labels overriding the default `i + 1`, keyed by `emphasisKey`. */
  stepNumberLabels?: ReadonlyMap<string, string>;
  /** Host-local before/after view for an accepted step replacement. */
  stepChange?: TrailsStepChange | null;
}

/**
 * The flows panel: a scroll container of `TrailFlow` rows, optionally
 * drag-reorderable. The host owns the array; a drop calls `onReorder` with the
 * next order and the host re-renders with it.
 */
export function TrailsPanel({
  trails,
  expandedTrails,
  focusedTrailId,
  focusedStepIndex,
  hoveredTrailStep,
  onToggleCollapsed,
  onFocusFlow,
  onClearFocus,
  onFocusStep,
  onHoverStep,
  onHoverFlow,
  onLeaveStep,
  onReorder,
  layoutFocusedTrailId,
  onFocusLayout,
  stepEmphasis,
  onRemoveStepEmphasis,
  componentByAlias,
  drilldown = false,
  detailContent,
  proposedTrailIds,
  highlightedTrailIds,
  trailChanges,
  stepChanges,
  proposedStepKeys,
  focusedVariationStepIndexes,
  stepNumberLabels,
  stepChange,
}: TrailsPanelProps) {
  const { theme } = useTheme();
  // Reordering is offered only while every row is collapsed: the compact list
  // is what you drag, and expanded step lists would make drop targets tall and
  // the landing boundary ambiguous.
  const allCollapsed = drilldown || trails.every((w) => !expandedTrails.has(w.id));
  const reorderable = onReorder != null && allCollapsed;
  // Row being dragged, and the gap the pointer is over (boundaries 0..n
  // between rows). The boundary is where the dragged row will be inserted.
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropBoundary, setDropBoundary] = useState<number | null>(null);
  // After a native drag ends the browser fires a mouseenter on whatever sits
  // under the cursor, which would light up a row the user never moved onto.
  // Ignore hover until the pointer actually moves. A ref (not state) so the
  // guard is synchronous — the synthetic event can beat a re-render.
  const suppressHoverRef = useRef(false);
  const hoverClearRef = useRef<(() => void) | null>(null);

  const suppressHoverUntilMove = useCallback(() => {
    suppressHoverRef.current = true;
    if (hoverClearRef.current) return;
    const clear = () => {
      suppressHoverRef.current = false;
      window.removeEventListener('mousemove', clear);
      hoverClearRef.current = null;
    };
    hoverClearRef.current = clear;
    window.addEventListener('mousemove', clear);
  }, []);

  useEffect(
    () => () => {
      if (hoverClearRef.current) {
        window.removeEventListener('mousemove', hoverClearRef.current);
        hoverClearRef.current = null;
      }
    },
    [],
  );

  const resetDrag = useCallback(() => {
    setDragIndex(null);
    setDropBoundary(null);
    suppressHoverUntilMove();
  }, [suppressHoverUntilMove]);

  const handleDragStart = useCallback((index: number, e: ReactDragEvent) => {
    suppressHoverRef.current = false;
    setDragIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    // Firefox requires data to be set for a drag to begin.
    e.dataTransfer.setData('text/plain', String(index));
  }, []);

  // Pick the boundary nearest the pointer: above the row when over its top
  // half, below it when over the bottom half. The line marks that gap, and the
  // drop inserts there — so the indicator always matches the result.
  const handleDragOver = useCallback(
    (e: ReactDragEvent, index: number) => {
      if (dragIndex == null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = e.currentTarget.getBoundingClientRect();
      const below = e.clientY - rect.top > rect.height / 2;
      setDropBoundary(index + (below ? 1 : 0));
    },
    [dragIndex],
  );

  const handleDrop = useCallback(
    (e: ReactDragEvent) => {
      e.preventDefault();
      const boundary = dropBoundary;
      const from = dragIndex ?? Number(e.dataTransfer.getData('text/plain'));
      resetDrag();
      if (!onReorder || boundary == null || !Number.isInteger(from)) return;
      // Removing the dragged row shifts every boundary after it down one.
      const target = reorderTargetIndex(boundary, from);
      if (target === from) return;
      onReorder(reorderTrails(trails, from, target));
    },
    [dragIndex, dropBoundary, onReorder, resetDrag, trails],
  );

  const accent = theme.colors.accent ?? theme.colors.primary ?? theme.colors.text;
  const isHoverSuppressed = useCallback(() => suppressHoverRef.current, []);

  const list = (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        overflowY: 'auto',
        padding: '0 0 12px',
      }}
      onDragEnd={reorderable ? resetDrag : undefined}
    >
      {trails.map((tl, i) => {
        const isDragging = dragIndex === i;
        // One indicator per boundary: a row's top edge for boundaries above it,
        // the last row's bottom edge for the boundary at the very end.
        const showTop = reorderable && dropBoundary === i;
        const showBottom =
          reorderable &&
          i === trails.length - 1 &&
          dropBoundary === trails.length;
        return (
          <div
            key={tl.id}
            data-trail-row={tl.id}
            data-reorder-index={i}
            onDragOver={reorderable ? (e) => handleDragOver(e, i) : undefined}
            onDrop={reorderable ? handleDrop : undefined}
            style={{
              position: 'relative',
              opacity: isDragging
                ? 0.45
                : highlightedTrailIds && highlightedTrailIds.size > 0 && !highlightedTrailIds.has(tl.id)
                  ? 0.35
                  : 1,
              transition: 'opacity 120ms ease',
            }}
          >
            {/* Overlays so the divider/drop line stay visible above the row's
                own (opaque) hover background. Accent paints over the divider. */}
            {i > 0 && (
              <div
                aria-hidden
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 1,
                  background: theme.colors.border,
                  pointerEvents: 'none',
                }}
              />
            )}
            {(showTop || showBottom) && (
              <div
                aria-hidden
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  height: 2,
                  zIndex: 2,
                  background: accent,
                  pointerEvents: 'none',
                  ...(showTop ? { top: 0 } : { bottom: 0 }),
                }}
              />
            )}
            <TrailFlow
              trail={tl}
              collapsed={drilldown || !expandedTrails.has(tl.id)}
              active={
                focusedTrailId === tl.id
                  ? { stepIndex: focusedStepIndex }
                  : hoveredTrailStep?.trailId === tl.id
                    ? { stepIndex: hoveredTrailStep.stepIndex }
                    : null
              }
              focusedStepIndex={focusedTrailId === tl.id ? focusedStepIndex : null}
              onToggleCollapsed={drilldown ? () => {} : onToggleCollapsed}
              onFocusFlow={onFocusFlow}
              onClearFocus={onClearFocus}
              onFocusStep={onFocusStep}
              onHoverStep={onHoverStep}
              onHoverFlow={onHoverFlow}
              onLeaveStep={onLeaveStep}
              reorder={
                reorderable
                  ? {
                      index: i,
                      isDragging,
                      onDragStart: handleDragStart,
                      onDragEnd: resetDrag,
                    }
                  : undefined
              }
              dragActive={dragIndex != null}
              isHoverSuppressed={isHoverSuppressed}
              componentByAlias={componentByAlias}
              layoutFocused={layoutFocusedTrailId === tl.id}
              onToggleLayoutFocus={
                onFocusLayout ? (t) => onFocusLayout(t.id) : undefined
              }
              stepEmphasis={stepEmphasis}
              onRemoveStepEmphasis={onRemoveStepEmphasis}
              proposed={proposedTrailIds?.has(tl.id) ?? false}
              change={trailChanges?.get(tl.id)}
              stepChanges={stepChanges?.get(tl.id)}
              proposedStepKeys={proposedStepKeys}
              focusedVariationStepIndexes={focusedVariationStepIndexes?.get(tl.id)}
              stepNumberLabels={stepNumberLabels}
              stepChange={stepChange}
            />
          </div>
        );
      })}
    </div>
  );

  if (!drilldown) return list;

  return (
    <TrailStepsNav
      trails={trails}
      focusedTrailId={focusedTrailId}
      focusedStepIndex={focusedStepIndex}
      hoveredTrailStep={hoveredTrailStep}
      onFocusFlow={onFocusFlow}
      onClearFocus={onClearFocus}
      onFocusStep={onFocusStep}
      onHoverStep={onHoverStep}
      onHoverFlow={onHoverFlow}
      onLeaveStep={onLeaveStep}
      componentByAlias={componentByAlias}
      listContent={list}
      detailContent={detailContent}
      proposedTrailIds={proposedTrailIds}
      trailChanges={trailChanges}
      renderSteps={(trail) => (
        <TrailFlow
          key={trail.id}
          trail={trail}
          collapsed={false}
          hideHeader
          active={
            focusedTrailId === trail.id
              ? { stepIndex: focusedStepIndex }
              : hoveredTrailStep?.trailId === trail.id
                ? { stepIndex: hoveredTrailStep.stepIndex }
                : null
          }
          focusedStepIndex={focusedTrailId === trail.id ? focusedStepIndex : null}
          onToggleCollapsed={onToggleCollapsed}
          onFocusFlow={onFocusFlow}
          onClearFocus={onClearFocus}
          onFocusStep={onFocusStep}
          onHoverStep={onHoverStep}
          onHoverFlow={onHoverFlow}
          onLeaveStep={onLeaveStep}
          componentByAlias={componentByAlias}
          stepEmphasis={stepEmphasis}
          onRemoveStepEmphasis={onRemoveStepEmphasis}
          proposed={proposedTrailIds?.has(trail.id) ?? false}
          stepChanges={stepChanges?.get(trail.id)}
          proposedStepKeys={proposedStepKeys}
          focusedVariationStepIndexes={focusedVariationStepIndexes?.get(trail.id)}
          stepNumberLabels={stepNumberLabels}
          stepChange={stepChange}
        />
      )}
    />
  );
}
