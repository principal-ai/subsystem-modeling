import { describe, expect, test } from "bun:test";
import type { AgentWalkthroughEvent } from "../../shared/agentWalkthroughEvents";
import {
	applyWalkthroughEvent,
	initialWalkthroughState,
	rebaseWalkthrough,
} from "./agentWalkthroughReducer";
import { composeWalkthrough, type ContextSourceModel } from "./composeModel";
import { BOOKING_ID, bookingSeed, fixtureModels, PAYMENTS_ID } from "./__fixtures__/refundWalkthrough";

const run = (events: AgentWalkthroughEvent[]) =>
	events.reduce((s, e) => applyWalkthroughEvent(e, s), initialWalkthroughState({ components: [], trails: [] }));

describe("agent-working", () => {
	test("records what the agent is working on and, when it says so, which proposal", () => {
		const tied = run([{ kind: "agent-working", id: "e1", text: "t", workingOn: "the mailer", proposalId: "p2" }]);
		expect(tied.agentWorkingOn).toBe("the mailer");
		expect(tied.agentWorkingProposalId).toBe("p2");
		const untied = run([{ kind: "agent-working", id: "e1", text: "t", workingOn: "everything" }]);
		expect(untied.agentWorkingProposalId).toBeNull();
	});

	test("plain narration and a decision clear it, proposal included", () => {
		const working: AgentWalkthroughEvent = { kind: "agent-working", id: "e1", text: "t", workingOn: "x", proposalId: "p1" };
		for (const next of [
			{ kind: "agent", id: "e2", text: "done" } as const,
			{ kind: "agent-decision", id: "e2", text: "ok", decision: "accepted" } as const,
		]) {
			const state = run([working, next]);
			expect(state.agentWorkingOn).toBeNull();
			expect(state.agentWorkingProposalId).toBeNull();
		}
	});

	test("a later agent-working replaces the earlier proposal", () => {
		const state = run([
			{ kind: "agent-working", id: "e1", text: "t", workingOn: "a", proposalId: "p1" },
			{ kind: "agent-working", id: "e2", text: "t", workingOn: "b" },
		]);
		expect(state.agentWorkingOn).toBe("b");
		expect(state.agentWorkingProposalId).toBeNull();
	});
});

describe("a guide with a declared scope", () => {
	const sources = new Map<string, ContextSourceModel>(
		Object.values(fixtureModels).map((m) => [
			m.id,
			{ id: m.id, title: m.title, components: m.components, trails: m.trails },
		]),
	);
	const scoped: AgentWalkthroughEvent = {
		kind: "guide",
		id: "g1",
		question: "How does cancel reach payments?",
		scope: {
			trails: [
				{ modelId: BOOKING_ID, trailId: "wt-cancel" },
				{ modelId: PAYMENTS_ID, trailId: "pt-refund" },
			],
		},
		steps: [
			{ id: "a", title: "1", trailId: "wt-cancel", body: "b" }, // the open model by default
			{ id: "b", title: "2", trailId: "wt-cancel", stepIndex: 1, body: "b" },
			{ id: "c", title: "3", modelId: PAYMENTS_ID, trailId: "pt-refund", stepIndex: 0, body: "b" },
		],
	};
	const start = () => initialWalkthroughState(bookingSeed);
	const compose = () => composeWalkthrough(scoped.kind === "guide" ? scoped.scope! : { trails: [] }, sources, BOOKING_ID);

	test("it waits on the open model until its composed model is ready", () => {
		const state = applyWalkthroughEvent(scoped, start());
		expect(state.trails).toBe(bookingSeed.trails); // not swapped yet
		expect(state.walkthrough).toMatchObject({ rebased: false, scope: scoped.kind === "guide" ? scoped.scope : null });
	});

	test("rebasing swaps in the composed model and rewrites each step onto it", () => {
		const state = rebaseWalkthrough(applyWalkthroughEvent(scoped, start()), compose());
		expect(state.trails.map((t) => t.id)).toEqual([`${BOOKING_ID}::wt-cancel`, `${PAYMENTS_ID}::pt-refund`]);
		expect(state.walkthrough?.rebased).toBe(true);
		expect(state.walkthrough?.steps.map((st) => [st.trailId, st.stepIndex])).toEqual([
			[`${BOOKING_ID}::wt-cancel`, undefined],
			[`${BOOKING_ID}::wt-cancel`, 1],
			[`${PAYMENTS_ID}::pt-refund`, 0],
		]);
	});

	test("rebasing twice changes nothing the second time", () => {
		const once = rebaseWalkthrough(applyWalkthroughEvent(scoped, start()), compose());
		expect(rebaseWalkthrough(once, compose())).toBe(once);
	});

	test("a later guide with no scope returns to the open model", () => {
		const rebased = rebaseWalkthrough(applyWalkthroughEvent(scoped, start()), compose());
		const next = applyWalkthroughEvent(
			{ kind: "guide", id: "g2", question: "q", steps: [{ id: "x", title: "1", trailId: "wt-book", body: "b" }] },
			rebased,
		);
		expect(next.trails).toBe(bookingSeed.trails);
		expect(next.components).toBe(bookingSeed.components);
		expect(next.walkthrough).toMatchObject({ scope: undefined, rebased: false });
	});

	test("it keeps the agent's description of the walkthrough", () => {
		const state = applyWalkthroughEvent(
			{ kind: "guide", id: "g", question: "q", description: "What this covers.", steps: [] },
			start(),
		);
		expect(state.walkthrough?.description).toBe("What this covers.");
		const without = applyWalkthroughEvent({ kind: "guide", id: "g2", question: "q", steps: [] }, start());
		expect(without.walkthrough?.description).toBeUndefined();
	});
});
