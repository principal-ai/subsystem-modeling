import { describe, expect, test } from "bun:test";
import type { AgentWalkthroughEvent } from "../../shared/agentWalkthroughEvents";
import { applyWalkthroughEvent, initialWalkthroughState } from "./agentWalkthroughReducer";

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
