import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	declarationForSymbol,
	enclosingDeclaration,
} from "./graph-constructs";

let root: string;
beforeAll(async () => { root = await fs.mkdtemp(join(tmpdir(), "graph-constructs-test-")); });
afterAll(async () => { await fs.rm(root, { recursive: true, force: true }); });

describe("step site/target declaration resolution", () => {
	test("resolves the innermost construct containing a site line", async () => {
		await fs.writeFile(
			join(root, "site.ts"),
			[
				"export class Inner {", // 1
				"  run() {", // 2
				"    target();", // 3
				"  }", // 4
				"}", // 5
				"export function target() {}", // 6
			].join("\n"),
		);
		const site = await enclosingDeclaration({
			repoRoot: root,
			file: "site.ts",
			line: 3,
		});
		expect(site).toMatchObject({
			symbol: "Inner.run",
			construct: "method",
			startLine: 2,
			endLine: 4,
		});
	});

	test("resolves a target declaration by qualified symbol or a unique simple name", async () => {
		await fs.writeFile(
			join(root, "target.ts"),
			[
				"export class Store {", // 1
				"  add() {}", // 2
				"}", // 3
				"export function mergeProvenance() {}", // 4
			].join("\n"),
		);
		expect(
			await declarationForSymbol({
				repoRoot: root,
				file: "target.ts",
				symbol: "Store.add",
			}),
		).toMatchObject({ symbol: "Store.add", startLine: 2, endLine: 2 });
		expect(
			await declarationForSymbol({
				repoRoot: root,
				file: "target.ts",
				symbol: "mergeProvenance",
			}),
		).toMatchObject({ symbol: "mergeProvenance", startLine: 4, endLine: 4 });
	});

	test("does not guess when a simple target name is ambiguous", async () => {
		await fs.writeFile(
			join(root, "ambiguous.ts"),
			["class A { run() {} }", "class B { run() {} }"].join("\n"),
		);
		expect(
			await declarationForSymbol({
				repoRoot: root,
				file: "ambiguous.ts",
				symbol: "run",
			}),
		).toBeNull();
	});
});
