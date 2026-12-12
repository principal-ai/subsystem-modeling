/**
 * Pure reducer for agent walkthrough events. Copied from the story's
 * `applyEvent` / `resolveProposal` / `applyMultiEvent` at 9d35ca3 and merged
 * into one state. No React, no Studio internals — keep it that way so it can be
 * extracted when a second host needs it.
 */

import type {
	SubsystemComponent,
	SubsystemTrail,
	SubsystemTrailStep,
	SubsystemTrailStepHistory,
	StepEmphasisRecord,
} from "@principal-ai/subsystems-react";
import { variationStepNumber } from "@principal-ai/subsystems-react";
import type {
	AgentWalkthroughEvent,
	GuideScope,
	GuideStep,
	HostChange,
} from "../../shared/agentWalkthroughEvents";
import type { ComposedWalkthrough } from "./composeModel";

export type StepChange = {
	trailId: string;
	stepIndex: number;
	previous: SubsystemTrailStep;
};

export type WalkthroughState = {
	modelOpen: boolean;
	components: SubsystemComponent[];
	trails: SubsystemTrail[];
	records: StepEmphasisRecord[];
	walkthrough: {
		question: string;
		/** The agent's own description of what the walkthrough covers. */
		description?: string;
		steps: GuideStep[];
		activeStepId?: string;
		/** The trails the guide declared it will visit; absent = a guide over the open model. */
		scope?: GuideScope;
		/**
		 * A scoped guide starts on the open model's data and is swapped onto the composed model
		 * once its source models have loaded (`rebaseWalkthrough`). True after that.
		 */
		rebased?: boolean;
		/** References the composed model could not resolve, to flag. */
		unresolved?: string[];
	} | null;
	/** The open model's own components and trails, to return to when a guide has no scope. */
	base: { components: SubsystemComponent[]; trails: SubsystemTrail[] };
	pendingTrail: SubsystemTrail | null;
	pendingComponent: SubsystemComponent | null;
	/** Component alias staged for removal. */
	pendingRemoval: string | null;
	/** Accepted removals: their nodes stay in place as dim ghosts. */
	removedComponentAliases: Set<string>;
	pendingStep: {
		trailId: string;
		stepIndex: number;
		step: SubsystemTrailStep;
	} | null;
	/** Auto-walk started by a `walk-steps` event. */
	walkRun: { stepIds: string[]; pauseMs: number; index: number } | null;
	/** Narrated focus from the latest `agent-working` event. */
	agentWorkingOn: string | null;
	/** The proposal that work is about, when the agent said so; null = not tied to one. */
	agentWorkingProposalId: string | null;
	lastDecision: "accepted" | "rejected" | null;
	/** Comparison for an accepted step change. */
	stepChange: StepChange | null;
	/** Unchanged steps linked to accepted changes, for shared layout + focus. */
	stepHistory: SubsystemTrailStepHistory[];
	/** Multi-proposal change, when one is open. */
	change: HostChange | null;
	activeProposalId: string | null;
	view: "proposal" | "source";
	sourceModelId: string | null;
	sourceTrailId: string | null;
	/** The user's task: the latest `prompt` event. */
	prompt: string | null;
	/** Everything the agent has done, oldest first, for the overview. */
	activity: ActivityEntry[];
};

export type ActivityKind =
	| "prompt"
	| "narration"
	| "working"
	| "decision"
	| "guide"
	| "proposal"
	| "navigation";

export type ActivityEntry = { id: string; kind: ActivityKind; text: string };

const ACTIVITY_MAX = 200;

/** `seed` is the open model's own components and trails. */
export const initialWalkthroughState = (seed: {
	components: SubsystemComponent[];
	trails: SubsystemTrail[];
}): WalkthroughState => ({
	modelOpen: false,
	components: seed.components,
	trails: seed.trails,
	base: { components: seed.components, trails: seed.trails },
	records: [],
	walkthrough: null,
	pendingTrail: null,
	pendingComponent: null,
	pendingRemoval: null,
	removedComponentAliases: new Set<string>(),
	pendingStep: null,
	walkRun: null,
	agentWorkingOn: null,
	agentWorkingProposalId: null,
	lastDecision: null,
	stepChange: null,
	stepHistory: [],
	change: null,
	activeProposalId: null,
	view: "proposal",
	sourceModelId: null,
	sourceTrailId: null,
	prompt: null,
	activity: [],
});

/**
 * A proposal is a variation of the step under discussion, not the next guide
 * step. `2 · Where it stops` therefore yields `2a`.
 */
