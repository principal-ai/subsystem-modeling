import { describe, expect, test } from "bun:test";
import { listConstructRepositories } from "./construct-inventory";
import type { VerifiedConstructRepo } from "../shared/contract";

const purl = "pkg:github/test/inventory";

describe("Constructs inventory from saved models", () => {
	test("lists only model-referenced repositories, including models without audits, without graph discovery", async () => {
		const saved: VerifiedConstructRepo = {
			repoKey: purl, owner: "test", name: "inventory", hasPackageInfo: false, isMonorepo: false,
			packages: [{ path: "", name: "", constructs: [{
				modelId: "one", modelTitle: "One", alias: "root", name: "rootFunction", symbol: "rootFunction",
				file: "root.ts", packageRelativeFile: "root.ts", construct: "function", purl, repoKey: purl,
				startLine: 1, endLine: 1, contentHash: "saved-hash", auditedAt: "2026-10-16T00:00:00Z",
			}] }],
		};
		const result = await listConstructRepositories({
			models: async () => [
				{ components: [{ purl: `${purl}#root` }, { purl: purl.toUpperCase() }, { purl: "external:internal" }, { purl: "pkg:npm/dependency" }] },
				{ components: [{ purl }, { purl: "pkg:github/test/unaudited" }] },
			],
			verified: async () => [saved, { ...saved, repoKey: "pkg:github/test/unrelated" }],
		});
		expect(result.map((repo) => repo.repoKey)).toEqual([purl, "pkg:github/test/unaudited"]);
		expect(result[0]?.modelCount).toBe(2);
		expect(result[0]?.inventorySource).toBe("model-audits");
		expect(result[0]?.packages[0]?.constructs[0]?.graphNodeIds).toEqual([]);
		expect(result[0]?.packages[0]?.constructs[0]?.span?.contentHash).toBe("saved-hash");
		expect(result[1]?.packages).toEqual([]);
	});

	test("does not load audited inventories at all when no model references a repository", async () => {
		const result = await listConstructRepositories({
			models: async () => [{ components: [{ purl: "external:internal" }] }],
			verified: async () => { throw new Error("Must not read unrelated audits or graphs."); },
		});
		expect(result).toEqual([]);
	});
});
