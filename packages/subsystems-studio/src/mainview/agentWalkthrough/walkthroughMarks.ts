/**
 * The marks on the walkthrough's graph for what proposals do to the open model's trails: a
 * trail is added, removed or changed, and which of its steps are the edit. The same
 * colour-and-badge language as a proposal's synthetic view (`projectProposal`), derived from
 * the walkthrough state. Pure.
 *
 * Two sources: the single-proposal events (`propose-trail`, `-step`, `-component`,
 * `-component-removal`), and a change's proposals that land on the open model. A declined
 * proposal marks nothing. Where several proposals touch the same trail or step, the most
 * severe mark wins (removed over changed over added), as in the overview.
 */

import {
	trailStepGraphEdgeId,
	type SubsystemTrail,
	type TrailChange,
} from "@principal-ai/subsystems-react";
import type { WalkthroughState } from "./agentWalkthroughReducer";
import { trailsAffectedByRemoval } from "./trailEffects";

export type WalkthroughMarks = {
	trailChanges: Map<string, TrailChange>;
	/** Trail id → step index → change. */
	stepChanges: Map<string, Map<number, TrailChange>>;
	/** Component alias → added or removed. */
	componentChanges: Map<string, TrailChange>;
};

const SEVERITY: TrailChange[] = ["removed", "changed", "added"];
const stronger = (current: TrailChange | undefined, next: TrailChange): TrailChange =>
	current === undefined || SEVERITY.indexOf(next) < SEVERITY.indexOf(current) ? next : current;

export function deriveWalkthroughMarks(
	state: WalkthroughState,
	openModelId: string,
	/** The trails the graph shows, including a staged step's inserted variation. */
	visibleTrails: readonly SubsystemTrail[],
): WalkthroughMarks {
	const marks: WalkthroughMarks = {
		trailChanges: new Map(),
		stepChanges: new Map(),
		componentChanges: new Map(),
	};
	// A scoped walkthrough shows a composed model with namespaced ids, not the open model.
	if (state.walkthrough?.rebased) return marks;

	const markTrail = (id: string, change: TrailChange) =>
		marks.trailChanges.set(id, stronger(marks.trailChanges.get(id), change));
	const markStep = (id: string, index: number, change: TrailChange) => {
		let steps = marks.stepChanges.get(id);
		if (!steps) marks.stepChanges.set(id, (steps = new Map()));
		steps.set(index, stronger(steps.get(index), change));
	};
	const markComponent = (alias: string, change: TrailChange) =>
		marks.componentChanges.set(alias, stronger(marks.componentChanges.get(alias), change));
	const onScreen = new Map(visibleTrails.map((t) => [t.id, t]));

	// A reference to a component in the open model may be written `openModelId::alias`.
	const prefix = `${openModelId}::`;
	const local = (ref: string) => (ref.startsWith(prefix) ? ref.slice(prefix.length) : ref);

	// ---- Single-proposal events.
	if (!state.change && state.lastDecision !== "rejected") {
		if (state.pendingTrail && onScreen.has(state.pendingTrail.id)) {
			markTrail(state.pendingTrail.id, "added");
		}
		if (state.pendingComponent) markComponent(state.pendingComponent.alias, "added");
		if (state.pendingStep && onScreen.has(state.pendingStep.trailId)) {
			// The variation sits right after the step it replaces: that step is the one being
			// replaced, the variation the one that is new.
			const { trailId, stepIndex } = state.pendingStep;
			markTrail(trailId, "changed");
			markStep(trailId, stepIndex, "removed");
			markStep(trailId, stepIndex + 1, "added");
		}
		if (state.pendingRemoval) {
			markComponent(state.pendingRemoval, "removed");
			for (const { trail, kind, touching } of trailsAffectedByRemoval(
				state.trails,
				state.stepHistory,
				state.pendingRemoval,
			)) {
				markTrail(trail.id, kind === "remove-trail" ? "removed" : "changed");
				// Once accepted those steps are gone (a ghost in the graph); while staged they are the edit.
				if (!state.lastDecision) for (const index of touching) markStep(trail.id, index, "removed");
			}
		}
	}

	// ---- A change's proposals that land on the open model.
	for (const proposal of state.change?.proposals ?? []) {
		const delta = proposal.delta;
		if (proposal.status === "rejected" || delta.modelId !== openModelId) continue;
		if (delta.kind === "trail-replace") {
			const before = onScreen.get(delta.beforeTrailId);
			if (!before) continue;
			markTrail(before.id, "changed");
			// The old steps the replacement drops are the edit on this side.
			const kept = new Set(
				delta.afterTrail.steps.map((s) =>
					trailStepGraphEdgeId({ from: local(s.from), to: local(s.to), mechanism: s.mechanism }),
				),
			);
			before.steps.forEach((step, index) => {
				if (!kept.has(trailStepGraphEdgeId(step))) markStep(before.id, index, "removed");
			});
		} else if (delta.kind === "component-remove") {
			markComponent(local(delta.componentAlias), "removed");
			for (const { trail, kind, touching } of trailsAffectedByRemoval(
				state.trails,
				state.stepHistory,
				local(delta.componentAlias),
			)) {
				markTrail(trail.id, kind === "remove-trail" ? "removed" : "changed");
				for (const index of touching) markStep(trail.id, index, "removed");
			}
		}
		// A component add brings a new trail, which is not one of the open model's: nothing to mark here.
	}
	return marks;
}
