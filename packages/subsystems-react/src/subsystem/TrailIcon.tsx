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

/**
 * The trail icon. With a `change` it is drawn in that change's colour (green,
 * red, yellow) with a small badge — + for added, − for removed, a plain dot for
 * changed — so the meaning does not rest on colour alone. Without one it is
 * exactly the plain icon.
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
  const tone =
    change === 'added'
      ? (theme.colors.success ?? '#22c55e')
      : change === 'removed'
        ? (theme.colors.error ?? '#ef4444')
        : (theme.colors.warning ?? '#eab308');
  // The badge sits on the icon's corner, ringed in the panel colour to separate the two.
  const ring = theme.colors.backgroundSecondary ?? theme.colors.background;
  const badge = Math.max(8, Math.round(size * 0.55));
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
        }}
      >
        {change === 'added' ? (
          <Plus size={badge - 2} strokeWidth={4} />
        ) : change === 'removed' ? (
          <Minus size={badge - 2} strokeWidth={4} />
        ) : null}
      </span>
    </span>
  );
}
