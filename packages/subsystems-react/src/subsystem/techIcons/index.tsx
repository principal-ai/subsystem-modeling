/**
 * Technology marks — official brand SVGs, vendored one per file, matched
 * against an element's free-text `technology`.
 *
 * The rule is deliberately strict: if we do not hold the official mark for a
 * technology, the slot stays empty. We do not substitute a generic glyph or a
 * lookalike — a wrong logo is worse than none. Adding a brand is dropping its
 * SVG in this folder and adding one row to `TECH_BRANDS`.
 *
 * Brand logos remain the property of their owners and are used for
 * identification only, under each owner's trademark policy.
 */

import type { TechBrand } from './brands';

export * from './brands';

/** A brand mark sized to the top row. Full-colour, not tinted by state. */
export function TechMark({
  brand,
  size = 14,
  showTitle = true,
  color,
}: {
  brand: Pick<TechBrand, 'name' | 'source' | 'svg' | 'monochrome'>;
  size?: number;
  /**
   * Text colour of the surface, for a monochrome mark. Ignored by full-colour
   * marks, which carry their own fills.
   */
  color?: string;
  /** Render the attribution tooltip. Off inside rows that already explain themselves. */
  showTitle?: boolean;
}) {
  return (
    <span
      {...(showTitle ? { title: `${brand.name} — ${brand.source}` } : {})}
      aria-label={brand.name}
      style={{
        display: 'inline-flex',
        width: size,
        height: size,
        flexShrink: 0,
        ...(brand.monochrome && color ? { color } : {}),
      }}
      // The SVG is a static, vendored string — never user input.
      dangerouslySetInnerHTML={{ __html: brand.svg }}
    />
  );
}
