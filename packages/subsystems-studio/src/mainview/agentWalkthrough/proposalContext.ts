/**
 * Projects one proposal into a synthetic model: the trails it cites as context,
 * from however many source models, plus the proposal's own change. Pure — the
 * result is `{ components, trails }` plus the decoration props the graph needs,
 * built fresh from loaded source models and never persisted.
 *
 * Every component alias and trail id is namespaced as `modelId::name`, so two
 * models that both have a `ui` or a `store` cannot collide. A step may name a
 * component in another model as `modelId::alias`; a bare alias means the
 * model that owns the trail. A bare alias that does not resolve there falls
 * back to the only model that has it, and is reported as unresolved otherwise.
 *
 * Scope is per proposal: its context trails and its own change only — not the
 * union of the whole change's proposals. Trail titles are left as authored; the
 * model a trail belongs to is its id's prefix (`modelOfTrail`), which the view
 * surfaces through hover rather than by suffixing titles.
 */

import {
	stepClaimKey,
	trailStepGraphEdgeId,
	type SubsystemComponent,
	type SubsystemTrail,
	type SubsystemTrailStep,
	type SubsystemTrailStepHistory,
} from "@principal-ai/subsystems-react";
import type { HostProposal } from "../../shared/agentWalkthroughEvents";
import { createComposer, modelOfTrail, qualify, type ContextSourceModel } from "./composeModel";

export type ProposalCitation = {
	modelId: string;
	modelTitle: string;
	/** The cited step's own label from the proposal. */
	label: string;
};

/**
 * What the proposal does to a trail in this view, as in the overview: it is new, gone, or
 * changed (replaced, a step changed, a component removal shortened it). Deliberately coarse.
 */
export type TrailChange = "added" | "removed" | "changed";

export type ProjectedProposal = {
	title: string;
	description: string;
	components: SubsystemComponent[];
	trails: SubsystemTrail[];
	proposedTrailIds: Set<string>;
	/** What the proposal does to each trail it touches, by projected trail id. */
	trailChanges: Map<string, TrailChange>;
	/**
	 * Which steps of those trails are the edit: projected trail id → step index → change.
	 * Steps the proposal leaves alone are not listed.
	 */
	stepChanges: Map<string, Map<number, TrailChange>>;
	/** What the proposal does to each component, by projected alias: added or removed. */
	componentChanges: Map<string, TrailChange>;
	proposedComponentAliases: Set<string>;
	removedComponentAliases: Set<string>;
	stepHistory: SubsystemTrailStepHistory[];
	/**
	 * Where the graph opens focused. The graph hides components that are not on the focused
	 * trail, so this is chosen so the proposal's point is on screen: the first cited step, or
	 * for a component add its new trail (whole), which is where the new component is.
	 */
	focusedTrailStep: { trailId: string; stepIndex?: number; showFile: false } | undefined;
	citations: ProposalCitation[];
	/** References we could not resolve, for the view to flag. */
	unresolved: string[];
};

export { qualify, modelOfTrail, type ContextSourceModel };

