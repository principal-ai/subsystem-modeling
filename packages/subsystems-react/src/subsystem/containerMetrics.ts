/**
 * The measurements a container card is built from, and that the graph layout
 * reserves room with.
 *
 * Kept in a file with no React in it so the layout can be loaded where there is
 * no DOM (a server, a phone). `containerCard.tsx` re-exports everything here.
 */

/**
 * Card box for a container: a wide rectangle. A container carries four things
 * at once (technology row, label, description, and the notation gap it still
 * has), and a strip would force the last two to wrap hard.
 */
export const NODE_W = 250;
export const NODE_H = 150;

/**
 * Fixed label slot, so the description below sits at the same y on every card
 * even when a label is one line rather than two.
 */
export const LABEL_SLOT_H = 40;

/**
 * The technology row's height, pinned for the same reason as the label slot: the
 * row is a line of text plus an optional 16px brand mark, so its natural height
 * depends on which of those are present. Pinning it makes the card's chrome a
 * known quantity, which is what lets `descriptionLineBudget` say how many
 * description lines fit — and lets the footer pad and the header pad agree about
 * where the card's content actually ends.
 */
export const TECH_SLOT_H = 18;

/** The card's own vertical padding (`padding: '10px 12px'`). */
export const CARD_PAD_Y = 10;

/** The card's own horizontal padding. */
export const CARD_PAD_X = 12;

/** The card's flex `gap`, between each of its rows. */
export const CARD_GAP = 3;

/**
 * Breathing room between a grown container's own chrome and the components nested
 * inside it.
 *
 * The description is hidden while grown, so the components land where the
 * description would have been — immediately under the technology row. Without
 * this the gap is the width of one row gap, which reads as the components being
 * crowded against the header while the sides and footer sit `OPEN_SIDE_PAD` away.
 * This is not chrome: nothing is drawn in it.
 */
export const OPEN_HEADER_AIR = 16;

/**
 * Space a *grown* container reserves above its nested components: the card's own
 * padding, its label slot, its technology row, the gaps between them, and a little
 * air. The description is hidden while grown, so it is not part of this.
 *
 * Derived from the same constants the card is built from, rather than written as
 * a literal, so it cannot drift from `descriptionLineBudget` — which subtracts
 * exactly this chrome (and no air) to decide how much description a closed card
 * can show. Those two disagreeing is how a card ends up taller than the box ELK
 * laid out for it.
 *
 * The graph hands this to ELK as the compound parent's top padding rather than
 * nudging the children down itself — so the parent's size and the children's
 * placement are still one ELK fit, not our arithmetic layered on top of it.
 */
export const OPEN_HEADER_PAD =
  CARD_PAD_Y * 2 + LABEL_SLOT_H + CARD_GAP + TECH_SLOT_H + CARD_GAP + OPEN_HEADER_AIR;

/**
 * The drill-down affordance, in the card's own box. Extracted from the button's
 * style so the reserved footer cannot drift from the thing it is reserving for —
 * the two numbers are the same number.
 */
export const TOGGLE_SIZE = 22;
export const TOGGLE_INSET = 6;

/**
 * Space a *grown* container reserves below its nested components, so the last row
 * does not sit under the collapse affordance.
 *
 * The toggle is absolutely positioned, so it takes no space in the card's flow and
 * ELK knows nothing about it: without this the parent is fitted to its children
 * alone and the final row is drawn straight through the button. Reserving the
 * toggle's own reach plus a little air keeps that an ELK fit too, rather than
 * something we nudge afterwards.
 */
export const OPEN_FOOTER_PAD = TOGGLE_INSET + TOGGLE_SIZE + 8;

/**
 * Space a *grown* container reserves to the left and right of its nested
 * components.
 *
 * Deliberately the footer's number rather than its own: the nested cards should
 * sit in one uniform inset, not a wider one at the bottom than at the sides. Both
 * are wider than the card's own 12px text inset — the label and technology row are
 * the container's chrome and sit flush with its padding, while the nested cards
 * are separate boxes it contains, and at the same inset they read as part of that
 * chrome rather than held inside it.
 */
export const OPEN_SIDE_PAD = OPEN_FOOTER_PAD;
