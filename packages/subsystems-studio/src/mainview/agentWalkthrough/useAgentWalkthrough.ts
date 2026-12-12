/**
 * Subscribes to `agentWalkthroughEvent` pushes for one model, runs the reducer,
 * and derives the host-local props `SubsystemComponentGraph` needs. Ported from
 * the story's `Prototype` component (9d35ca3). Returns `null` until the first
 * model has loaded (it seeds from the open model, then replays the host's
 * buffered events).
 *
 * Not ported yet: the multi-proposal synthetic view (`buildSyntheticModel`,
 * `proposalFocus`). The reducer tracks `change` / `activeProposalId`, but the
 * graph still shows the open model's own trails.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	buildStepEmphasisMap,
	emphasisKey,
	stepClaimKey,
	variationStepNumber,
	type StepEmphasisMap,
	type SubsystemComponent,
	type SubsystemComponentGraphProps,
	type SubsystemTrail,
	type SubsystemTrailStep,
} from "@principal-ai/subsystems-react";
import type {
	AgentWalkthroughEvent,
	GuideScope,
	GuideStep,
} from "../../shared/agentWalkthroughEvents";
import type { ComposedWalkthrough } from "./composeModel";
import { agentWalkthroughEventSubscribers, electrobun } from "../rpc";
import { deriveWalkthroughMarks } from "./walkthroughMarks";
import {
	applyWalkthroughEvent,
	initialWalkthroughState,
	rebaseWalkthrough,
	type WalkthroughState,
} from "./agentWalkthroughReducer";

type GraphOverlayProps = Pick<
	SubsystemComponentGraphProps,
	| "components"
	| "trails"
	| "focusedTrailStep"
	| "focusedVariationStepIndexes"
	| "proposedTrailIds"
	| "proposedStepKeys"
	| "stepNumberLabels"
	| "proposedStep"
	| "stepChange"
	| "stepHistory"
	| "proposedComponentAliases"
	| "workingComponentAliases"
	| "removedComponentAliases"
	| "stepEmphasis"
	| "trailChanges"
	| "stepChanges"
	| "componentChanges"
>;

export type AgentWalkthrough = {
	state: WalkthroughState;
	graphProps: GraphOverlayProps;
	activeGuideStep: GuideStep | undefined;
	activeGuideIndex: number;
	stepCount: number;
	moveStep: (delta: number) => void;
	/** The scope of a guide that still has to be swapped onto its composed model, else null. */
	scopeToCompose: GuideScope | null;
	/** Swap the guide onto its composed model (once its source models have loaded). */
	rebase: (composed: ComposedWalkthrough) => void;
	/** Remove the guidance emphasis attached to one step. */
	removeGuidance: (trail: SubsystemTrail, stepIndex: number) => void;
	/** Drop all walkthrough state and return to the plain model view. */
	dismiss: () => void;
};

type Seed = { components: SubsystemComponent[]; trails: SubsystemTrail[] };