function stepNumberFromTitle(title: string): number | null {
	const match = title.match(/^\s*(\d+)[a-z]?\s*(?:·|-|:|$)/i);
	return match ? Number(match[1]) : null;
}

function proposalStepTitle(
	walkthrough: { steps: readonly GuideStep[] } | null | undefined,
	label: string,
): string {
	const steps = walkthrough?.steps ?? [];
	// The last authored guide step is the one the proposal responds to.
	const target = steps[steps.length - 1];
	const base = target ? stepNumberFromTitle(target.title) : null;
	return `${variationStepNumber(base ?? 1)} · ${label}`;
}

function withProposalStep(
	state: WalkthroughState,
	proposalStep: GuideStep,
): WalkthroughState["walkthrough"] {
	return state.walkthrough
		? { ...state.walkthrough, steps: [...state.walkthrough.steps, proposalStep] }
		: state.walkthrough;
}

// While staged, the step proposal guide step points at the inserted variation.
// Once resolved the variation is gone, so point the same guide step back at the
// real trail step — otherwise host focus would aim past the end of the trail.
function retargetResolvedStepProposal(state: WalkthroughState): WalkthroughState {
	const pendingStep = state.pendingStep;
	if (!pendingStep || !state.walkthrough) return state;
	return {
		...state,
		walkthrough: {
			...state.walkthrough,
			steps: state.walkthrough.steps.map((step) =>
				step.proposal === "step"
					? { ...step, stepIndex: pendingStep.stepIndex }
					: step,
			),
		},
	};
}

/**
 * The agent, not a button, resolves a staged proposal. Accepted proposals move
 * from pending state into the visible graph; declined ones leave it unchanged.
 */
export function resolveProposal(
	state: WalkthroughState,
	decision: "accepted" | "rejected",
): WalkthroughState {
	if (state.lastDecision) return state;
	if (decision === "rejected") {
		return { ...retargetResolvedStepProposal(state), lastDecision: "rejected" };
	}

	const pendingRemoval = state.pendingRemoval;
	if (pendingRemoval) {
		const removedSteps: SubsystemTrailStepHistory[] = state.trails.flatMap(
			(trail) =>
				trail.steps.flatMap((step, stepIndex) =>
					step.from === pendingRemoval || step.to === pendingRemoval
						? [
								{
									trailId: trail.id,
									stepIndex,
									previous: step,
									kind: "removed" as const,
								},
							]
						: [],
				),
		);
		return {
			...state,
			removedComponentAliases: new Set([
				...state.removedComponentAliases,
				pendingRemoval,
			]),
			trails: state.trails.map((trail) => ({
				...trail,
				steps: trail.steps.filter(
					(step) => step.from !== pendingRemoval && step.to !== pendingRemoval,
				),
			})),
			lastDecision: "accepted",
			stepHistory: [...state.stepHistory, ...removedSteps],
		};
	}

	const pendingComponent = state.pendingComponent;
	if (pendingComponent) {
		const pendingTrail = state.pendingTrail;
		return {
			...state,
			components: state.components.some((c) => c.alias === pendingComponent.alias)
				? state.components
				: [...state.components, pendingComponent],
			trails:
				pendingTrail && !state.trails.some((t) => t.id === pendingTrail.id)
					? [...state.trails, pendingTrail]
					: state.trails,
			lastDecision: "accepted",
		};
	}

	const pendingTrail = state.pendingTrail;
	if (pendingTrail) {
		if (state.trails.some((t) => t.id === pendingTrail.id)) return state;
		return {
			...state,
			trails: [...state.trails, pendingTrail],
			lastDecision: "accepted",
		};
	}

	const pendingStep = state.pendingStep;
	if (!pendingStep) return state;
	const previous = state.trails.find((trail) => trail.id === pendingStep.trailId)
		?.steps[pendingStep.stepIndex];
	const next: WalkthroughState = {
		...state,
		// Keep the original step in place and leave its variation after it: the
		// accepted row never moves, only its proposal colour is dropped.
		trails: state.trails.map((trail) =>
			trail.id === pendingStep.trailId
				? {
						...trail,
						steps: [
							...trail.steps.slice(0, pendingStep.stepIndex + 1),
							pendingStep.step,
							...trail.steps.slice(pendingStep.stepIndex + 1),
						],
					}
				: trail,
		),
		lastDecision: "accepted",
		stepChange: previous
			? { trailId: pendingStep.trailId, stepIndex: pendingStep.stepIndex, previous }
			: null,
		stepHistory: previous
			? [
					{
						trailId: pendingStep.trailId,
						stepIndex: pendingStep.stepIndex,
						previous,
						kind: "changed",
					},
				]
			: [],
	};
	return retargetResolvedStepProposal(next);
}