export function projectProposal(
	proposal: HostProposal,
	sources: ReadonlyMap<string, ContextSourceModel>,
): ProjectedProposal {
	const composer = createComposer(sources);
	const { components, trails, unresolved, introduced, resolve, ensureComponent, namespaceTrail } = composer;
	const proposedTrailIds = new Set<string>();
	const trailChanges = new Map<string, TrailChange>();
	const stepChanges = new Map<string, Map<number, TrailChange>>();
	const componentChanges = new Map<string, TrailChange>();
	const markStep = (trailId: string, stepIndex: number, change: TrailChange) => {
		let marks = stepChanges.get(trailId);
		if (!marks) stepChanges.set(trailId, (marks = new Map()));
		marks.set(stepIndex, change);
	};
	const proposedComponentAliases = new Set<string>();
	const removedComponentAliases = new Set<string>();
	const stepHistory: SubsystemTrailStepHistory[] = [];

	// Context: every cited trail, whole, titled with the model it came from.
	const citations: ProposalCitation[] = [];
	let focusedTrailStep: ProjectedProposal["focusedTrailStep"];
	for (const ref of proposal.context) {
		citations.push({
			modelId: ref.modelId,
			modelTitle: sources.get(ref.modelId)?.title ?? ref.modelId,
			label: ref.label,
		});
		const added = composer.addSourceTrail(ref.modelId, ref.trailId);
		if (!added) continue;
		if (!focusedTrailStep) {
			const index = added.original.steps.findIndex((step) => stepClaimKey(step) === ref.stepKey);
			const mapped = index >= 0 ? added.indexMap[index] : undefined;
			if (mapped !== undefined && mapped >= 0) {
				focusedTrailStep = { trailId: added.trail.id, stepIndex: mapped, showFile: false };
			}
		}
	}

	// The change itself. A staged proposal previews; an accepted one is applied;
	// a declined one leaves only its context.
	const accepted = proposal.status === "accepted";
	const preview = proposal.status === "staged";
	const delta = proposal.delta;

	if (delta.kind === "trail-replace" && (accepted || preview)) {
		const after = namespaceTrail(delta.afterTrail, delta.modelId).trail;
		const beforeId = qualify(delta.modelId, delta.beforeTrailId);
		// The trail being replaced: the cited one if it is on screen, else read from its model.
		const sourceTrail = sources.get(delta.modelId)?.trails.find((t) => t.id === delta.beforeTrailId);
		const before =
			trails.get(beforeId) ??
			(sourceTrail ? namespaceTrail(sourceTrail, delta.modelId).trail : undefined);
		// A step is the same step if it has the same endpoints and mechanism.
		const beforeEdges = new Set((before?.steps ?? []).map(trailStepGraphEdgeId));
		const afterEdges = new Set(after.steps.map(trailStepGraphEdgeId));
		// Steps the replacement introduces are the edit, on the new trail.
		after.steps.forEach((step, stepIndex) => {
			if (!beforeEdges.has(trailStepGraphEdgeId(step))) markStep(after.id, stepIndex, "added");
		});
		if (accepted) {
			// The replaced trail's changed steps stay behind as `was …` ghosts.
			(before?.steps ?? []).forEach((step, stepIndex) => {
				// An unchanged step is already live in the replacement.
				if (afterEdges.has(trailStepGraphEdgeId(step))) return;
				stepHistory.push({ trailId: after.id, stepIndex, previous: step, kind: "changed" });
			});
			trails.delete(beforeId);
			// What replaced the old trail reads as that trail, changed.
			trailChanges.set(after.id, "changed");
		} else {
			proposedTrailIds.add(after.id);
			// While staged both are on screen: the old one is being changed away, the new one is new.
			if (trails.has(beforeId)) {
				trailChanges.set(beforeId, "changed");
				// The old trail's steps that the replacement drops are the edit on that side.
				(trails.get(beforeId)?.steps ?? []).forEach((step, stepIndex) => {
					if (!afterEdges.has(trailStepGraphEdgeId(step))) markStep(beforeId, stepIndex, "removed");
				});
			}
			trailChanges.set(after.id, "added");
		}
		trails.set(after.id, after);
	} else if (delta.kind === "component-add" && (accepted || preview)) {
		const ns = qualify(delta.modelId, delta.component.alias);
		introduced.set(ns, { ...delta.component, alias: ns });
		ensureComponent(ns);
		componentChanges.set(ns, "added");
		const added = namespaceTrail(delta.trail, delta.modelId).trail;
		trails.set(added.id, added);
		trailChanges.set(added.id, "added");
		// Open on the new trail: the new component is only on it, and would otherwise be hidden
		// behind the cited trail's focus.
		focusedTrailStep = { trailId: added.id, showFile: false };
		if (preview) {
			proposedTrailIds.add(added.id);
			proposedComponentAliases.add(ns);
		}
	} else if (delta.kind === "component-remove" && (accepted || preview)) {
		const ns = resolve(delta.componentAlias, delta.modelId);
		if (ns) {
			// Marked while staged too, so the node says what is about to happen to it.
			componentChanges.set(ns, "removed");
			if (accepted) {
				ensureComponent(ns);
				removedComponentAliases.add(ns);
			}
			for (const [id, trail] of [...trails]) {
				const touching = trail.steps.filter((step) => step.from === ns || step.to === ns);
				if (touching.length === 0) continue;
				// Gone if every step touched the component, otherwise shortened.
				trailChanges.set(id, touching.length === trail.steps.length ? "removed" : "changed");
				if (!accepted) {
					// Staged: mark the steps that would go, leave them in place.
					trail.steps.forEach((step, stepIndex) => {
						if (step.from === ns || step.to === ns) markStep(id, stepIndex, "removed");
					});
					continue;
				}
				const kept: SubsystemTrailStep[] = [];
				trail.steps.forEach((step, stepIndex) => {
					if (step.from === ns || step.to === ns) {
						stepHistory.push({
							trailId: id,
							stepIndex: Math.min(stepIndex, kept.length),
							previous: step,
							kind: "removed",
						});
					} else {
						kept.push(step);
					}
				});
				trails.set(id, { ...trail, steps: kept });
			}
		} else {
			unresolved.add(`${delta.modelId}: ${delta.componentAlias}`);
		}
	}

	return {
		title: proposal.name,
		description: proposal.rationale,
		components: [...components.values()],
		trails: [...trails.values()],
		proposedTrailIds,
		trailChanges,
		stepChanges,
		componentChanges,
		proposedComponentAliases,
		removedComponentAliases,
		stepHistory,
		focusedTrailStep,
		citations,
		unresolved: [...unresolved],
	};
}
