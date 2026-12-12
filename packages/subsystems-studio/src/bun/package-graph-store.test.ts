import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PackageGraphModel } from "@principal-ai/subsystems-react";
import {
	deletePackageGraph,
	getPackageGraph,
	listPackageGraphs,
	packageGraphFilePath,
	savePackageGraph,
	setPackageGraphChangeListener,
	validatePackageGraphModel,
	type PackageGraphChange,
} from "./package-graph-store";
import { handlePackageGraphRequest } from "./package-graph-http";

const model = (coreVersion = "2.1.0"): PackageGraphModel => ({
	title: "widgets",
	packages: [
		{ id: "pkg:npm/@acme/core", name: "@acme/core", version: coreVersion, path: "packages/core" },
		{ id: "pkg:npm/@acme/ui", name: "@acme/ui", version: "1.0.0", path: "packages/ui" },
		{ id: "pkg:npm/react", name: "react", external: true },
	],
	dependencies: [
		{ from: "pkg:npm/@acme/ui", to: "pkg:npm/@acme/core", kind: "production", range: "^1.0.0", drift: true },
		{ from: "pkg:npm/@acme/ui", to: "pkg:npm/react", kind: "peer", range: "^19" },
	],
});

const REPO = { repoKey: "pkg:github/acme/widgets", repoPath: "/work/widgets" };

let root: string;
let changes: PackageGraphChange[];
const previous = process.env["PRINCIPAL_PACKAGE_GRAPHS_HOME"];

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "package-graphs-"));
	process.env["PRINCIPAL_PACKAGE_GRAPHS_HOME"] = root;
	changes = [];
	setPackageGraphChangeListener((change) => changes.push(change));
});

afterEach(() => {
	setPackageGraphChangeListener(null);
	if (previous === undefined) delete process.env["PRINCIPAL_PACKAGE_GRAPHS_HOME"];
	else process.env["PRINCIPAL_PACKAGE_GRAPHS_HOME"] = previous;
	rmSync(root, { recursive: true, force: true });
});

async function save(input: Parameters<typeof savePackageGraph>[0]) {
	const result = await savePackageGraph(input);
	if (!result.ok) throw new Error(result.error);
	return result;
}

describe("package graph store", () => {
	test("stores a scan under the store root and reads it back", async () => {
		const { packageGraph, created } = await save({ model: model(), ...REPO });
		expect(created).toBe(true);
		expect(packageGraph.id).toMatch(/^pkg-[a-z0-9]+-[a-z0-9]+$/);
		expect(packageGraph.title).toBe("widgets");
		expect(packageGraphFilePath(packageGraph.id)).toBe(join(root, `${packageGraph.id}.json`));
		expect(await getPackageGraph(packageGraph.id)).toEqual(packageGraph);
		expect(changes).toEqual([{ packageGraphId: packageGraph.id, reason: "created" }]);
	});

	test("a rescan of the same working tree replaces the record and keeps its id", async () => {
		const first = await save({ model: model(), ...REPO, scannedAt: "2026-12-01T00:00:00.000Z" });
		const second = await save({ model: model("3.0.0"), ...REPO });
		expect(second.created).toBe(false);
		expect(second.packageGraph.id).toBe(first.packageGraph.id);
		expect(second.packageGraph.createdAt).toBe(first.packageGraph.createdAt);
		expect(second.packageGraph.scannedAt).not.toBe("2026-12-01T00:00:00.000Z");
		expect(second.packageGraph.model.packages[0]!.version).toBe("3.0.0");
		expect(await listPackageGraphs()).toHaveLength(1);
		expect(changes.map((c) => c.reason)).toEqual(["created", "updated"]);
	});

	test("two checkouts of one repo are two records; with no path the repo key decides", async () => {
		await save({ model: model(), ...REPO });
		await save({ model: model(), repoKey: REPO.repoKey, repoPath: "/work/widgets-2" });
		expect(await listPackageGraphs()).toHaveLength(2);

		const byKey = await save({ model: model(), repoKey: "pkg:github/acme/other" });
		const again = await save({ model: model(), repoKey: "pkg:github/acme/other" });
		expect(again.packageGraph.id).toBe(byKey.packageGraph.id);
		// Nothing to match on: every save is a new record.
		await save({ model: model() });
		await save({ model: model() });
		expect(await listPackageGraphs()).toHaveLength(5);
	});

	test("the summary counts local packages, externals, lines and drift", async () => {
		const { packageGraph } = await save({ model: model(), ...REPO, title: "Widgets" });
		const [summary] = await listPackageGraphs({ repoKey: REPO.repoKey });
		expect(summary).toMatchObject({
			id: packageGraph.id,
			title: "Widgets",
			repoKey: REPO.repoKey,
			repoPath: REPO.repoPath,
			counts: { packages: 2, externals: 1, dependencies: 2, drifted: 1 },
		});
		expect(await listPackageGraphs({ repoKey: "pkg:github/nobody/nothing" })).toEqual([]);
	});

	test("delete removes the file and reports it", async () => {
		const { packageGraph } = await save({ model: model(), ...REPO });
		expect(await deletePackageGraph(packageGraph.id)).toBe(true);
		expect(await getPackageGraph(packageGraph.id)).toBeNull();
		expect(await deletePackageGraph(packageGraph.id)).toBe(false);
		expect(changes.at(-1)).toEqual({ packageGraphId: packageGraph.id, reason: "deleted" });
	});

	test("a model with broken identity or references is refused", async () => {
		expect(validatePackageGraphModel(model())).toEqual([]);
		expect(validatePackageGraphModel(null)).toEqual(["model must be an object"]);
		const broken = {
			packages: [{ id: "a", name: "a" }, { id: "a", name: "again" }, { id: "b" }],
			dependencies: [
				{ from: "a", to: "missing", kind: "production" },
				{ from: "a", to: "b", kind: "runtime" },
			],
		};
		const problems = validatePackageGraphModel(broken);
		expect(problems).toContain("model.packages[1].id duplicates a");
		expect(problems).toContain("model.packages[2].name is required");
		expect(problems).toContain("model.dependencies[0].to names no package: missing");
		expect(problems.some((p) => p.startsWith("model.dependencies[1].kind must be one of"))).toBe(true);

		const result = await savePackageGraph({ model: broken as unknown as PackageGraphModel });
		expect(result.ok).toBe(false);
		expect(await listPackageGraphs()).toEqual([]);
		expect(changes).toEqual([]);
	});
});