function reduceEvent(
	event: AgentWalkthroughEvent,
	state: WalkthroughState,
): WalkthroughState {
	switch (event.kind) {
		case "open-model":
			return { ...state, modelOpen: true };
		case "prompt":
			return { ...state, prompt: event.text };
		case "agent":
			return { ...state, agentWorkingOn: null, agentWorkingProposalId: null };
		case "agent-working":
			return {
				...state,
				agentWorkingOn: event.workingOn,
				agentWorkingProposalId: event.proposalId ?? null,
			};
		case "agent-decision": {
			if (state.change) {
				// One decision resolves every proposal in the open change.
				return {
					...state,
					lastDecision: event.decision,
					agentWorkingOn: null,
					agentWorkingProposalId: null,
					change: {
						...state.change,
						status: event.decision,
						proposals: state.change.proposals.map((proposal) => ({
							...proposal,
							status: event.decision,
						})),
					},
				};
			}
			return {
				...resolveProposal(state, event.decision),
				agentWorkingOn: null,
				agentWorkingProposalId: null,
			};
		}
		case "guide": {
			const scoped = event.scope !== undefined;
			return {
				...state,
				// A scoped guide is swapped onto its composed model once that is ready; one without a
				// scope is over the open model, so return to it if a scoped guide had replaced it.
				components: scoped ? state.components : state.base.components,
				trails: scoped ? state.trails : state.base.trails,
				walkthrough: {
					question: event.question,
					description: event.description,
					steps: event.steps,
					activeStepId: event.steps[0]?.id,
					scope: event.scope,
					rebased: false,
				},
			};
		}
		case "walk-steps":
			return {
				...state,
				walkRun: { stepIds: event.stepIds, pauseMs: event.pauseMs, index: 0 },
				walkthrough: state.walkthrough
					? {
							...state.walkthrough,
							activeStepId: event.stepIds[0] ?? state.walkthrough.activeStepId,
						}
					: state.walkthrough,
			};
		case "propose-trail": {
			// Append to the same guide but keep the user's current step; the header
			// advertises the new step so they can opt into it.
			const proposalStep: GuideStep = {
				id: `gs-propose-${event.trail.id}`,
				title: proposalStepTitle(state.walkthrough, "Confirm trail"),
				trailId: event.trail.id,
				stepIndex: 0,
				showFile: false,
				proposal: "trail",
				body: event.rationale,
			};
			return {
				...state,
				pendingTrail: event.trail,
				lastDecision: null,
				walkthrough: withProposalStep(state, proposalStep),
			};
		}
		case "propose-step": {
			// Focus the staged replacement, not the step it replaces; the graph's
			// before/after links keep the existing step framed beside it.
			const proposalStep: GuideStep = {
				id: `sp-propose-${event.trailId}-${event.stepIndex}`,
				title: proposalStepTitle(state.walkthrough, "Confirm step"),
				trailId: event.trailId,
				stepIndex: event.stepIndex + 1,
				showFile: false,
				proposal: "step",
				body: event.rationale,
			};
			return {
				...state,
				pendingStep: {
					trailId: event.trailId,
					stepIndex: event.stepIndex,
					step: event.step,
				},
				stepChange: null,
				stepHistory: [],
				lastDecision: null,
				walkthrough: withProposalStep(state, proposalStep),
			};
		}
		case "propose-component": {
			const proposalStep: GuideStep = {
				id: `cp-propose-${event.component.alias}`,
				title: proposalStepTitle(state.walkthrough, "Confirm component"),
				trailId: event.trail.id,
				stepIndex: 0,
				showFile: false,
				proposal: "component",
				body: event.rationale,
			};
			return {
				...state,
				pendingComponent: event.component,
				pendingTrail: event.trail,
				lastDecision: null,
				walkthrough: withProposalStep(state, proposalStep),
			};
		}
		case "propose-component-removal": {
			const target = state.components.find((c) => c.alias === event.componentAlias);
			// Focus the first trail that touches the component.
			const trailId =
				state.trails.find((t) =>
					t.steps.some(
						(s) => s.from === event.componentAlias || s.to === event.componentAlias,
					),
				)?.id ?? state.trails[0]?.id ?? "";
			const proposalStep: GuideStep = {
				id: `mr-propose-remove-${event.componentAlias}`,
				title: proposalStepTitle(
					state.walkthrough,
					`Retire ${target?.name ?? event.componentAlias}`,
				),
				trailId,
				showFile: false,
				proposal: "removal",
				body: event.rationale,
			};
			return {
				...state,
				pendingRemoval: event.componentAlias,
				stepChange: null,
				stepHistory: [],
				lastDecision: null,
				walkthrough: withProposalStep(state, proposalStep),
			};
		}
		case "open-proposal-context":
			return {
				...state,
				change: event.change,
				activeProposalId: event.change.proposals[0]?.id ?? null,
				lastDecision: null,
				view: "proposal",
				sourceModelId: null,
				sourceTrailId: null,
			};
		case "activate-proposal":
			return {
				...state,
				activeProposalId: event.proposalId,
				view: "proposal",
				sourceModelId: null,
				sourceTrailId: null,
			};
		case "open-source-model":
			return {
				...state,
				view: "source",
				sourceModelId: event.sourceModelId,
				sourceTrailId: event.sourceTrailId,
				agentWorkingOn: null,
				agentWorkingProposalId: null,
			};
		case "return-to-proposal":
			return { ...state, view: "proposal", sourceModelId: null, sourceTrailId: null };
		default:
			return state;
	}
}

