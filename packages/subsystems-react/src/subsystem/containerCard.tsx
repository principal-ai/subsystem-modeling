/**
 * The shared card vocabulary a container draws with — on the C4 canvas as a
 * `C4NodeCard`, and on the component graph as a process / package frame.
 *
 * Both canvases draw the same two rows at the top of a container: the label
 * (two lines, kind glyph on the right) and the technology row (brand mark,
 * technology, member count). Keeping the rows and their metrics here is what
 * lets the two cards read as one notation, and what keeps each card's chrome a
 * known quantity for the layout that has to reserve room for it.
 */

import { Fragment } from 'react';
import { useTheme } from '@principal-ade/industry-theme';
import type { LucideIcon } from 'lucide-react';
import { TechMark } from './techIcons';
import type { TechBrand } from './techIcons';

export * from './containerMetrics';
import { LABEL_SLOT_H, TECH_SLOT_H } from './containerMetrics';


/** Split path-like labels at `/`, keeping each segment (and its slash) together. */
export function containerLabelChunks(label: string): Array<{
  text: string;
  pathSegment: boolean;
  breakAfter: boolean;
}> {
  return label.split(/(\s+)/).flatMap((part): Array<{
    text: string;
    pathSegment: boolean;
    breakAfter: boolean;
  }> => {
    if (!part.includes('/') || /^\s+$/.test(part)) {
      return [{ text: part, pathSegment: false, breakAfter: false }];
    }
    const segments = part.split('/');
    return segments.map((segment, index) => ({
      text: `${segment}${index < segments.length - 1 ? '/' : ''}`,
      pathSegment: true,
      breakAfter: index < segments.length - 1,
    }));
  });
}

export interface ContainerCardHeaderProps {
  label: string;
  /** The kind glyph beside the label — a container's sort, a package's mark. */
  Icon?: LucideIcon;
  /** Accessible name for the glyph. */
  iconLabel?: string;
  /** The border colour; the glyph takes it so the two read as one accent. */
  color: string;
  /** Override for the kind glyph colour; defaults to `color`. */
  iconColor?: string;
  /** The technology row's text. Empty hides the text but not the row. */
  topLabel?: string;
  /** The official technology mark, when we hold one. */
  brand?: TechBrand;
  /**
   * Whether the technology row is pinned to `TECH_SLOT_H`. A container always has
   * one (at minimum its member count); a person never does, and its row stays
   * zero-height so the description gets the line.
   */
  hasTechRow: boolean;
  /** Right-aligned count in the technology row — how many members the box groups. */
  count?: { value: number; Icon: LucideIcon };
  /** Centre the rows (components, people) instead of left-aligning them. */
  centered?: boolean;
}

/**
 * The two rows at the top of every container card: label, then technology.
 *
 * Heights are pinned (`LABEL_SLOT_H`, `TECH_SLOT_H`) so the rows land at the same
 * y on every card and the chrome below them can be reserved exactly — see
 * `OPEN_HEADER_PAD`.
 */
export function ContainerCardHeader({
  label,
  Icon,
  iconLabel,
  color,
  iconColor,
  topLabel,
  brand,
  hasTechRow,
  count,
  centered = false,
}: ContainerCardHeaderProps) {
  const { theme } = useTheme();
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  return (
    <>
      {/* The label row: the name, then the kind mark. Two lines rather than an
          ellipsis — a truncated label hides the very thing that distinguishes
          two containers from each other. The fixed height reserves both lines
          even for a one-line label, so the row below sits at the same y on
          every card. */}
      <span
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: centered ? 'center' : 'space-between',
          gap: 6,
          height: LABEL_SLOT_H,
          // Without this the slot shrinks when the content exceeds the card's fixed
          // height, and `descriptionLineBudget`'s chrome stops being the chrome —
          // measured at 39.11px instead of 40 the moment the description ran long.
          flexShrink: 0,
          minWidth: 0,
        }}
      >
        <span
          style={{
            fontFamily: theme.fonts.body,
            fontWeight: 600,
            fontSize: theme.fontSizes[2],
            color: theme.colors.text,
            lineHeight: 1.25,
            maxHeight: LABEL_SLOT_H,
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            textAlign: centered ? 'center' : 'left',
            minWidth: 0,
          }}
        >
          {containerLabelChunks(label).map((chunk, index) => (
            <Fragment key={index}>
              {chunk.pathSegment ? (
                <span style={{ whiteSpace: 'nowrap' }}>{chunk.text}</span>
              ) : (
                chunk.text
              )}
              {chunk.breakAfter && <wbr />}
            </Fragment>
          ))}
        </span>
        {Icon && (
          <span
            aria-label={iconLabel}
            style={{
              display: 'inline-flex',
              flexShrink: 0,
              color: iconColor ?? color,
              // Nudge down so the glyph optically centres on the first text line.
              marginTop: 3,
            }}
          >
            <Icon size={16} strokeWidth={2.25} />
          </span>
        )}
      </span>
      {/* The technology row: the brand mark when we hold the official one, then
          the technology. Right-aligned, the number of members the box groups. */}
      <span
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: centered ? 'center' : 'space-between',
          gap: 6,
          fontFamily: theme.fonts.monospace,
          fontSize: theme.fontSizes[0],
          color: muted,
          letterSpacing: 0.5,
          textTransform: 'uppercase',
          minWidth: 0,
          // Pinned, like the label slot above it: an empty row would otherwise be
          // zero-height and the description budget would have to guess which cards
          // have a technology row. Empty stays zero — a person has no technology.
          ...(hasTechRow ? { height: TECH_SLOT_H, flexShrink: 0 } : {}),
        }}
      >
        {topLabel && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            {brand && <TechMark brand={brand} />}
            <span
              style={{
                fontWeight: 600,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                minWidth: 0,
              }}
            >
              {topLabel}
            </span>
          </span>
        )}
        {count && (
          <span
            style={{
              flexShrink: 0,
              letterSpacing: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            {count.value}
            <count.Icon size={12} strokeWidth={2.25} />
          </span>
        )}
      </span>
    </>
  );
}
