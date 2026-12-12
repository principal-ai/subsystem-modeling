/**
 * Agent walkthrough events — the ephemeral stream an agent uses to drive a
 * subsystem model view (guide steps, working indicator, host-local proposals).
 *
 * COPIED from packages/subsystems-react/src/stories/Canvases/Subsystem/
 * AgentDrivenWalkthrough.stories.tsx at 9d35ca3 (+ uncommitted multi-proposal
 * work). Studio's copy is the source of truth from here on; the story lags.
 * `DriveEvent` and `MultiDriveEvent` are merged into one union. Extract to a
 * shared package only once a second host needs it.
 *
 * Nothing here is persisted and none of it mutates the portable model document
 * or `proposal-store` — it is view-local state driven by events.
 */

import type {
	SubsystemComponent,
	SubsystemTrail,
	SubsystemTrailStep,
} from "@principal-ai/subsystems-react";

/**
 * The trails a guide will visit, declared up front. When present the walkthrough shows
 * exactly these trails, composed from their models — nothing else (light, like a
 * proposal's view). Omit it for a guide over the open model, which shows the whole model.
 */
export type GuideScope = { trails: { modelId: string; trailId: string }[] };

export type GuideStep = {
	id: string;
	title: string;
	/** The model the trail is in. Defaults to the open model. */
	modelId?: string;
	trailId: string;
	/** Omit for whole-trail focus (no file drawer). */
	stepIndex?: number;
	/** Host-driven focus is file-free; set true only to demo an explicit open. */
	showFile?: boolean;
	body: string;
	/** Added as step emphasis when this step becomes active. */
	guidance?: string;
	/** Marks the step as a host-local proposal awaiting agent resolution. */
	proposal?: "trail" | "step" | "component" | "removal";
};

export type ProposalStatus = "staged" | "accepted" | "rejected";

export type ContextRef = {
	modelId: string;
	trailId: string;
	/** Stable claim fingerprint; survives reordering of the source trail. */
	stepKey: string;
	label: string;
};

/**
 * What a proposal does, and to which model. `modelId` is the model the change
 * lands on — distinct from the models a proposal cites as context, which can
 * be different or broader. The agent supplies it.
 */
export type HostProposalDelta =
	| { kind: "trail-replace"; modelId: string; beforeTrailId: string; afterTrail: SubsystemTrail }
	| { kind: "component-add"; modelId: string; component: SubsystemComponent; trail: SubsystemTrail }
	| { kind: "component-remove"; modelId: string; componentAlias: string };

export type HostProposal = {
	id: string;
	name: string;
	context: ContextRef[];
	delta: HostProposalDelta;
	rationale: string;
	status: ProposalStatus;
};

/** Several proposals sharing one accept/reject decision. */
export type HostChange = {
	id: string;
	name: string;
	rationale: string;
	proposals: HostProposal[];
	status: ProposalStatus;
};

export type AgentWalkthroughEvent =
	| { kind: "open-model"; id: string; tool?: string; text?: string }
	| { kind: "prompt"; id: string; text: string }
	/** Plain narration. It clears the working indicator. */
	| { kind: "agent"; id: string; text: string }
	/** The agent starts working on a named part of the model. */
	| {
			kind: "agent-working";
			id: string;
			text: string;
			workingOn: string;
			/**
			 * The proposal this work is about. Optional: omit it for work that is not about one
			 * proposal, and the status shows on every view. With it, the status shows only on that
			 * proposal's view (and on the model view), not on the other proposals'.
			 */
			proposalId?: string;
	  }
	/** Resolves the staged proposal, or the whole open change. */
	| {
			kind: "agent-decision";
			id: string;
			text: string;
			decision: "accepted" | "rejected";
	  }
	| {
			kind: "guide";
			id: string;
			tool?: string;
			question: string;
			steps: GuideStep[];
			/** What this walkthrough covers, in the agent's words. Shown in the sidebar. */
			description?: string;
			/** Declare the trails the steps visit, across any models. See `GuideScope`. */
			scope?: GuideScope;
	  }
	| {
			kind: "walk-steps";
			id: string;
			tool?: string;
			pauseMs: number;
			stepIds: string[];
	  }
	| {
			kind: "propose-trail";
			id: string;
			tool?: string;
			trail: SubsystemTrail;
			rationale: string;
	  }
	| {
			kind: "propose-step";
			id: string;
			tool?: string;
			trailId: string;
			stepIndex: number;
			step: SubsystemTrailStep;
			rationale: string;
	  }
	| {
			kind: "propose-component";
			id: string;
			tool?: string;
			component: SubsystemComponent;
			trail: SubsystemTrail;
			rationale: string;
	  }
	| {
			kind: "propose-component-removal";
			id: string;
			tool?: string;
			componentAlias: string;
			rationale: string;
	  }
	| {
			kind: "open-proposal-context";
			id: string;
			tool?: string;
			text?: string;
			change: HostChange;
	  }
	| {
			kind: "activate-proposal";
			id: string;
			tool?: string;
			text?: string;
			proposalId: string;
	  }
	| {
			kind: "open-source-model";
			id: string;
			tool?: string;
			text?: string;
			sourceModelId: string;
			sourceTrailId: string;
	  }
	| { kind: "return-to-proposal"; id: string; tool?: string; text?: string };

