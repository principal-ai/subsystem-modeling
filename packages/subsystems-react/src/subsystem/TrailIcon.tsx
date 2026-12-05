import type { CSSProperties } from 'react';
import { Minus, Plus, Route } from 'lucide-react';
import { useTheme } from '@principal-ade/industry-theme';

/**
 * What a host says it does to a trail, deliberately coarse: the trail is new
 * (`added`), gone (`removed`), or changed in some way (`changed`). Hosts use it
 * to show a proposed or applied change in the Trails list.
 */
export type TrailChange = 'added' | 'removed' | 'changed';

const CHANGE_LABEL: Record<TrailChange, string> = {
  added: 'Added trail',
  removed: 'Removed trail',
  changed: 'Changed trail',
};

type Theme = ReturnType<typeof useTheme>['theme'];

/** The colour for a change: green added, red removed, yellow changed. */
export function trailChangeColor(theme: Theme, change: TrailChange): string {
  return change === 'added'
    ? (theme.colors.success ?? '#22c55e')
    : change === 'removed'
      ? (theme.colors.error ?? '#ef4444')
      : (theme.colors.warning ?? '#eab308');
}

/** A proposed addition's green — brighter than the theme's success tone, which
 *  reads dull as a badge outline or a thin dashed edge on the dark canvas. */
export const PROPOSED_ADD_COLOR = '#22c55e';

/**
 * Colour for what a proposal does: green add, yellow change, red removal. Change
 * and removal share the trail-change tones; an addition uses the brighter green.
 */
export function proposalActionColor(
  theme: Theme,
  action: 'add' | 'change' | 'remove',
): string {
  if (action === 'add') return PROPOSED_ADD_COLOR;
  return trailChangeColor(theme, action === 'change' ? 'changed' : 'removed');
}

/**
 * The small corner badge for a change — + added, − removed, a plain dot changed —
 * so the meaning does not rest on colour alone. Position it over a relatively
 * positioned parent of `size`; `ring` is the surface colour it sits on.
 */
export function ChangeBadge({
  change,
  size,
  tone,
  ring,
}: {
  change: TrailChange;
  size: number;
  tone: string;
  ring: string;
}) {
  const badge = Math.max(8, Math.round(size * 0.55));
  return (
    <span
      aria-hidden
      style={{
        position: 'absolute',
        right: -badge / 3,
        bottom: -badge / 3,
        width: badge,
        height: badge,
        borderRadius: '50%',
        background: tone,
        color: ring,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: `0 0 0 1px ${ring}`,
        pointerEvents: 'none',
      }}
    >
      {change === 'added' ? (
        <Plus size={badge - 2} strokeWidth={4} />
      ) : change === 'removed' ? (
        <Minus size={badge - 2} strokeWidth={4} />
      ) : null}
    </span>
  );
}

/**
 * The trail icon. With a `change` it is drawn in that change's colour with a
 * corner badge. Without one it is exactly the plain icon.
 */
export function TrailIcon({
  change,
  size = 14,
  strokeWidth = 2,
  color,
  style,
}: {
  change?: TrailChange;
  size?: number;
  strokeWidth?: number;
  /** Colour of the plain icon; a change overrides it. */
  color?: string;
  style?: CSSProperties;
}) {
  const { theme } = useTheme();
  if (!change) {
    return <Route size={size} strokeWidth={strokeWidth} aria-hidden style={{ ...style, color }} />;
  }
  const tone = trailChangeColor(theme, change);
  // The badge sits on the icon's corner, ringed in the panel colour to separate the two.
  const ring = theme.colors.backgroundSecondary ?? theme.colors.background;
  return (
    <span
      role="img"
      aria-label={CHANGE_LABEL[change]}
      style={{
        position: 'relative',
        display: 'inline-flex',
        width: size,
        height: size,
        ...style,
        color: tone,
      }}
    >
      <Route size={size} strokeWidth={strokeWidth} aria-hidden />
      <ChangeBadge change={change} size={size} tone={tone} ring={ring} />
    </span>
  );
}