/** One short line per event for the overview's activity log. */
function describeEvent(
	event: AgentWalkthroughEvent,
	before: WalkthroughState,
): { kind: ActivityKind; text: string } | null {
	switch (event.kind) {
		case "prompt":
			return { kind: "prompt", text: event.text };
		case "agent":
			return { kind: "narration", text: event.text };
		case "agent-working":
			return { kind: "working", text: event.workingOn };
		case "agent-decision":
			return {
				kind: "decision",
				text: `${event.decision === "accepted" ? "Accepted" : "Declined"}: ${event.text}`,
			};
		case "open-model":
			return { kind: "navigation", text: "Opened the model" };
		case "guide":
			return { kind: "guide", text: `Guide: ${event.question}` };
		case "walk-steps":
			return { kind: "guide", text: `Walking ${event.stepIds.length} steps` };
		case "propose-trail":
			return { kind: "proposal", text: `Proposed trail: ${event.trail.title}` };
		case "propose-step":
			return { kind: "proposal", text: `Proposed a replacement step: ${event.rationale}` };
		case "propose-component":
			return {
				kind: "proposal",
				text: `Proposed component: ${event.component.name}`,
			};
		case "propose-component-removal":
			return {
				kind: "proposal",
				text: `Proposed removing: ${
					before.components.find((c) => c.alias === event.componentAlias)?.name ??
					event.componentAlias
				}`,
			};
		case "open-proposal-context":
			return {
				kind: "proposal",
				text: `Opened change: ${event.change.name} (${event.change.proposals.length} proposals)`,
			};
		case "activate-proposal":
			return {
				kind: "navigation",
				text: `Focused proposal: ${
					before.change?.proposals.find((p) => p.id === event.proposalId)?.name ??
					event.proposalId
				}`,
			};
		case "open-source-model":
			return { kind: "navigation", text: `Opened source model ${event.sourceModelId}` };
		case "return-to-proposal":
			return { kind: "navigation", text: "Returned to the change view" };
		default:
			return null;
	}
}

export function applyWalkthroughEvent(
	event: AgentWalkthroughEvent,
	state: WalkthroughState,
): WalkthroughState {
	const next = reduceEvent(event, state);
	const entry = describeEvent(event, state);
	if (!entry) return next;
	const activity = [...next.activity, { id: event.id, ...entry }];
	return {
		...next,
		activity: activity.length > ACTIVITY_MAX ? activity.slice(-ACTIVITY_MAX) : activity,
	};
}

/**
 * Swap a scoped guide onto its composed model: the components and trails become the
 * composed ones, and each step is rewritten to name its composed trail and the step's
 * index in it (a step the composition dropped falls back to the whole trail). Idempotent:
 * a guide is rebased once.
 */
export function rebaseWalkthrough(
	state: WalkthroughState,
	composed: ComposedWalkthrough,
): WalkthroughState {
	const walkthrough = state.walkthrough;
	if (!walkthrough?.scope || walkthrough.rebased) return state;
	return {
		...state,
		components: composed.components,
		trails: composed.trails,
		walkthrough: {
			...walkthrough,
			rebased: true,
			unresolved: composed.unresolved,
			steps: walkthrough.steps.map((step) => ({
				...step,
				trailId: composed.trailId(step.modelId, step.trailId),
				stepIndex:
					step.stepIndex === undefined
						? undefined
						: (composed.stepIndex(step.modelId, step.trailId, step.stepIndex) ?? undefined),
			})),
		},
	};
}
