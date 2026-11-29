/**
 * Pure derivation of the high-level overview from reducer state: what the task
 * is, where the agent is, what it proposed, which models are involved. The
 * detail view answers "what is this step"; this answers "where was I".
 */

import type { ProposalStatus } from "../../shared/agentWalkthroughEvents";
import type { ActivityEntry, WalkthroughState } from "./agentWalkthroughReducer";

export type OverviewPhase = "idle" | "working" | "awaiting" | "accepted" | "declined";

export type OverviewProposalKind =
	| "trail"
	| "step"
	| "component"
	| "removal"
	| "trail-replace"
	| "component-add"
	| "component-remove";

export type OverviewProposal = {
	id: string;
	name: string;
	kind: OverviewProposalKind;
	status: ProposalStatus;
	/** Why the agent wants it. */
	rationale: string;
	/** Models whose trails it draws context from; a single proposal acts on the open model. */
	modelIds: string[];
	/** True for the proposal the agent has focused in a multi-proposal change. */
	active: boolean;
};

/** What a proposal does inside one model, as opposed to what it merely cites. */
/**
 * Effects are about trails only, and deliberately coarse: a trail is added
 * (new), removed (gone), or changed (replaced, a step changed, a component
 * removal shortened it). A component shows up through the trail it brings.
 */
export type OverviewEffectKind = "add-trail" | "remove-trail" | "change-trail";

export type OverviewEffect = {
	proposalId: string;
	kind: OverviewEffectKind;
	/** The trail's title. */
	label: string;
	/** For a replacement: the trail being replaced (its id when we do not have its title). */
	before?: string;
};

export type OverviewModel = {
	id: string;
	title: string;
	role: "primary" | "context";
	/** Trail steps the proposals cite from this model, and which proposals cite each. */
	refs: { trailId: string; label: string; proposalIds: string[] }[];
	/** Names of the proposals that draw on this model. */
	proposalNames: string[];
	/** What proposals change in this model. */
	effects: OverviewEffect[];
	/** The detail view is currently showing this model's own trail. */
	viewing: boolean;
};

export type Overview = {
	task: { prompt: string | null; question: string | null };
	status: { phase: OverviewPhase; label: string; workingOn: string | null };
	position: {
		stepNumber: number;
		stepCount: number;
		stepTitle: string;
		trailTitle: string | null;
	} | null;
	change: { name: string; rationale: string; status: ProposalStatus } | null;
	proposals: OverviewProposal[];
	models: OverviewModel[];
	/** Newest first. */
	activity: ActivityEntry[];
};

export type OverviewContext = {
	/** The model the tab is open on. */
	primary: { id: string; title: string };
	/** Display names for other model ids; the id itself is the fallback. */
	titles?: Readonly<Record<string, string>>;
};

const STATUS_FROM_DECISION: Record<"accepted" | "rejected", ProposalStatus> = {
	accepted: "accepted",
	rejected: "rejected",
};

