import { describe, expect, test } from "bun:test";
import type { SubsystemComponent, SubsystemTrail } from "@principal-ai/subsystems-react";
import { composeWalkthrough, modelOfTrail, type ContextSourceModel } from "./composeModel";
import { BOOKING_ID, fixtureModels, PAYMENTS_ID } from "./__fixtures__/refundWalkthrough";

const sources = new Map<string, ContextSourceModel>(
	Object.values(fixtureModels).map((m) => [
		m.id,
		{ id: m.id, title: m.title, components: m.components, trails: m.trails },
	]),
);

describe("composeWalkthrough", () => {
	test("is exactly the declared trails and the components they run through — nothing else", () => {
		const composed = composeWalkthrough(
			{
				trails: [
					{ modelId: BOOKING_ID, trailId: "wt-cancel" },
					{ modelId: PAYMENTS_ID, trailId: "pt-refund" },
				],
			},
			sources,
			BOOKING_ID,
		);
		expect(composed.trails.map((t) => t.id)).toEqual([`${BOOKING_ID}::wt-cancel`, `${PAYMENTS_ID}::pt-refund`]);
		// Booking also has wt-book, the mailer and more; none of that is pulled in.
		expect(composed.components.map((c) => c.alias).sort()).toEqual(
			[
				`${BOOKING_ID}::api`,
				`${BOOKING_ID}::store`,
				`${BOOKING_ID}::ui`,
				`${PAYMENTS_ID}::pay-api`,
				`${PAYMENTS_ID}::pay-gateway`,
				`${PAYMENTS_ID}::pay-ledger`,
			].sort(),
		);
		expect(composed.unresolved).toEqual([]);
		// Titles are as authored; the model is in the id.
		expect(composed.trails.map((t) => t.title)).toEqual(["Cancel a booking", "Issue refund"]);
		expect(composed.trails.map((t) => modelOfTrail(t.id))).toEqual([BOOKING_ID, PAYMENTS_ID]);
	});

	test("a step's model defaults to the open model, and its index maps through", () => {
		const composed = composeWalkthrough({ trails: [{ modelId: BOOKING_ID, trailId: "wt-book" }] }, sources, BOOKING_ID);
		expect(composed.trailId(undefined, "wt-book")).toBe(`${BOOKING_ID}::wt-book`);
		expect(composed.trailId(PAYMENTS_ID, "pt-refund")).toBe(`${PAYMENTS_ID}::pt-refund`);
		expect(composed.stepIndex(undefined, "wt-book", 1)).toBe(1);
		expect(composed.stepIndex(undefined, "not-declared", 0)).toBeNull();
	});

	test("a step whose endpoint cannot be resolved is dropped and reported, and later steps shift", () => {
		const component = (alias: string): SubsystemComponent => ({
			alias,
			name: alias,
			construct: "function",
			file: `src/${alias}.ts`,
			purl: "pkg:github/acme/x",
			symbol: alias,
		});
		const step = (from: string, to: string): SubsystemTrail["steps"][number] => ({
			from,
			to,
			mechanism: "calls",
			file: "src/a.ts",
			span: { startLine: 1, endLine: 1, contentHash: "x" },
			purl: "pkg:github/acme/x#src/a.ts",
			symbol: "a",
			annotation: "a",
		});
		const broken = new Map<string, ContextSourceModel>([
			[
				"m",
				{
					id: "m",
					title: "M",
					components: [component("a"), component("b")],
					trails: [{ id: "t", title: "T", steps: [step("a", "ghost"), step("a", "b")] }],
				},
			],
		]);
		const composed = composeWalkthrough({ trails: [{ modelId: "m", trailId: "t" }] }, broken, "m");
		expect(composed.trails[0]!.steps).toHaveLength(1);
		expect(composed.stepIndex(undefined, "t", 0)).toBeNull(); // dropped
		expect(composed.stepIndex(undefined, "t", 1)).toBe(0); // shifted up
		expect(composed.unresolved).toEqual(["m/t: ghost"]);
	});

	test("an undeclared model or trail is reported, not silently skipped", () => {
		const composed = composeWalkthrough(
			{ trails: [{ modelId: "gone", trailId: "x" }, { modelId: BOOKING_ID, trailId: "nope" }] },
			sources,
			BOOKING_ID,
		);
		expect(composed.trails).toEqual([]);
		expect(composed.unresolved).toEqual(["gone/x", `${BOOKING_ID}/nope`]);
	});
});
