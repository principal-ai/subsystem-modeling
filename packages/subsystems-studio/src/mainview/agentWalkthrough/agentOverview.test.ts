import { describe, expect, test } from "bun:test";
import type { SubsystemComponent, SubsystemTrail } from "@principal-ai/subsystems-react";
import type { AgentWalkthroughEvent, HostChange } from "../../shared/agentWalkthroughEvents";
import { applyWalkthroughEvent, initialWalkthroughState } from "./agentWalkthroughReducer";
import { deriveOverview } from "./agentOverview";

const component = (alias: string): SubsystemComponent => ({
	alias,
	name: alias.toUpperCase(),
	construct: "function",
	file: `src/${alias}.ts`,
	purl: "pkg:github/acme/x",
	symbol: alias,
});
const trail: SubsystemTrail = {
	id: "t1",
	title: "Book a slot",
	steps: [
		{
			from: "a",
			to: "b",
			mechanism: "calls",
			file: "src/a.ts",
			span: { startLine: 1, endLine: 1, contentHash: "x" },
			purl: "pkg:github/acme/x#src/a.ts",
			symbol: "a.go",
			annotation: "a calls b",
		},
	],
};
const seed = { components: [component("a"), component("b")], trails: [trail] };
const ctx = { primary: { id: "m-main", title: "Booking" }, titles: { payments: "Payments" } };

const run = (events: AgentWalkthroughEvent[]) =>
	events.reduce((s, e) => applyWalkthroughEvent(e, s), initialWalkthroughState(seed));

const change: HostChange = {
	id: "chg",
	name: "Add refund handling",
	rationale: "one decision",
	status: "staged",
	proposals: [
		{
			id: "p1",
			name: "Replace cancel trail",
			status: "staged",
			rationale: "r1",
			context: [
				{ modelId: "booking", trailId: "wt-cancel", stepKey: "k1", label: "Cancel stops at the store" },
				{ modelId: "payments", trailId: "pt-refund", stepKey: "k2", label: "Payments reverses charges" },
			],
			delta: { kind: "trail-replace", modelId: "booking", beforeTrailId: "wt-cancel", afterTrail: trail },
		},
		{
			id: "p2",
			name: "Add RefundAudit",
			status: "staged",
			rationale: "r2",
			context: [{ modelId: "payments", trailId: "pt-refund", stepKey: "k3", label: "No audit owner" }],
			delta: { kind: "component-add", modelId: "payments", component: component("audit"), trail },
		},
	],
};

