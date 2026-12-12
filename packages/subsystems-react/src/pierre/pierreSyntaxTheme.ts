/**
 * Pierre syntax theme names — aligned with @pierre/diffs DEFAULT_THEMES.
 */

export type PierreSyntaxThemeName = 'pierre-dark' | 'pierre-light';

export const PIERRE_DEFAULT_SYNTAX_THEMES = {
  dark: 'pierre-dark',
  light: 'pierre-light',
} as const satisfies Record<'dark' | 'light', PierreSyntaxThemeName>;

/** Pick pierre-dark / pierre-light from the theme's `appearance`. */
export function resolvePierreSyntaxThemeName(appearance: 'light' | 'dark'): PierreSyntaxThemeName {
  return PIERRE_DEFAULT_SYNTAX_THEMES[appearance];
}
