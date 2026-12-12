import { describe, expect, test } from "bun:test";
import { participationMarks } from "./trailEffects";

const step = (from: string, to: string) => ({ from, to });
const marks = (m: Map<string, string>) => Object.fromEntries(m);

describe("participationMarks", () => {
	test("a step swapped for another: the dropped end leaves the flow, the new end joins it", () => {
		// ui→api stays; api→store becomes api→mailer.
		expect(
			marks(participationMarks({ stay: [step("ui", "api")], lose: [step("api", "store")], gain: [step("api", "mailer")] })),
		).toEqual({ store: "removed", mailer: "added" });
	});

	test("a component that keeps any step is unchanged", () => {
		expect(
			marks(participationMarks({ stay: [step("ui", "api"), step("api", "store")], lose: [step("store", "mailer")], gain: [] })),
		).toEqual({ mailer: "removed" }); // store still has api→store
	});

	test("a component dropped from one step and brought into another cancels out", () => {
		// api→store is dropped but pay-gateway→store is new: store is still in the flow.
		expect(
			marks(
				participationMarks({
					stay: [step("ui", "api")],
					lose: [step("api", "store")],
					gain: [step("api", "gw"), step("gw", "store")],
				}),
			),
		).toEqual({ gw: "added" });
	});

	test("nothing edited, nothing marked", () => {
		expect(marks(participationMarks({ stay: [step("a", "b")], lose: [], gain: [] }))).toEqual({});
	});
});