describe("package graph routes", () => {
	const request = (path: string, init?: RequestInit) =>
		new Request(`http://127.0.0.1:3045${path}`, init);
	const post = (path: string, body?: unknown) =>
		request(path, {
			method: "POST",
			...(body !== undefined
				? { body: typeof body === "string" ? body : JSON.stringify(body) }
				: {}),
		});

	test("ignores paths that are not its own", async () => {
		expect(await handlePackageGraphRequest(request("/api/c4-sketches"))).toBeNull();
		expect(await handlePackageGraphRequest(request("/api/package-graphs-other"))).toBeNull();
	});

	test("POST stores, then replaces: 201 the first time and 200 after", async () => {
		const first = await handlePackageGraphRequest(post("/api/package-graphs", { model: model(), ...REPO }));
		expect(first!.status).toBe(201);
		const created = (await first!.json()) as { ok: boolean; created: boolean; packageGraph: { id: string } };
		expect(created).toMatchObject({ ok: true, created: true });

		const second = await handlePackageGraphRequest(post("/api/package-graphs", { model: model("3.0.0"), ...REPO }));
		expect(second!.status).toBe(200);
		const replaced = (await second!.json()) as { created: boolean; packageGraph: { id: string } };
		expect(replaced.created).toBe(false);
		expect(replaced.packageGraph.id).toBe(created.packageGraph.id);

		const list = await handlePackageGraphRequest(request("/api/package-graphs?repo=pkg:github/acme/widgets"));
		expect(((await list!.json()) as { packageGraphs: unknown[] }).packageGraphs).toHaveLength(1);

		const read = await handlePackageGraphRequest(request(`/api/package-graphs/${created.packageGraph.id}`));
		expect(((await read!.json()) as { packageGraph: { title: string } }).packageGraph.title).toBe("widgets");
	});

	test("bad input is a 400 with the problems, and nothing is stored", async () => {
		const invalidJson = await handlePackageGraphRequest(post("/api/package-graphs", "{ nope"));
		expect(invalidJson!.status).toBe(400);
		expect(await invalidJson!.json()).toEqual({ ok: false, error: "Invalid JSON body" });

		const invalidModel = await handlePackageGraphRequest(post("/api/package-graphs", { model: { packages: [] } }));
		expect(invalidModel!.status).toBe(400);
		expect(((await invalidModel!.json()) as { error: string }).error).toContain("model.dependencies must be an array");
		expect(await listPackageGraphs()).toEqual([]);
	});

	test("open goes through the host handler; without one it is unavailable", async () => {
		const { packageGraph } = await save({ model: model(), ...REPO });
		const path = `/api/package-graphs/${packageGraph.id}/open`;

		expect((await handlePackageGraphRequest(post(path)))!.status).toBe(503);

		const opened: string[] = [];
		const handlers = {
			open: async (id: string) => {
				opened.push(id);
				return id === packageGraph.id ? { ok: true, tabId: "7" } : { ok: false, error: "unknown" };
			},
		};
		const ok = await handlePackageGraphRequest(post(path), handlers);
		expect(await ok!.json()).toEqual({ ok: true, tabId: "7" });
		expect(opened).toEqual([packageGraph.id]);
		expect((await handlePackageGraphRequest(post("/api/package-graphs/pkg-nope/open"), handlers))!.status).toBe(404);
	});

	test("delete prefers the host handler, which also closes tabs", async () => {
		const { packageGraph } = await save({ model: model(), ...REPO });
		const path = `/api/package-graphs/${packageGraph.id}`;
		const deleted: string[] = [];
		const viaHost = await handlePackageGraphRequest(request(path, { method: "DELETE" }), {
			delete: async (id) => {
				deleted.push(id);
				return { ok: true };
			},
		});
		expect(viaHost!.status).toBe(200);
		expect(deleted).toEqual([packageGraph.id]);

		// With no host handler the store is used directly.
		expect((await handlePackageGraphRequest(request(path, { method: "DELETE" })))!.status).toBe(200);
		expect((await handlePackageGraphRequest(request(path, { method: "DELETE" })))!.status).toBe(404);
		expect((await handlePackageGraphRequest(request(path)))!.status).toBe(404);
		expect((await handlePackageGraphRequest(request(path, { method: "PUT" })))!.status).toBe(405);
	});
});
