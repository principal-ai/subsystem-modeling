import { describe, expect, test } from "bun:test";
import type { AgentWalkthroughEvent, HostChange } from "../../shared/agentWalkthroughEvents";
import { applyWalkthroughEvent, initialWalkthroughState, rebaseWalkthrough } from "./agentWalkthroughReducer";
import { composeWalkthrough, type ContextSourceModel } from "./composeModel";
import { deriveWalkthroughMarks } from "./walkthroughMarks";
import {
	BOOKING_ID,
	bookingSeed,
	crossModelWalkthroughScript,
	fixtureModels,
	refundChange,
	refundChangeScript,
	stepProposalScript,
} from "./__fixtures__/refundWalkthrough";

const play = (events: AgentWalkthroughEvent[]) =>
	events.reduce((s, e) => applyWalkthroughEvent(e, s), initialWalkthroughState(bookingSeed));
const marksOf = (state: ReturnType<typeof play>, visible = state.trails) => {
	const m = deriveWalkthroughMarks(state, BOOKING_ID, visible);
	return {
		trails: Object.fromEntries(m.trailChanges),
		steps: Object.fromEntries([...m.stepChanges].map(([id, s]) => [id, Object.fromEntries(s)])),
	};
};
const upTo = (script: AgentWalkthroughEvent[], id: string) => script.slice(0, script.findIndex((e) => e.id === id) + 1);
const decision = (decision: "accepted" | "rejected"): AgentWalkthroughEvent => ({ kind: "agent-decision", id: "d", text: "t", decision });

describe("single proposals", () => {
	test("a step replacement: the trail is changed; the step it replaces is removed, its variation added", () => {
		// The cancel trail's step 1 is replaced; the variation is inserted right after it, at 2.
		const expected: ReturnType<typeof marksOf> = {
			trails: { "wt-cancel": "changed" },
			steps: { "wt-cancel": { 1: "removed", 2: "added" } },
		};
		expect(marksOf(play(upTo(stepProposalScript, "s-7")))).toEqual(expected);
		expect(marksOf(play([...upTo(stepProposalScript, "s-7"), decision("accepted")]))).toEqual(expected);
	});

	test("a declined proposal marks nothing", () => {
		expect(marksOf(play([...upTo(stepProposalScript, "s-7"), decision("rejected")]))).toEqual({ trails: {}, steps: {} });
	});

	test("a new trail is added", () => {
		const trail = refundChange.proposals[0]!.delta.kind === "trail-replace" ? refundChange.proposals[0]!.delta.afterTrail : null!;
		const state = play([{ kind: "propose-trail", id: "p", trail, rationale: "r" }]);
		expect(marksOf(state, [...state.trails, trail])).toEqual({ trails: { [trail.id]: "added" }, steps: {} });
	});

	test("a component removal: staged marks the touching steps, accepted only the trail", () => {
		const staged = play([{ kind: "propose-component-removal", id: "r", componentAlias: "mailer", rationale: "r" }]);
		expect(marksOf(staged)).toEqual({ trails: { "wt-book": "changed" }, steps: { "wt-book": { 2: "removed" } } });
		// Accepted: the steps are dropped (a ghost in the graph), so there is nothing to mark on them.
		expect(marksOf(applyWalkthroughEvent(decision("accepted"), staged))).toEqual({
			trails: { "wt-book": "changed" },
			steps: {},
		});
	});
});

describe("a change's proposals on the open model", () => {
	test("replacing a trail marks the old one changed and the steps it drops removed; a removal likewise", () => {
		const state = play([{ kind: "open-proposal-context", id: "c", change: refundChange }]);
		expect(marksOf(state)).toEqual({
			// p-cancel-trail replaces wt-cancel (api→store is dropped); p-retire-mailer shortens wt-book.
			// p-refund-audit lands on Payments, so it is not the open model's to mark.
			trails: { "wt-cancel": "changed", "wt-book": "changed" },
			steps: { "wt-cancel": { 1: "removed" }, "wt-book": { 2: "removed" } },
		});
	});

	test("a declined proposal marks nothing", () => {
		const state = play([{ kind: "open-proposal-context", id: "c", change: refundChange }, decision("rejected")]);
		expect(marksOf(state)).toEqual({ trails: {}, steps: {} });
	});

	test("where two proposals touch one trail, the most severe mark wins", () => {
		const replace = refundChange.proposals[0]!;
		const change: HostChange = {
			...refundChange,
			proposals: [
				replace, // wt-cancel: changed
				{
					id: "p-drop-api",
					name: "Drop api",
					status: "staged",
					rationale: "r",
					context: [],
					// Every step of wt-cancel runs through `api`, so this removes the trail.
					delta: { kind: "component-remove", modelId: BOOKING_ID, componentAlias: "api" },
				},
			],
		};
		expect(marksOf(play([{ kind: "open-proposal-context", id: "c", change }])).trails["wt-cancel"]).toBe("removed");
	});

	test("a scoped walkthrough shows a composed model, so it is not marked", () => {
		const sources = new Map<string, ContextSourceModel>(
			Object.values(fixtureModels).map((m) => [m.id, { id: m.id, title: m.title, components: m.components, trails: m.trails }]),
		);
		const guide = crossModelWalkthroughScript.find((e) => e.kind === "guide");
		const state = rebaseWalkthrough(
			play([...crossModelWalkthroughScript, { kind: "open-proposal-context", id: "c", change: refundChange }]),
			composeWalkthrough(guide?.kind === "guide" ? guide.scope! : { trails: [] }, sources, BOOKING_ID),
		);
		expect(marksOf(state)).toEqual({ trails: {}, steps: {} });
	});
});

test("the refund change script marks the open model once its change opens", () => {
	const before = marksOf(play(upTo(refundChangeScript, "c-6")));
	const after = marksOf(play(upTo(refundChangeScript, "c-7")));
	expect(before).toEqual({ trails: {}, steps: {} });
	expect(Object.keys(after.trails).sort()).toEqual(["wt-book", "wt-cancel"]);
});

describe("component marks", () => {
	const componentsOf = (state: ReturnType<typeof play>) =>
		Object.fromEntries(deriveWalkthroughMarks(state, BOOKING_ID, state.trails).componentChanges);

	test("a single proposal marks its component: a new one added, a removal removed (staged and accepted)", () => {
		const add = refundChange.proposals[1]!.delta;
		if (add.kind !== "component-add") throw new Error("fixture should add a component");
		const staged = play([{ kind: "propose-component", id: "p", component: add.component, trail: add.trail, rationale: "r" }]);
		expect(componentsOf(staged)).toEqual({ [add.component.alias]: "added" });
		expect(componentsOf(applyWalkthroughEvent(decision("accepted"), staged))).toEqual({ [add.component.alias]: "added" });

		const removal = play([{ kind: "propose-component-removal", id: "r", componentAlias: "mailer", rationale: "r" }]);
		expect(componentsOf(removal)).toEqual({ mailer: "removed" });
		expect(componentsOf(applyWalkthroughEvent(decision("accepted"), removal))).toEqual({ mailer: "removed" });
		expect(componentsOf(applyWalkthroughEvent(decision("rejected"), removal))).toEqual({});
	});

	test("a change marks a removal that lands on the open model, and ignores one that lands elsewhere", () => {
		const state = play([{ kind: "open-proposal-context", id: "c", change: refundChange }]);
		// p-retire-mailer removes Booking's mailer; p-refund-audit adds a Payments component, not on this graph.
		expect(componentsOf(state)).toEqual({ mailer: "removed" });
	});
});