export function useAgentWalkthrough(
	graphId: string,
	seed: Seed | undefined,
): AgentWalkthrough | null {
	const [state, setState] = useState<WalkthroughState | null>(null);

	// The seed is read once, when the model first loads; later model edits do
	// not rebase an in-flight walkthrough.
	const seedRef = useRef(seed);
	seedRef.current = seed;
	const hasSeed = seed !== undefined;

	// Subscribe first, then replay the host's buffer: a tab opened by the first
	// event mounts after that event was pushed. Live pushes are held until the
	// replay lands, and events are de-duplicated by id.
	useEffect(() => {
		if (!hasSeed || !seedRef.current) return;
		const seen = new Set<string>();
		const queue: AgentWalkthroughEvent[] = [];
		let replaying = true;
		let cancelled = false;
		setState(initialWalkthroughState(seedRef.current));

		const apply = (event: AgentWalkthroughEvent) => {
			if (seen.has(event.id)) return;
			seen.add(event.id);
			setState((prev) => (prev ? applyWalkthroughEvent(event, prev) : prev));
		};
		const onEvent = (payload: {
			graphId: string;
			event: AgentWalkthroughEvent;
		}) => {
			if (payload.graphId !== graphId) return;
			if (replaying) queue.push(payload.event);
			else apply(payload.event);
		};
		agentWalkthroughEventSubscribers.add(onEvent);

		void electrobun.rpc!.request
			.getAgentWalkthroughEvents({ graphId })
			.then((res) => {
				if (cancelled) return;
				for (const event of res.events) apply(event);
			})
			.catch(() => {
				/* no buffer yet; live pushes still arrive */
			})
			.finally(() => {
				if (cancelled) return;
				replaying = false;
				for (const event of queue) apply(event);
			});

		return () => {
			cancelled = true;
			agentWalkthroughEventSubscribers.delete(onEvent);
		};
	}, [graphId, hasSeed]);

	// A `walk-steps` event advances the guide on its own clock. Manual
	// navigation clears `walkRun`, which cancels it.
	useEffect(() => {
		const run = state?.walkRun;
		if (!run) return;
		if (run.index >= run.stepIds.length - 1) {
			setState((prev) =>
				prev && prev.walkRun === run ? { ...prev, walkRun: null } : prev,
			);
			return;
		}
		const timer = window.setTimeout(() => {
			const nextIndex = run.index + 1;
			const nextStepId = run.stepIds[nextIndex];
			if (!nextStepId) return;
			setState((prev) => {
				if (!prev || prev.walkRun !== run) return prev;
				return {
					...prev,
					walkRun: { ...run, index: nextIndex },
					walkthrough: prev.walkthrough
						? { ...prev.walkthrough, activeStepId: nextStepId }
						: prev.walkthrough,
				};
			});
		}, run.pauseMs);
		return () => window.clearTimeout(timer);
	}, [state?.walkRun]);

	const moveStep = useCallback((delta: number) => {
		setState((prev) => {
			const walkthrough = prev?.walkthrough;
			if (!prev || !walkthrough) return prev;
			const index = walkthrough.steps.findIndex(
				(s) => s.id === walkthrough.activeStepId,
			);
			const target = walkthrough.steps[index + delta];
			if (!target) return prev;
			return {
				...prev,
				walkRun: null,
				walkthrough: { ...walkthrough, activeStepId: target.id },
			};
		});
	}, []);

	const dismiss = useCallback(() => setState(null), []);

	const rebase = useCallback(
		(composed: ComposedWalkthrough) =>
			setState((prev) => (prev ? rebaseWalkthrough(prev, composed) : prev)),
		[],
	);

	const removeGuidance = useCallback((trail: SubsystemTrail, stepIndex: number) => {
		const target = trail.steps[stepIndex];
		if (!target) return;
		const key = stepClaimKey(target);
		setState((prev) =>
			prev
				? {
						...prev,
						records: prev.records.filter(
							(r) => !(r.trailId === trail.id && r.stepKey === key),
						),
					}
				: prev,
		);
	}, []);

	const visibleComponents = useMemo(() => {
		if (!state) return [];
		const pending = state.pendingComponent;
		if (
			!pending ||
			state.lastDecision === "rejected" ||
			state.components.some((c) => c.alias === pending.alias)
		) {
			return state.components;
		}
		return [...state.components, pending];
	}, [state]);

	// Proposals are host-local until resolved but still need to be in the graph
	// so the guide can focus their trail/step before the decision.
	const visibleTrails = useMemo(() => {
		if (!state) return [];
		const pendingTrail = state.pendingTrail;
		if (
			pendingTrail &&
			state.lastDecision !== "rejected" &&
			!state.trails.some((t) => t.id === pendingTrail.id)
		) {
			return [...state.trails, pendingTrail];
		}
		// The staged variation sits right after the step it varies, and stays
		// there after acceptance — only its colour changes.
		const pendingStep = state.pendingStep;
		if (!pendingStep || state.lastDecision) return state.trails;
		return state.trails.map((trail) =>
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
		);
	}, [state]);

	const activeGuideIndex = useMemo(
		() =>
			state?.walkthrough
				? state.walkthrough.steps.findIndex(
						(s) => s.id === state.walkthrough?.activeStepId,
					)
				: -1,
		[state?.walkthrough],
	);
	const activeGuideStep =
		activeGuideIndex >= 0 ? state?.walkthrough?.steps[activeGuideIndex] : undefined;

	// Emphasis is a step effect: guidance attached to a guide step lands on the
	// model when that step becomes active.
	useEffect(() => {
		if (!activeGuideStep?.guidance) return;
		const trail = visibleTrails.find((t) => t.id === activeGuideStep.trailId);
		const step = trail?.steps[activeGuideStep.stepIndex ?? -1];
		if (!trail || !step) return;
		const stepKey = stepClaimKey(step);
		const guidance = activeGuideStep.guidance;
		setState((prev) => {
			if (!prev) return prev;
			if (prev.records.some((r) => r.trailId === trail.id && r.stepKey === stepKey)) {
				return prev;
			}
			return {
				...prev,
				records: [
					...prev.records,
					{
						trailId: trail.id,
						stepKey,
						guidance,
						provenance: { source: "agent", author: "agent", at: new Date().toISOString() },
					},
				],
			};
		});
	}, [activeGuideStep, visibleTrails]);

	const emphasis: StepEmphasisMap | undefined = useMemo(
		() => (state ? buildStepEmphasisMap(state.records) : undefined),
		[state],
	);

	// While `agent-working` is active, light up the components it is working
	// on: the pending proposal's participants, or the current step's.
	const workingComponentAliases = useMemo(() => {
		if (!state?.agentWorkingOn) return undefined;
		const aliases = new Set<string>();
		const addStep = (step?: SubsystemTrailStep) => {
			if (!step) return;
			aliases.add(step.from);
			aliases.add(step.to);
		};
		if (state.pendingComponent) aliases.add(state.pendingComponent.alias);
		if (state.pendingRemoval) aliases.add(state.pendingRemoval);
		state.pendingTrail?.steps.forEach(addStep);
		if (state.pendingStep) {
			addStep(state.pendingStep.step);
		} else if (activeGuideStep?.trailId) {
			const trail = visibleTrails.find((t) => t.id === activeGuideStep.trailId);
			if (activeGuideStep.stepIndex == null) trail?.steps.forEach(addStep);
			else addStep(trail?.steps[activeGuideStep.stepIndex]);
		}
		return aliases.size ? aliases : undefined;
	}, [state, activeGuideStep, visibleTrails]);

	const focusedVariationStepIndexes = useMemo(() => {
		const pending = state?.pendingStep;
		if (!state || !pending || state.lastDecision === "rejected") return undefined;
		if (state.lastDecision && !state.stepChange) return undefined;
		return new Map<string, ReadonlySet<number>>([
			[pending.trailId, new Set([pending.stepIndex, pending.stepIndex + 1])],
		]);
	}, [state]);

	// Once accepted, the variation keeps its `2a` label in the panel even
	// though it is now an ordinary step.
	const stepNumberLabels = useMemo(() => {
		const pending = state?.pendingStep;
		if (!state || !state.lastDecision || !pending || !state.stepChange) {
			return undefined;
		}
		return new Map<string, string>([
			[
				emphasisKey(pending.trailId, pending.step),
				variationStepNumber(pending.stepIndex + 1),
			],
		]);
	}, [state]);

	const focusedTrailStep = useMemo(() => {
		if (!state?.walkthrough) return undefined;
		if (!activeGuideStep) return null;
		return {
			trailId: activeGuideStep.trailId,
			stepIndex: activeGuideStep.stepIndex,
			showFile:
				activeGuideStep.stepIndex == null ? false : (activeGuideStep.showFile ?? false),
		};
	}, [state?.walkthrough, activeGuideStep]);

	// What proposals do to the open model's trails, drawn with the same colour and badge as in a
	// proposal's own view.
	const marks = useMemo(
		() => (state ? deriveWalkthroughMarks(state, graphId, visibleTrails) : null),
		[state, graphId, visibleTrails],
	);

	return useMemo(() => {
		if (!state) return null;
		const staged = !state.lastDecision;
		return {
			state,
			activeGuideStep,
			activeGuideIndex,
			stepCount: state.walkthrough?.steps.length ?? 0,
			moveStep,
			scopeToCompose:
				state.walkthrough?.scope && !state.walkthrough.rebased ? state.walkthrough.scope : null,
			rebase,
			removeGuidance,
			dismiss,
			graphProps: {
				components: visibleComponents,
				trails: visibleTrails,
				focusedTrailStep,
				focusedVariationStepIndexes,
				proposedTrailIds:
					state.pendingTrail && staged ? new Set([state.pendingTrail.id]) : undefined,
				proposedStepKeys:
					state.pendingStep && staged
						? new Set([emphasisKey(state.pendingStep.trailId, state.pendingStep.step)])
						: undefined,
				stepNumberLabels,
				proposedStep: state.pendingStep && staged ? state.pendingStep : null,
				stepChange: state.stepChange,
				stepHistory: state.stepHistory,
				proposedComponentAliases:
					state.pendingComponent && staged
						? new Set([state.pendingComponent.alias])
						: undefined,
				workingComponentAliases,
				removedComponentAliases: state.removedComponentAliases,
				stepEmphasis: emphasis,
				trailChanges: marks?.trailChanges,
				stepChanges: marks?.stepChanges,
				componentChanges: marks?.componentChanges,
			},
		};
	}, [
		state,
		activeGuideStep,
		activeGuideIndex,
		moveStep,
		rebase,
		removeGuidance,
		dismiss,
		visibleComponents,
		visibleTrails,
		focusedTrailStep,
		focusedVariationStepIndexes,
		stepNumberLabels,
		workingComponentAliases,
		emphasis,
		marks,
	]);
}