export const AGENT_WALKTHROUGH_EVENT_KINDS: ReadonlySet<string> = new Set([
	"open-model",
	"prompt",
	"agent",
	"agent-working",
	"agent-decision",
	"guide",
	"walk-steps",
	"propose-trail",
	"propose-step",
	"propose-component",
	"propose-component-removal",
	"open-proposal-context",
	"activate-proposal",
	"open-source-model",
	"return-to-proposal",
]);

/**
 * Gate for HTTP input. Checks the envelope (known `kind`, string `id`) and the
 * one field the view cannot do without: every proposal in an `open-proposal-context`
 * change must say which model its change lands on. The rest of the payload is trusted.
 */
export function checkAgentWalkthroughEvent(
	value: unknown,
	/** The model the walkthrough is open on (the route's `:id`), for checking a guide's steps. */
	openModelId?: string,
): { ok: true; event: AgentWalkthroughEvent } | { ok: false; error: string } {
	if (typeof value !== "object" || value === null) {
		return { ok: false, error: "body must be a JSON object" };
	}
	const v = value as Record<string, unknown>;
	if (typeof v["id"] !== "string") return { ok: false, error: "`id` must be a string" };
	if (typeof v["kind"] !== "string" || !AGENT_WALKTHROUGH_EVENT_KINDS.has(v["kind"])) {
		return {
			ok: false,
			error: `unknown \`kind\`; expected one of: ${[...AGENT_WALKTHROUGH_EVENT_KINDS].join(", ")}`,
		};
	}
	if (v["kind"] === "guide") {
		const problem = checkGuide(v, openModelId);
		if (problem) return { ok: false, error: problem };
	}
	if (v["kind"] === "open-proposal-context") {
		const proposals = (v["change"] as { proposals?: unknown } | undefined)?.proposals;
		if (!Array.isArray(proposals)) {
			return { ok: false, error: "`change.proposals` must be an array" };
		}
		for (const [i, p] of proposals.entries()) {
			const delta = (p as { delta?: { modelId?: unknown } } | null)?.delta;
			if (typeof delta?.modelId !== "string" || delta.modelId === "") {
				return {
					ok: false,
					error: `change.proposals[${i}].delta.modelId is required: say which model the change lands on`,
				};
			}
		}
	}
	return { ok: true, event: value as AgentWalkthroughEvent };
}

/**
 * A guide that visits trails in other models must say so up front: `scope` lists every
 * trail it will visit, and each step must be one of them. A guide without a scope is
 * over the open model, so none of its steps may name a different model.
 */
function checkGuide(v: Record<string, unknown>, openModelId: string | undefined): string | null {
	const steps = v["steps"];
	if (!Array.isArray(steps)) return "`steps` must be an array";
	const scope = v["scope"] as { trails?: unknown } | undefined;
	if (scope === undefined) {
		for (const [i, step] of steps.entries()) {
			const modelId = (step as { modelId?: unknown } | null)?.modelId;
			if (typeof modelId === "string" && modelId !== "" && openModelId !== undefined && modelId !== openModelId) {
				return `steps[${i}] is in model "${modelId}", but the guide declares no scope. Declare \`scope: { trails: [...] }\` to walk trails in other models.`;
			}
		}
		return null;
	}
	if (!Array.isArray(scope.trails) || scope.trails.length === 0) {
		return "`scope.trails` must be a non-empty array of { modelId, trailId }";
	}
	const declared = new Set<string>();
	for (const [i, ref] of scope.trails.entries()) {
		const r = ref as { modelId?: unknown; trailId?: unknown } | null;
		if (typeof r?.modelId !== "string" || r.modelId === "" || typeof r.trailId !== "string" || r.trailId === "") {
			return `scope.trails[${i}] must have a string modelId and trailId`;
		}
		declared.add(`${r.modelId}/${r.trailId}`);
	}
	for (const [i, step] of steps.entries()) {
		const s = step as { modelId?: unknown; trailId?: unknown } | null;
		const modelId = typeof s?.modelId === "string" && s.modelId !== "" ? s.modelId : openModelId;
		if (modelId === undefined) continue; // no open model to default to; nothing to check against
		if (typeof s?.trailId !== "string" || !declared.has(`${modelId}/${s.trailId}`)) {
			return `steps[${i}] visits ${modelId}/${String(s?.trailId)}, which the guide's scope does not declare`;
		}
	}
	return null;
}

export function parseAgentWalkthroughEvent(value: unknown): AgentWalkthroughEvent | null {
	const checked = checkAgentWalkthroughEvent(value);
	return checked.ok ? checked.event : null;
}