describe("deriveOverview", () => {
	test("starts idle with only the open model", () => {
		const o = deriveOverview(run([]), ctx);
		expect(o.status.phase).toBe("idle");
		expect(o.models.map((m) => m.id)).toEqual(["m-main"]);
		expect(o.models[0]!.role).toBe("primary");
		expect(o.position).toBeNull();
		expect(o.activity).toEqual([]);
	});

	test("captures the task and the walk position", () => {
		const o = deriveOverview(
			run([
				{ kind: "prompt", id: "e1", text: "Walk me through booking" },
				{
					kind: "guide",
					id: "e2",
					question: "How is a booking made?",
					steps: [{ id: "g1", title: "1 · Frame", trailId: "t1", body: "b" }],
				},
			]),
			ctx,
		);
		expect(o.task).toEqual({ prompt: "Walk me through booking", question: "How is a booking made?" });
		expect(o.position).toMatchObject({ stepNumber: 1, stepCount: 1, trailTitle: "Book a slot" });
		expect(o.activity.map((a) => a.kind)).toEqual(["guide", "prompt"]); // newest first
	});

	test("single step proposal: awaiting, then accepted", () => {
		const events: AgentWalkthroughEvent[] = [
			{
				kind: "guide",
				id: "e1",
				question: "q",
				steps: [{ id: "g1", title: "1 · Frame", trailId: "t1", body: "b" }],
			},
			{
				kind: "propose-step",
				id: "e2",
				trailId: "t1",
				stepIndex: 0,
				step: { ...trail.steps[0]!, symbol: "a.go2" },
				rationale: "Bound it",
			},
		];
		const awaiting = deriveOverview(run(events), ctx);
		expect(awaiting.status.phase).toBe("awaiting");
		expect(awaiting.proposals).toHaveLength(1);
		expect(awaiting.models[0]!.trails).toEqual([
			{
				trailId: "t1",
				title: "Book a slot",
				effects: [{ proposalId: awaiting.proposals[0]!.id, kind: "change-trail" }],
				citedBy: [],
				notes: [],
			},
		]);
		expect(awaiting.proposals[0]).toMatchObject({
			kind: "step",
			status: "staged",
			rationale: "Bound it",
			modelIds: ["m-main"], // a single proposal acts on the open model
		});
		const done = deriveOverview(
			run([...events, { kind: "agent-decision", id: "e3", text: "ok", decision: "accepted" }]),
			ctx,
		);
		expect(done.status.phase).toBe("accepted");
		expect(done.proposals[0]!.status).toBe("accepted");
	});

	test("multi-proposal change lists the models it pulls trails from", () => {
		const o = deriveOverview(
			run([
				{ kind: "open-proposal-context", id: "e1", change },
				{ kind: "activate-proposal", id: "e2", proposalId: "p2" },
			]),
			ctx,
		);
		expect(o.change?.name).toBe("Add refund handling");
		expect(o.proposals.map((p) => [p.id, p.active])).toEqual([["p1", false], ["p2", true]]);
		const byId = Object.fromEntries(o.models.map((m) => [m.id, m]));
		expect(Object.keys(byId)).toEqual(["m-main", "booking", "payments"]);
		expect(byId["payments"]!.title).toBe("Payments");
		// One row per trail, however a proposal touches it. Titles fall back to ids until known.
		expect(byId["booking"]!.title).toBe("booking"); // id fallback
		expect(byId["booking"]!.trails).toEqual([
			{
				trailId: "wt-cancel",
				title: "wt-cancel",
				// The replaced trail is also cited, so it is one row, not two.
				replacedBy: "Book a slot",
				effects: [{ proposalId: "p1", kind: "change-trail" }],
				citedBy: ["p1"],
				notes: ["Cancel stops at the store"],
			},
		]);
		expect(byId["payments"]!.trails).toEqual([
			{
				trailId: "pt-refund",
				title: "pt-refund",
				effects: [],
				citedBy: ["p1", "p2"],
				notes: ["Payments reverses charges", "No audit owner"],
			},
			// The trail the new component brings lands on the model the agent names.
			{
				trailId: "t1",
				title: "Book a slot",
				effects: [{ proposalId: "p2", kind: "add-trail" }],
				citedBy: [],
				notes: [],
			},
		]);
		// Proposals know every model they touch: what they cite and where they land.
		expect(o.proposals.map((p) => p.modelIds)).toEqual([
			["booking", "payments"],
			["payments"],
		]);
	});

	test("trail titles come from the lookup when the model is not the open one", () => {
		const o = deriveOverview(run([{ kind: "open-proposal-context", id: "e1", change }]), {
			...ctx,
			trailTitle: (modelId, trailId) =>
				(
					{ "booking/wt-cancel": "Cancel a booking", "payments/pt-refund": "Issue refund" } as Record<string, string>
				)[`${modelId}/${trailId}`],
		});
		const byId = Object.fromEntries(o.models.map((m) => [m.id, m]));
		expect(byId["booking"]!.trails[0]!.title).toBe("Cancel a booking");
		expect(byId["payments"]!.trails[0]!.title).toBe("Issue refund");
	});

	test("one decision resolves the whole change; source view marks the model", () => {
		const o = deriveOverview(
			run([
				{ kind: "open-proposal-context", id: "e1", change },
				{ kind: "open-source-model", id: "e2", sourceModelId: "payments", sourceTrailId: "pt-refund" },
				{ kind: "agent-decision", id: "e3", text: "all", decision: "rejected" },
			]),
			ctx,
		);
		expect(o.status.phase).toBe("declined");
		expect(o.proposals.every((p) => p.status === "rejected")).toBe(true);
		expect(o.models.find((m) => m.id === "payments")!.viewing).toBe(true);
	});

	test("component removal: a trail that loses every step is removed, one that loses some changed", () => {
		const twoStep: SubsystemTrail = {
			id: "t2",
			title: "Two steps",
			steps: [trail.steps[0]!, { ...trail.steps[0]!, from: "b", to: "c" }],
		};
		const events: AgentWalkthroughEvent[] = [
			{ kind: "propose-component-removal", id: "r1", componentAlias: "a", rationale: "retire" },
		];
		const seeded = { components: [component("a"), component("b"), component("c")], trails: [trail, twoStep] };
		const staged = events.reduce((s, e) => applyWalkthroughEvent(e, s), initialWalkthroughState(seeded));
		const kinds = (o: ReturnType<typeof deriveOverview>) =>
			o.models[0]!.trails.map((t) => [t.title, t.effects.map((e) => e.kind)]);
		expect(kinds(deriveOverview(staged, ctx))).toEqual([
			["Book a slot", ["remove-trail"]], // its only step touched `a`
			["Two steps", ["change-trail"]], // lost one of two
		]);
		// The same answer after the agent accepts and the steps are dropped.
		const accepted = applyWalkthroughEvent(
			{ kind: "agent-decision", id: "r2", text: "ok", decision: "accepted" },
			staged,
		);
		expect(kinds(deriveOverview(accepted, ctx))).toEqual([
			["Book a slot", ["remove-trail"]],
			["Two steps", ["change-trail"]],
		]);
	});

	test("a scoped walkthrough lists the models and trails it declared it will visit", () => {
		const o = deriveOverview(
			run([
				{
					kind: "guide",
					id: "g",
					question: "q",
					scope: { trails: [{ modelId: "m-main", trailId: "t1" }, { modelId: "payments", trailId: "pt-refund" }] },
					steps: [{ id: "s", title: "1", trailId: "t1", body: "b" }],
				},
			]),
			{ ...ctx, trailTitle: (m, t) => (m === "payments" && t === "pt-refund" ? "Issue refund" : undefined) },
		);
		const byId = Object.fromEntries(o.models.map((m) => [m.id, m]));
		expect(Object.keys(byId)).toEqual(["m-main", "payments"]);
		expect(byId["m-main"]!.trails.map((t) => t.title)).toEqual(["Book a slot"]);
		expect(byId["payments"]!.title).toBe("Payments");
		expect(byId["payments"]!.trails.map((t) => [t.title, t.effects, t.citedBy])).toEqual([["Issue refund", [], []]]);
	});
});
