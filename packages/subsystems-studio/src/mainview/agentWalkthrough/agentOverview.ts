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

/**
 * What a proposal does to a trail, deliberately coarse: it is added (new),
 * removed (gone), or changed (replaced, a step changed, a component removal
 * shortened it). A component shows up through the trail it brings or breaks.
 */
export type OverviewEffectKind = "add-trail" | "remove-trail" | "change-trail";

/** One trail on a model's card: cited as context, changed, or both — once. */
export type OverviewTrail = {
	trailId: string;
	title: string;
	/** For a replacement: the title of the trail that takes its place. */
	replacedBy?: string;
	/** What each proposal does to this trail; empty for one that is only cited. */
	effects: { proposalId: string; kind: OverviewEffectKind }[];
	/** Proposals that cite this trail as context. */
	citedBy: string[];
	/** The agent's notes on why the cited steps matter, for a tooltip. */
	notes: string[];
};

export type OverviewModel = {
	id: string;
	title: string;
	role: "primary" | "context";
	/** The trails proposals cite or change in this model, one row each. */
	trails: OverviewTrail[];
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
	/** A trail's title in a model; the open model's own trails are read from the state. */
	trailTitle?: (modelId: string, trailId: string) => string | undefined;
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
				modelIds: [...new Set([...p.context.map((ref) => ref.modelId), p.delta.modelId])],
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

	// Models: the open model first, then every model a proposal cites or changes.
	const models = new Map<string, OverviewModel>();
	const ensure = (id: string): OverviewModel => {
		let model = models.get(id);
		if (!model) {
			model = {
				id,
				title: titleOf(id),
				role: id === context.primary.id ? "primary" : "context",
				trails: [],
				viewing: state.view === "source" && state.sourceModelId === id,
			};
			models.set(id, model);
		}
		return model;
	};
	ensure(context.primary.id);

	const trailTitle = (modelId: string, trailId: string): string =>
		(modelId === context.primary.id
			? state.trails.find((t) => t.id === trailId)?.title
			: undefined) ??
		context.trailTitle?.(modelId, trailId) ??
		trailId;
	/** The one row for a trail in a model, however many proposals touch it. */
	const trailRow = (modelId: string, trailId: string, title?: string): OverviewTrail => {
		const model = ensure(modelId);
		let row = model.trails.find((t) => t.trailId === trailId);
		if (!row) {
			row = {
				trailId,
				title: title ?? trailTitle(modelId, trailId),
				effects: [],
				citedBy: [],
				notes: [],
			};
			model.trails.push(row);
		}
		return row;
	};

	// Cited trails. A step is cited, but the trail is what the card lists.
	for (const p of state.change?.proposals ?? []) {
		for (const ref of p.context) {
			const row = trailRow(ref.modelId, ref.trailId);
			if (!row.citedBy.includes(p.id)) row.citedBy.push(p.id);
			if (ref.label && !row.notes.includes(ref.label)) row.notes.push(ref.label);
		}
	}

	/**
	 * Trails a component removal affects in the open model: gone if every step
	 * touched the component, otherwise shortened. Counts steps already dropped
	 * by an accepted removal (kept in `stepHistory`) so the answer is stable
	 * before and after the decision. Other models' trails are unknown here.
	 */
	const applyRemoval = (proposalId: string, alias: string) => {
		for (const trail of state.trails) {
			const touchesNow = trail.steps.filter((st) => st.from === alias || st.to === alias).length;
			const dropped = state.stepHistory.filter(
				(h) =>
					h.kind === "removed" &&
					h.trailId === trail.id &&
					(h.previous.from === alias || h.previous.to === alias),
			).length;
			if (touchesNow + dropped === 0) continue;
			const remaining = trail.steps.length - touchesNow;
			trailRow(context.primary.id, trail.id, trail.title).effects.push({
				proposalId,
				kind: remaining === 0 ? "remove-trail" : "change-trail",
			});
		}
	};

	// What each proposal does, on the model the agent says it lands on.
	for (const p of state.change?.proposals ?? []) {
		const d = p.delta;
		if (d.kind === "trail-replace") {
			// The row is the trail being replaced, merged with its citation if it has one.
			const row = trailRow(d.modelId, d.beforeTrailId);
			row.effects.push({ proposalId: p.id, kind: "change-trail" });
			row.replacedBy = d.afterTrail.title;
		} else if (d.kind === "component-add") {
			trailRow(d.modelId, d.trail.id, d.trail.title).effects.push({
				proposalId: p.id,
				kind: "add-trail",
			});
		} else if (d.modelId === context.primary.id) {
			applyRemoval(p.id, d.componentAlias);
		}
	}
	if (state.sourceModelId) ensure(state.sourceModelId);
	if (!state.change) {
		// A single proposal always acts on the open model.
		for (const p of proposals) {
			if (p.kind === "trail" && state.pendingTrail) {
				trailRow(context.primary.id, state.pendingTrail.id, p.name).effects.push({
					proposalId: p.id,
					kind: "add-trail",
				});
			} else if (p.kind === "component" && state.pendingTrail) {
				trailRow(context.primary.id, state.pendingTrail.id, state.pendingTrail.title).effects.push({
					proposalId: p.id,
					kind: "add-trail",
				});
			} else if (p.kind === "step" && state.pendingStep) {
				trailRow(context.primary.id, state.pendingStep.trailId).effects.push({
					proposalId: p.id,
					kind: "change-trail",
				});
			} else if (p.kind === "removal" && state.pendingRemoval) {
				applyRemoval(p.id, state.pendingRemoval);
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
