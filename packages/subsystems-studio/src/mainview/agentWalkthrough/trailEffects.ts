/**
 * What a proposal does to the trails of the open model, as a rule shared by the overview
 * (which lists the effects) and the walkthrough's graph (which marks them). Pure.
 */

import type { SubsystemTrail, SubsystemTrailStepHistory } from "@principal-ai/subsystems-react";

export type RemovalEffect = {
	trail: SubsystemTrail;
	/** Gone if every step touched the component, otherwise shortened. */
	kind: "remove-trail" | "change-trail";
	/** Indexes of the trail's current steps that touch the component. */
	touching: number[];
};

/**
 * The trails a component removal affects. Counts steps already dropped by an accepted
 * removal (kept in `stepHistory`), so the answer is the same before and after the decision.
 */
export function trailsAffectedByRemoval(
	trails: readonly SubsystemTrail[],
	stepHistory: readonly SubsystemTrailStepHistory[],
	alias: string,
): RemovalEffect[] {
	const out: RemovalEffect[] = [];
	for (const trail of trails) {
		const touching: number[] = [];
		trail.steps.forEach((step, index) => {
			if (step.from === alias || step.to === alias) touching.push(index);
		});
		const dropped = stepHistory.filter(
			(h) =>
				h.kind === "removed" &&
				h.trailId === trail.id &&
				(h.previous.from === alias || h.previous.to === alias),
		).length;
		if (touching.length + dropped === 0) continue;
		const remaining = trail.steps.length - touching.length;
		out.push({ trail, kind: remaining === 0 ? "remove-trail" : "change-trail", touching });
	}
	return out;
}

/**
 * Which components gain or lose their place in a trail that is being edited. `stay` are the
 * steps the edit leaves alone, `lose` the steps it drops, `gain` the steps it brings in.
 *
 * A component only in dropped steps leaves the flow (`removed`); one only in new steps joins it
 * (`added`). One that keeps any step, or that is both dropped from and brought into the flow, is
 * unchanged and gets no mark. This is a component's place in the edited flow, not its place in
 * the model — a component the model really adds or removes is marked separately, and wins.
 */
export function participationMarks(parts: {
	stay: readonly { from: string; to: string }[];
	lose: readonly { from: string; to: string }[];
	gain: readonly { from: string; to: string }[];
}): Map<string, "added" | "removed"> {
	const aliases = (steps: readonly { from: string; to: string }[]) =>
		new Set(steps.flatMap((s) => [s.from, s.to]));
	const stay = aliases(parts.stay);
	const lose = aliases(parts.lose);
	const gain = aliases(parts.gain);
	const marks = new Map<string, "added" | "removed">();
	for (const alias of lose) if (!stay.has(alias) && !gain.has(alias)) marks.set(alias, "removed");
	for (const alias of gain) if (!stay.has(alias) && !lose.has(alias)) marks.set(alias, "added");
	return marks;
}
