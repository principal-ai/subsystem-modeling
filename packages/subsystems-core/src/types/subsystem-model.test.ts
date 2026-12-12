import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isUnbuiltComponent, isUnbuiltStep, proposalAction, stepProposalAction, toPortableDocument } from "./subsystem-model";

const schema = JSON.parse(
	readFileSync(
		resolve(import.meta.dir, "../../schemas/subsystem-model.schema.json"),
		"utf8",
	),
) as {
	properties: Record<string, unknown>;
	$defs: Record<string, { properties?: Record<string, unknown>; enum?: string[] }>;
};

describe("toPortableDocument", () => {
	test("keeps per-purl commit provenance (the coordinate for file:line)", () => {
		const portable = toPortableDocument({
			title: "t",
			components: [],
			createdAtCommits: { "pkg:github/a/b": "abc" },
			verifiedAtCommits: { "pkg:github/a/b": "def" },
		} as unknown as Parameters<typeof toPortableDocument>[0]);
		expect(portable.createdAtCommits).toEqual({ "pkg:github/a/b": "abc" });
		expect(portable.verifiedAtCommits).toEqual({ "pkg:github/a/b": "def" });
	});

	test("keeps the description / notes split", () => {
		const portable = toPortableDocument({
			title: "t",
			components: [],
			description: "Short blurb.",
			notes: "## Extended\n\nLonger context.",
		} as unknown as Parameters<typeof toPortableDocument>[0]);
		expect(portable.description).toBe("Short blurb.");
		expect(portable.notes).toBe("## Extended\n\nLonger context.");
	});

	test("still drops store metadata", () => {
		const portable = toPortableDocument({
			title: "t",
			components: [],
			id: "sg-1",
			createdAt: "now",
			verification: {},
			lastOpenedAt: "now",
		} as unknown as Parameters<typeof toPortableDocument>[0]);
		expect("id" in portable).toBe(false);
		expect("verification" in portable).toBe(false);
		expect("lastOpenedAt" in portable).toBe(false);
	});
});

describe("subsystem-model schema", () => {
	test("declares the per-purl commit maps", () => {
		expect(schema.properties.createdAtCommits).toBeDefined();
		expect(schema.properties.verifiedAtCommits).toBeDefined();
	});

	test("caps the short description and declares extended notes", () => {
		const description = schema.properties.description as { maxLength?: number };
		expect(description.maxLength).toBe(200);
		expect(schema.properties.notes).toBeDefined();
	});

	test("declares a content-addressed source span", () => {
		// The identity primitive: start + end + content hash. Replaces the old
		// start-line-only `declarationRef`.
		expect(schema.$defs.sourceSpan?.properties?.startLine).toBeDefined();
		expect(schema.$defs.sourceSpan?.properties?.endLine).toBeDefined();
		expect(schema.$defs.sourceSpan?.properties?.contentHash).toBeDefined();
		expect(schema.$defs.declarationRef).toBeUndefined();
	});

	test("an external can name the resource it is", () => {
		const resource = schema.$defs.externalResource as {
			required?: string[];
			additionalProperties?: boolean;
			properties?: Record<string, { pattern?: string }>;
		};
		expect(schema.$defs.externalDeclaration?.properties?.resource).toEqual({
			$ref: "#/$defs/externalResource",
		});
		expect(resource.required).toEqual(["resourceKey", "provider", "resourceType", "name"]);
		expect(resource.additionalProperties).toBe(false);
		const key = new RegExp(resource.properties!.resourceKey!.pattern!);
		expect(key.test("github:app:acme-review-bot")).toBe(true);
		for (const bad of ["github:app", "github:app:", "GitHub:app:x", "github:app:a b"]) {
			expect(key.test(bad)).toBe(false);
		}
	});

	test("trail steps carry a span, not a bare line", () => {
		expect(schema.$defs.trailStep?.properties?.span).toBeDefined();
		expect(schema.$defs.trailStep?.properties?.line).toBeUndefined();
	});

	test("trail steps can carry verifiable site and target constructs", () => {
		expect(schema.$defs.trailStep?.properties?.site).toBeDefined();
		expect(schema.$defs.trailStep?.properties?.target).toBeDefined();
	});

	test("components and trail steps carry a lifecycle status", () => {
		expect(schema.$defs.status?.enum).toEqual(["built", "proposed-add", "proposed-change", "proposed-remove"]);
		const component = Object.values(schema.$defs).find(
			(d) => (d as { properties?: { alias?: unknown } }).properties?.alias,
		) as { properties: Record<string, unknown> };
		expect(component.properties.status).toBeDefined();
		expect(schema.$defs.trailStep?.properties?.status).toBeDefined();
	});

	test("a step's proposal follows its own status, then its ends", () => {
		const byAlias = new Map([
			["a", {}],
			["new", { status: "proposed-add" as const }],
			["going", { status: "proposed-remove" as const }],
			["changing", { status: "proposed-change" as const }],
		]);
		expect(proposalAction(byAlias.get("new"))).toBe("add");
		expect(proposalAction(byAlias.get("a"))).toBeUndefined();
		expect(isUnbuiltComponent(byAlias.get("new"))).toBe(true);
		// Changing or going away is still built.
		expect(isUnbuiltComponent(byAlias.get("going"))).toBe(false);
		expect(isUnbuiltComponent(byAlias.get("changing"))).toBe(false);

		expect(stepProposalAction({ from: "a", to: "a" }, byAlias)).toBeUndefined();
		expect(stepProposalAction({ from: "a", to: "new" }, byAlias)).toBe("add");
		expect(stepProposalAction({ from: "going", to: "a" }, byAlias)).toBe("remove");
		expect(stepProposalAction({ from: "a", to: "changing" }, byAlias)).toBeUndefined();
		expect(stepProposalAction({ from: "a", to: "a", status: "proposed-remove" }, byAlias)).toBe("remove");
		// Only an added step is unbuilt.
		expect(isUnbuiltStep({ from: "a", to: "new" }, byAlias)).toBe(true);
		expect(isUnbuiltStep({ from: "going", to: "a" }, byAlias)).toBe(false);
	});

	test("a store declares its own value type", () => {
		// `additionalProperties: false` on the store declaration, so the field
		// has to be declared here or every typed store would be rejected.
		expect(schema.$defs.storeDeclaration?.properties?.valueType).toBeDefined();
		expect(schema.$defs.storeDeclaration?.properties?.valueTypeRef).toBeDefined();
	});
});
