import { describe, expect, test } from "bun:test";
import type { SubsystemComponent, SubsystemTrail } from "@principal-ai/subsystems-react";
import type { HostProposal } from "../../shared/agentWalkthroughEvents";
import { modelOfTrail, projectProposal, type ContextSourceModel } from "./proposalContext";
import {
	BOOKING_ID,
	fixtureModels,
	PAYMENTS_ID,
	refundChange,
} from "./__fixtures__/refundWalkthrough";

const sources = new Map<string, ContextSourceModel>(
	Object.values(fixtureModels).map((m) => [
		m.id,
		{ id: m.id, title: m.title, components: m.components, trails: m.trails },
	]),
);
const proposal = (id: string, status: HostProposal["status"] = "staged"): HostProposal => ({
	...refundChange.proposals.find((p) => p.id === id)!,
	status,
});
const trailIds = (p: ReturnType<typeof projectProposal>) => p.trails.map((t) => t.id);
const aliases = (p: ReturnType<typeof projectProposal>) => p.components.map((c) => c.alias);

describe("projectProposal", () => {
	test("staged trail replacement: cited trails from both models, replacement previewed beside them", () => {
		const p = projectProposal(proposal("p-cancel-trail"), sources);
		expect(trailIds(p)).toEqual([
			`${BOOKING_ID}::wt-cancel`,
			`${PAYMENTS_ID}::pt-refund`,
			`${BOOKING_ID}::wt-cancel-refund`,
		]);
		expect([...p.proposedTrailIds]).toEqual([`${BOOKING_ID}::wt-cancel-refund`]);
		expect(p.title).toBe("Replace cancel trail");
		expect(p.description).toContain("missing refund hop");
		// Titles are as authored; the owning model is read from the id.
		expect(p.trails.map((t) => t.title)).toEqual([
			"Cancel a booking",
			"Issue refund",
			"Cancel with a refund intent",
		]);
		expect(p.trails.map((t) => modelOfTrail(t.id))).toEqual([BOOKING_ID, PAYMENTS_ID, BOOKING_ID]);
		// The cited step is focused, by its index in the original trail.
		expect(p.focusedTrailStep).toEqual({ trailId: `${BOOKING_ID}::wt-cancel`, stepIndex: 1, showFile: false });
		expect(p.unresolved).toEqual([]);
	});

	test("cross-model steps resolve through `modelId::alias`", () => {
		const p = projectProposal(proposal("p-cancel-trail"), sources);
		const replacement = p.trails.find((t) => t.id === `${BOOKING_ID}::wt-cancel-refund`)!;
		expect(replacement.steps.map((s) => [s.from, s.to])).toEqual([
			[`${BOOKING_ID}::ui`, `${BOOKING_ID}::api`],
			[`${BOOKING_ID}::api`, `${PAYMENTS_ID}::pay-gateway`],
			[`${PAYMENTS_ID}::pay-gateway`, `${BOOKING_ID}::store`],
		]);
		expect(aliases(p)).toContain(`${PAYMENTS_ID}::pay-gateway`);
	});

	test("aliases that exist in two models do not collide", () => {
		const component = (alias: string, name: string): SubsystemComponent => ({
			alias,
			name,
			construct: "function",
			file: `src/${name}.ts`,
			purl: "pkg:github/acme/x",
			symbol: name,
		});
		const trail = (id: string, step: SubsystemTrail["steps"][number]): SubsystemTrail => ({ id, title: id, steps: [step] });
		const step = (from: string, to: string): SubsystemTrail["steps"][number] => ({
			from,
			to,
			mechanism: "calls",
			file: "src/a.ts",
			span: { startLine: 1, endLine: 1, contentHash: "x" },
			purl: "pkg:github/acme/x#src/a.ts",
			symbol: "a",
			annotation: "a calls b",
		});
		const two = new Map<string, ContextSourceModel>([
			["m1", { id: "m1", title: "One", components: [component("ui", "OneUi"), component("api", "OneApi")], trails: [trail("t", step("ui", "api"))] }],
			["m2", { id: "m2", title: "Two", components: [component("ui", "TwoUi"), component("api", "TwoApi")], trails: [trail("t", step("ui", "api"))] }],
		]);
		const p = projectProposal(
			{
				id: "x",
				name: "x",
				rationale: "r",
				status: "staged",
				context: [
					{ modelId: "m1", trailId: "t", stepKey: "k", label: "a" },
					{ modelId: "m2", trailId: "t", stepKey: "k", label: "b" },
				],
				delta: { kind: "component-remove", modelId: "m1", componentAlias: "ui" },
			},
			two,
		);
		expect(trailIds(p)).toEqual(["m1::t", "m2::t"]);
		expect(p.components.map((c) => [c.alias, c.name])).toEqual([
			["m1::ui", "OneUi"],
			["m1::api", "OneApi"],
			["m2::ui", "TwoUi"],
			["m2::api", "TwoApi"],
		]);
	});

	test("accepted trail replacement removes the old trail and leaves a ghost for each changed step", () => {
		const p = projectProposal(proposal("p-cancel-trail", "accepted"), sources);
		expect(trailIds(p)).toEqual([`${PAYMENTS_ID}::pt-refund`, `${BOOKING_ID}::wt-cancel-refund`]);
		expect(p.proposedTrailIds.size).toBe(0);
		// ui→api survives into the replacement; only api→store was changed away.
		expect(p.stepHistory).toHaveLength(1);
		expect(p.stepHistory[0]).toMatchObject({
			trailId: `${BOOKING_ID}::wt-cancel-refund`,
			stepIndex: 1,
			kind: "changed",
			previous: { from: `${BOOKING_ID}::api`, to: `${BOOKING_ID}::store` },
		});
	});

	test("a declined proposal leaves only its context", () => {
		const p = projectProposal(proposal("p-cancel-trail", "rejected"), sources);
		expect(trailIds(p)).toEqual([`${BOOKING_ID}::wt-cancel`, `${PAYMENTS_ID}::pt-refund`]);
		expect(p.proposedTrailIds.size).toBe(0);
		expect(p.stepHistory).toEqual([]);
	});

	test("component add: previewed while staged, plain once accepted", () => {
		const staged = projectProposal(proposal("p-refund-audit"), sources);
		expect([...staged.proposedComponentAliases]).toEqual([`${PAYMENTS_ID}::pay-audit`]);
		expect([...staged.proposedTrailIds]).toEqual([`${PAYMENTS_ID}::pt-refund-audit`]);
		expect(aliases(staged)).toContain(`${PAYMENTS_ID}::pay-audit`);
		// The audit trail reaches back into Booking.
		const trail = staged.trails.find((t) => t.id === `${PAYMENTS_ID}::pt-refund-audit`)!;
		expect(trail.steps[1]!.to).toBe(`${BOOKING_ID}::ui`);
		expect(trail.title).toBe("Record a refund decision");
		expect(modelOfTrail(trail.id)).toBe(PAYMENTS_ID);
		const accepted = projectProposal(proposal("p-refund-audit", "accepted"), sources);
		expect(accepted.proposedComponentAliases.size).toBe(0);
		expect(accepted.proposedTrailIds.size).toBe(0);
		expect(aliases(accepted)).toContain(`${PAYMENTS_ID}::pay-audit`);
	});

	test("component removal: nothing happens while staged; accepted drops its steps and flags the node", () => {
		const staged = projectProposal(proposal("p-retire-mailer"), sources);
		expect(staged.removedComponentAliases.size).toBe(0);
		const bookTrail = staged.trails.find((t) => t.id === `${BOOKING_ID}::wt-book`)!;
		expect(bookTrail.steps).toHaveLength(3);

		const accepted = projectProposal(proposal("p-retire-mailer", "accepted"), sources);
		expect([...accepted.removedComponentAliases]).toEqual([`${BOOKING_ID}::mailer`]);
		const kept = accepted.trails.find((t) => t.id === `${BOOKING_ID}::wt-book`)!;
		expect(kept.steps).toHaveLength(2); // store→mailer is gone
		expect(accepted.stepHistory).toEqual([
			expect.objectContaining({ trailId: `${BOOKING_ID}::wt-book`, kind: "removed", previous: expect.objectContaining({ to: `${BOOKING_ID}::mailer` }) }),
		]);
		// The removed component stays so its ghost node renders.
		expect(aliases(accepted)).toContain(`${BOOKING_ID}::mailer`);
	});

	test("unresolvable references are reported, not silently dropped", () => {
		const p = projectProposal(
			{
				...proposal("p-cancel-trail"),
				context: [{ modelId: "gone", trailId: "nope", stepKey: "k", label: "x" }],
			},
			sources,
		);
		expect(p.unresolved).toContain("gone/nope");
		expect(p.citations).toEqual([{ modelId: "gone", modelTitle: "gone", label: "x" }]);
	});

	describe("trailChanges: what the proposal does to each trail, as in the overview", () => {
		const changes = (p: ReturnType<typeof projectProposal>) => Object.fromEntries(p.trailChanges);

		test("a staged replacement: the old trail is changed, the new one is added", () => {
			expect(changes(projectProposal(proposal("p-cancel-trail"), sources))).toEqual({
				[`${BOOKING_ID}::wt-cancel`]: "changed",
				[`${BOOKING_ID}::wt-cancel-refund`]: "added",
			});
		});

		test("an accepted replacement: what replaced it reads as the trail, changed", () => {
			expect(changes(projectProposal(proposal("p-cancel-trail", "accepted"), sources))).toEqual({
				[`${BOOKING_ID}::wt-cancel-refund`]: "changed",
			});
		});

		test("a component add brings an added trail, before and after the decision", () => {
			for (const status of ["staged", "accepted"] as const) {
				expect(changes(projectProposal(proposal("p-refund-audit", status), sources))).toEqual({
					[`${PAYMENTS_ID}::pt-refund-audit`]: "added",
				});
			}
		});

		test("a component removal shortens a trail, the same staged and accepted", () => {
			for (const status of ["staged", "accepted"] as const) {
				expect(changes(projectProposal(proposal("p-retire-mailer", status), sources))).toEqual({
					[`${BOOKING_ID}::wt-book`]: "changed", // store→mailer was one of its three steps
				});
			}
		});

		test("a declined proposal changes nothing", () => {
			expect(projectProposal(proposal("p-cancel-trail", "rejected"), sources).trailChanges.size).toBe(0);
		});
	});

	describe("stepChanges: which steps are the edit", () => {
		const steps = (p: ReturnType<typeof projectProposal>) =>
			Object.fromEntries([...p.stepChanges].map(([id, marks]) => [id, Object.fromEntries(marks)]));

		test("staged replacement: the old trail's dropped step is removed, the new trail's new steps are added", () => {
			expect(steps(projectProposal(proposal("p-cancel-trail"), sources))).toEqual({
				// ui→api is in both; api→store is dropped.
				[`${BOOKING_ID}::wt-cancel`]: { 1: "removed" },
				// ui→api is unchanged (step 0); the gateway hops are new.
				[`${BOOKING_ID}::wt-cancel-refund`]: { 1: "added", 2: "added" },
			});
		});

		test("accepted replacement: only the new steps are marked; the dropped one is a ghost", () => {
			const p = projectProposal(proposal("p-cancel-trail", "accepted"), sources);
			expect(steps(p)).toEqual({ [`${BOOKING_ID}::wt-cancel-refund`]: { 1: "added", 2: "added" } });
			expect(p.stepHistory).toHaveLength(1);
		});

		test("staged component removal marks the steps that touch it; accepted drops them instead", () => {
			expect(steps(projectProposal(proposal("p-retire-mailer"), sources))).toEqual({
				[`${BOOKING_ID}::wt-book`]: { 2: "removed" }, // store→mailer
			});
			expect(steps(projectProposal(proposal("p-retire-mailer", "accepted"), sources))).toEqual({});
		});

		test("a wholly new trail marks no steps; neither does a declined proposal", () => {
			expect(steps(projectProposal(proposal("p-refund-audit"), sources))).toEqual({});
			expect(projectProposal(proposal("p-cancel-trail", "rejected"), sources).stepChanges.size).toBe(0);
		});
	});

	describe("componentChanges: which components are added or removed", () => {
		const components = (p: ReturnType<typeof projectProposal>) => Object.fromEntries(p.componentChanges);

		test("a component add marks the new component, before and after the decision", () => {
			for (const status of ["staged", "accepted"] as const) {
				expect(components(projectProposal(proposal("p-refund-audit", status), sources))).toEqual({
					[`${PAYMENTS_ID}::pay-audit`]: "added",
				});
			}
		});

		test("a component removal marks it removed even while staged, so the node says what is about to happen", () => {
			for (const status of ["staged", "accepted"] as const) {
				expect(components(projectProposal(proposal("p-retire-mailer", status), sources))).toEqual({
					[`${BOOKING_ID}::mailer`]: "removed",
				});
			}
		});

		test("a trail replacement touches no component; neither does a declined proposal", () => {
			expect(projectProposal(proposal("p-cancel-trail"), sources).componentChanges.size).toBe(0);
			expect(projectProposal(proposal("p-retire-mailer", "rejected"), sources).componentChanges.size).toBe(0);
		});
	});

	describe("focusedTrailStep: the graph opens where the proposal's point is on screen", () => {
		test("a component add opens on its new trail, so the new component is not hidden", () => {
			for (const status of ["staged", "accepted"] as const) {
				expect(projectProposal(proposal("p-refund-audit", status), sources).focusedTrailStep).toEqual({
					trailId: `${PAYMENTS_ID}::pt-refund-audit`,
					showFile: false,
				});
			}
		});

		test("the others open on the first cited step", () => {
			expect(projectProposal(proposal("p-cancel-trail"), sources).focusedTrailStep?.trailId).toBe(`${BOOKING_ID}::wt-cancel`);
			// The mailer is on the cited trail, so it is on screen without moving the focus.
			expect(projectProposal(proposal("p-retire-mailer"), sources).focusedTrailStep?.trailId).toBe(`${BOOKING_ID}::wt-book`);
		});
	});
});
