import { describe, expect, test } from "bun:test";
import type { AgentWalkthroughEvent } from "../../shared/agentWalkthroughEvents";
import { applyWalkthroughEvent, initialWalkthroughState, rebaseWalkthrough } from "./agentWalkthroughReducer";
import { deriveOverview } from "./agentOverview";
import { composeWalkthrough, type ContextSourceModel } from "./composeModel";
import { projectProposal } from "./proposalContext";
import { checkAgentWalkthroughEvent } from "../../shared/agentWalkthroughEvents";
import {
	BOOKING_ID,
	bookingSeed,
	crossModelWalkthroughScript,
	fixtureModels,
	refundChange,
	refundChangeScript,
	stepProposalScript,
} from "./__fixtures__/refundWalkthrough";

/**
 * The story scripts are fixtures the stories play; these tests play them the way the tab does,
 * so a script that drifts from the contract or the components fails here, not on screen.
 */

const sources = new Map<string, ContextSourceModel>(
	Object.values(fixtureModels).map((m) => [
		m.id,
		{ id: m.id, title: m.title, components: m.components, trails: m.trails },
	]),
);
const play = (script: AgentWalkthroughEvent[]) =>
	script.reduce((s, e) => applyWalkthroughEvent(e, s), initialWalkthroughState(bookingSeed));
const overviewOf = (state: ReturnType<typeof play>) =>
	deriveOverview(state, {
		primary: { id: BOOKING_ID, title: fixtureModels[BOOKING_ID].title },
		titles: Object.fromEntries([...sources].map(([id, m]) => [id, m.title])),
		trailTitle: (m, t) => sources.get(m)?.trails.find((x) => x.id === t)?.title,
	});

describe("story scripts", () => {
	test.each([
		["step proposal", stepProposalScript],
		["refund change", refundChangeScript],
		["cross-model walkthrough", crossModelWalkthroughScript],
	])("%s: every event passes the route's validation, as the agent's would", (_name, script) => {
		for (const event of script) {
			const checked = checkAgentWalkthroughEvent(event, BOOKING_ID);
			expect(checked.ok, `${event.id} (${event.kind}): ${checked.ok ? "" : checked.error}`).toBe(true);
		}
	});

	test.each([
		["step proposal", stepProposalScript],
		["refund change", refundChangeScript],
		["cross-model walkthrough", crossModelWalkthroughScript],
	])("%s: plays through and has an overview at every point", (_name, script) => {
		for (let cursor = 0; cursor <= script.length; cursor++) {
			const state = play(script.slice(0, cursor));
			expect(() => overviewOf(state)).not.toThrow();
		}
	});

	test.each([
		["step proposal", stepProposalScript],
		["refund change", refundChangeScript],
		["cross-model walkthrough", crossModelWalkthroughScript],
	])("%s: the guide has a description, or the story's sidebar shows none", (_name, script) => {
		const guide = script.find((e) => e.kind === "guide");
		expect(guide?.kind === "guide" && guide.description).toBeTruthy();
	});

	test("the refund change projects every proposal, in every state, with nothing unresolved", () => {
		for (const proposal of refundChange.proposals) {
			for (const status of ["staged", "accepted", "rejected"] as const) {
				const projected = projectProposal({ ...proposal, status }, sources);
				expect(projected.unresolved, `${proposal.id} ${status}`).toEqual([]);
				expect(projected.trails.length, `${proposal.id} ${status}`).toBeGreaterThan(0);
			}
		}
	});

	test("the cross-model walkthrough composes its declared trails, with every step landing on one", () => {
		const guide = crossModelWalkthroughScript.find((e) => e.kind === "guide");
		if (guide?.kind !== "guide" || !guide.scope) throw new Error("the fixture should declare a scope");
		const composed = composeWalkthrough(guide.scope, sources, BOOKING_ID);
		expect(composed.unresolved).toEqual([]);
		expect(composed.trails).toHaveLength(guide.scope.trails.length);
		const rebased = rebaseWalkthrough(play(crossModelWalkthroughScript), composed);
		const ids = new Set(rebased.trails.map((t) => t.id));
		for (const step of rebased.walkthrough!.steps) {
			expect(ids.has(step.trailId), `${step.id} → ${step.trailId}`).toBe(true);
			if (step.stepIndex !== undefined) {
				expect(step.stepIndex).toBeLessThan(rebased.trails.find((t) => t.id === step.trailId)!.steps.length);
			}
		}
	});
});
