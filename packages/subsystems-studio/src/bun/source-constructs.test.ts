import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listSourceConstructs, type SourceConstructCache } from "./source-constructs";

let repo: string;
const git = async (...args: string[]) => {
	const proc = Bun.spawn(["git", "-C", repo, ...args], { stdout: "pipe", stderr: "pipe" });
	if (await proc.exited) throw new Error(await new Response(proc.stderr).text());
};

beforeAll(async () => {
	repo = await fs.mkdtemp(join(tmpdir(), "source-constructs-test-"));
	await git("init");
	await fs.writeFile(join(repo, "a.ts"), [
		"export class Store {", "  get(id: string) {", "    const local = id;", "    return local;", "  }", "}",
		"export type Id = string;", "export const limit = 3;", "export function run() {", "  return 1;", "}", "",
	].join("\n"));
	await fs.writeFile(join(repo, "notes.md"), "# notes\n");
	await git("add", "-A");
});

afterAll(async () => {
	await fs.rm(repo, { recursive: true, force: true });
});

test("lists functions, classes, types and methods, not variables, with no graph", async () => {
	const inventory = await listSourceConstructs({ repoRoot: repo, purl: "pkg:github/test/source" });
	expect(inventory.files).toEqual({ parsed: 1, other: 1 });
	expect(inventory.constructs.map((row) => [row.symbol, row.construct, row.verification.status, row.span?.startLine])).toEqual([
		["Store", "class", "verified", 1], ["Store.get", "method", "verified", 2], ["Id", "type", "verified", 7], ["run", "function", "verified", 9],
	]);
	expect(inventory.coverage).toEqual({ verified: 4, unresolved: 0, unsupported: 0, error: 0 });
});

test("an unchanged file is served from the cache and a removed one leaves it", async () => {
	const cache: SourceConstructCache = new Map();
	const first = await listSourceConstructs({ repoRoot: repo, purl: "pkg:github/test/source", cache });
	expect(cache.size).toBe(1);
	const rows = [...cache.values()][0];
	const second = await listSourceConstructs({ repoRoot: repo, purl: "pkg:github/test/source", cache });
	expect([...cache.values()][0]).toBe(rows);
	expect(second.constructs.map((row) => row.id)).toEqual(first.constructs.map((row) => row.id));
	await git("rm", "--cached", "-q", "a.ts");
	const third = await listSourceConstructs({ repoRoot: repo, purl: "pkg:github/test/source", cache });
	expect(third.constructs).toHaveLength(0);
	expect(third.files).toEqual({ parsed: 0, other: 1 });
	expect(cache.size).toBe(0);
});