export function deriveOverview(
	state: WalkthroughState,
	context: OverviewContext,
): Overview {
	const titleOf = (id: string) =>
		id === context.primary.id ? context.primary.title : (context.titles?.[id] ?? id);
	const settled: ProposalStatus | null = state.lastDecision
		? STATUS_FROM_DECISION[state.lastDecision]
		: null;

	const proposals: OverviewProposal[] = [];
	if (state.change) {
		for (const p of state.change.proposals) {
			proposals.push({
				id: p.id,
				name: p.name,
				kind: p.delta.kind,
				status: p.status,
				rationale: p.rationale,
				modelIds: [...new Set(p.context.map((ref) => ref.modelId))],
				active: p.id === state.activeProposalId,
			});
		}
	} else {
		const rationaleOf = (kind: string) =>
			state.walkthrough?.steps.find((s) => s.proposal === kind)?.body ?? "";
		const status: ProposalStatus = settled ?? "staged";
		if (state.pendingTrail && !state.pendingComponent) {
			proposals.push({
				id: `trail-${state.pendingTrail.id}`,
				name: state.pendingTrail.title,
				kind: "trail",
				status,
				rationale: rationaleOf("trail"),
				modelIds: [context.primary.id],
				active: true,
			});
		}
		if (state.pendingComponent) {
			proposals.push({
				id: `component-${state.pendingComponent.alias}`,
				name: state.pendingComponent.name,
				kind: "component",
				status,
				rationale: rationaleOf("component"),
				modelIds: [context.primary.id],
				active: true,
			});
		}
		if (state.pendingStep) {
			proposals.push({
				id: `step-${state.pendingStep.trailId}-${state.pendingStep.stepIndex}`,
				name: state.pendingStep.step.symbol ?? "Replacement step",
				kind: "step",
				status,
				rationale: rationaleOf("step"),
				modelIds: [context.primary.id],
				active: true,
			});
		}
		if (state.pendingRemoval) {
			const target = state.components.find((c) => c.alias === state.pendingRemoval);
			proposals.push({
				id: `removal-${state.pendingRemoval}`,
				name: target?.name ?? state.pendingRemoval,
				kind: "removal",
				status,
				rationale: rationaleOf("removal"),
				modelIds: [context.primary.id],
				active: true,
			});
		}
	}

	// Models: the open model first, then every model a proposal cites.
	const models = new Map<string, OverviewModel>();
	const ensure = (id: string): OverviewModel => {
		let model = models.get(id);
		if (!model) {
			model = {
				id,
				title: titleOf(id),
				role: id === context.primary.id ? "primary" : "context",
				refs: [],
				proposalNames: [],
				effects: [],
				viewing: state.view === "source" && state.sourceModelId === id,
			};
			models.set(id, model);
		}
		return model;
	};
	ensure(context.primary.id);
	for (const p of state.change?.proposals ?? []) {
		for (const ref of p.context) {
			const model = ensure(ref.modelId);
			const existing = model.refs.find(
				(r) => r.trailId === ref.trailId && r.label === ref.label,
			);
			if (existing) {
				if (!existing.proposalIds.includes(p.id)) existing.proposalIds.push(p.id);
			} else {
				model.refs.push({ trailId: ref.trailId, label: ref.label, proposalIds: [p.id] });
			}
			if (!model.proposalNames.includes(p.name)) model.proposalNames.push(p.name);
		}
	}
	// Effects: what each proposal does to a trail, on the model the agent says it
	// lands on. Components never appear — only the trails they bring or break.

	/**
	 * Trails a component removal affects in the open model: gone if every step
	 * touched the component, otherwise shortened. Counts steps already dropped
	 * by an accepted removal (kept in `stepHistory`) so the answer is stable
	 * before and after the decision. Other models' trails are unknown here.
	 */
	const removalEffects = (proposalId: string, alias: string): OverviewEffect[] => {
		const effects: OverviewEffect[] = [];
		for (const trail of state.trails) {
			const touchesNow = trail.steps.filter((st) => st.from === alias || st.to === alias).length;
			const dropped = state.stepHistory.filter(
				(h) =>
					h.kind === "removed" &&
					h.trailId === trail.id &&
					(h.previous.from === alias || h.previous.to === alias),
			).length;
			const touching = touchesNow + dropped;
			if (touching === 0) continue;
			const remaining = trail.steps.length - touchesNow;
			effects.push({
				proposalId,
				kind: remaining === 0 ? "remove-trail" : "change-trail",
				label: trail.title,
			});
		}
		return effects;
	};

	for (const p of state.change?.proposals ?? []) {
		const d = p.delta;
		if (d.kind === "trail-replace") {
			// Only the open model's trails are known here; elsewhere the id stands in.
			const before =
				(d.modelId === context.primary.id
					? state.trails.find((t) => t.id === d.beforeTrailId)?.title
					: undefined) ?? d.beforeTrailId;
			ensure(d.modelId).effects.push({
				proposalId: p.id,
				kind: "change-trail",
				label: d.afterTrail.title,
				before,
			});
		} else if (d.kind === "component-add") {
			ensure(d.modelId).effects.push({
				proposalId: p.id,
				kind: "add-trail",
				label: d.trail.title,
			});
		} else if (d.modelId === context.primary.id) {
			ensure(d.modelId).effects.push(...removalEffects(p.id, d.componentAlias));
		}
	}
	if (state.sourceModelId) ensure(state.sourceModelId);
	if (!state.change) {
		const primary = models.get(context.primary.id)!;
		for (const p of proposals) {
			primary.proposalNames.push(p.name);
			if (p.kind === "trail") {
				primary.effects.push({ proposalId: p.id, kind: "add-trail", label: p.name });
			} else if (p.kind === "component" && state.pendingTrail) {
				primary.effects.push({ proposalId: p.id, kind: "add-trail", label: state.pendingTrail.title });
			} else if (p.kind === "step" && state.pendingStep) {
				const trailId = state.pendingStep.trailId;
				primary.effects.push({
					proposalId: p.id,
					kind: "change-trail",
					label: state.trails.find((t) => t.id === trailId)?.title ?? trailId,
				});
			} else if (p.kind === "removal" && state.pendingRemoval) {
				primary.effects.push(...removalEffects(p.id, state.pendingRemoval));
			}
		}
	}

	// Where the detail view is.
	const steps = state.walkthrough?.steps ?? [];
	const activeIndex = steps.findIndex((s) => s.id === state.walkthrough?.activeStepId);
	const activeStep = activeIndex >= 0 ? steps[activeIndex] : undefined;
	const position = activeStep
		? {
				stepNumber: activeIndex + 1,
				stepCount: steps.length,
				stepTitle: activeStep.title,
				trailTitle: state.trails.find((t) => t.id === activeStep.trailId)?.title ?? null,
			}
		: null;

	const awaiting = proposals.some((p) => p.status === "staged");
	const phase: OverviewPhase = state.agentWorkingOn
		? "working"
		: state.change && state.lastDecision
			? state.lastDecision === "accepted"
				? "accepted"
				: "declined"
			: awaiting
				? "awaiting"
				: settled
					? settled === "accepted"
						? "accepted"
						: "declined"
					: "idle";
	const label =
		phase === "working"
			? "Agent working"
			: phase === "awaiting"
				? "Awaiting agent decision"
				: phase === "accepted"
					? "Agent accepted the proposal"
					: phase === "declined"
						? "Agent declined the proposal"
						: "Idle";

	return {
		task: { prompt: state.prompt, question: state.walkthrough?.question ?? null },
		status: { phase, label, workingOn: state.agentWorkingOn },
		position,
		change: state.change
			? {
					name: state.change.name,
					rationale: state.change.rationale,
					status: state.change.status,
				}
			: null,
		proposals,
		models: [...models.values()],
		activity: [...state.activity].reverse(),
	};
}
