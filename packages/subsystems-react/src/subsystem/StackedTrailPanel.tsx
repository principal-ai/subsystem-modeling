import type { CSSProperties, ReactNode } from 'react';
import { useTheme } from '@principal-ade/industry-theme';
import type { SubsystemComponent, SubsystemTrail } from '@principal-ai/subsystems-core';

/**
 * StackedTrailPanel — the trail under the graph on a narrow screen.
 *
 * Where there is no room for a list of steps beside the graph, the graph takes
 * the full width and this panel sits under it with one stop at a time: first
 * the trail as a whole, then each of its steps. Previous and Next walk every
 * trail in order, so the last step of one trail leads to the next trail.
 */

export interface StackedTrailPanelProps {
  trails: SubsystemTrail[];
  /** The trail shown. With none focused, the first trail is shown as a whole. */
  trailId: string | null;
  /** The step shown, or `null` for the trail as a whole. */
  stepIndex: number | null;
  /** What the model is about, said under the first trail's title before any step is chosen. */
  description?: ReactNode;
  componentByAlias: ReadonlyMap<string, SubsystemComponent>;
  onShowTrail: (trail: SubsystemTrail) => void;
  onShowStep: (trail: SubsystemTrail, stepIndex: number) => void;
}

export function StackedTrailPanel({
  trails,
  trailId,
  stepIndex,
  description,
  componentByAlias,
  onShowTrail,
  onShowStep,
}: StackedTrailPanelProps) {
  const { theme } = useTheme();
  const found = trails.findIndex((candidate) => candidate.id === trailId);
  const trailIndex = found < 0 ? 0 : found;
  const trail = trails[trailIndex];
  if (!trail) return null;
  const step = stepIndex == null ? undefined : trail.steps[stepIndex];
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const nameOf = (alias: string) => componentByAlias.get(alias)?.name ?? alias;

  const previous = (): (() => void) | null => {
    if (step && stepIndex != null) {
      return stepIndex > 0 ? () => onShowStep(trail, stepIndex - 1) : () => onShowTrail(trail);
    }
    const before = trails[trailIndex - 1];
    if (!before) return null;
    return before.steps.length > 0
      ? () => onShowStep(before, before.steps.length - 1)
      : () => onShowTrail(before);
  };
  const next = (): (() => void) | null => {
    const following = step && stepIndex != null ? stepIndex + 1 : 0;
    if (following < trail.steps.length) return () => onShowStep(trail, following);
    const after = trails[trailIndex + 1];
    return after ? () => onShowTrail(after) : null;
  };
  const goPrevious = previous();
  const goNext = next();

  const button = (enabled: boolean, primary: boolean): CSSProperties => ({
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    border: `1px solid ${primary && enabled ? theme.colors.primary : theme.colors.border}`,
    background: primary && enabled ? theme.colors.primary : 'transparent',
    color: primary && enabled ? theme.colors.background : theme.colors.text,
    opacity: enabled ? 1 : 0.4,
    fontFamily: theme.fonts.body,
    fontSize: theme.fontSizes[2],
    fontWeight: 600,
    cursor: enabled ? 'pointer' : 'default',
  });

  return (
    <section
      aria-label="Trail steps"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '12px 16px 14px',
        fontFamily: theme.fonts.body,
        color: theme.colors.text,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, fontSize: theme.fontSizes[1], color: muted }}>
        <span style={{ flexShrink: 0 }} aria-live="polite">
          {trails.length > 1 ? `Trail ${trailIndex + 1} of ${trails.length}` : 'Trail'}
          {step && stepIndex != null ? ` · Step ${stepIndex + 1} of ${trail.steps.length}` : ` · ${trail.steps.length} ${trail.steps.length === 1 ? 'step' : 'steps'}`}
        </span>
        {step && (
          <span style={{ minWidth: 0, marginLeft: 'auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {trail.title}
          </span>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {step ? (
          <>
            <p style={{ margin: 0, fontSize: theme.fontSizes[2], lineHeight: 1.45 }}>
              {step.annotation ?? `${nameOf(step.from)} ${step.mechanism} ${nameOf(step.to)}`}
            </p>
            {step.annotation && (
              <p style={{ margin: 0, fontFamily: theme.fonts.monospace, fontSize: theme.fontSizes[1], color: muted, overflowWrap: 'anywhere' }}>
                {nameOf(step.from)} <span style={{ color: theme.colors.primary }}>{step.mechanism}</span> {nameOf(step.to)}
              </p>
            )}
          </>
        ) : (
          <>
            <h3 style={{ margin: 0, fontFamily: theme.fonts.monospace, fontSize: theme.fontSizes[2], fontWeight: 600, overflowWrap: 'anywhere' }}>
              {trail.title}
            </h3>
            {description && trailIndex === 0 && (
              <div style={{ fontSize: theme.fontSizes[1], lineHeight: 1.45, color: theme.colors.textSecondary }}>{description}</div>
            )}
          </>
        )}
      </div>

      <div style={{ flexShrink: 0, display: 'flex', gap: 10 }}>
        <button type="button" disabled={!goPrevious} onClick={goPrevious ?? undefined} style={button(goPrevious != null, false)}>
          Previous
        </button>
        <button type="button" disabled={!goNext} onClick={goNext ?? undefined} style={button(goNext != null, true)}>
          {step || trail.steps.length === 0 ? 'Next' : 'Start'}
        </button>
      </div>
    </section>
  );
}
