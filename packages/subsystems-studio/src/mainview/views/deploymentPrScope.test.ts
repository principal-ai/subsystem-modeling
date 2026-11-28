import { describe, expect, test } from "bun:test";
import { resolveSketchPrScope } from "./deploymentPrScope";

const repo = (owner: string, name: string) => ({
	owner,
	name,
	path: `/checkouts/${owner}/${name}`,
	url: `https://github.com/${owner}/${name}`,
});

describe("resolveSketchPrScope", () => {
	test("groups only the repos the sketch declares", () => {
		const scope = resolveSketchPrScope(
			{
				title: "Web PR intelligence",
				repoKeys: [
					"pkg:github/principal-ai/subsystem-modeling",
					"pkg:github/principal-ai/OpenBot",
				],
			},
			[
				repo("principal-ai", "subsystem-modeling"),
				repo("principal-ai", "OpenBot"),
				repo("principal-ai", "repository-monitoring"),
			],
		);

		expect(scope.title).toBe("Web PR intelligence");
		expect(scope.repos.map((r) => `${r.owner}/${r.name}`)).toEqual([
			"principal-ai/subsystem-modeling",
			"principal-ai/OpenBot",
		]);
		expect(scope.unclonedRepos).toEqual([]);
	});

	test("keeps declared-but-uncloned repos visible instead of dropping them", () => {
		const scope = resolveSketchPrScope(
			{
				title: "Deploy",
				repoKeys: [
					"pkg:github/acme/api",
					"pkg:github/acme/worker",
					"pkg:github/other/vendor",
				],
			},
			[repo("acme", "api")],
		);

		expect(scope.repos.map((r) => r.name)).toEqual(["api"]);
		expect(scope.unclonedRepos).toEqual([
			"acme/worker",
			"other/vendor",
		]);
	});

	test("supports scopes spanning multiple owners and dedupes", () => {
		const scope = resolveSketchPrScope(
			{
				title: "Cross-owner",
				repoKeys: [
					"pkg:github/acme/api",
					"pkg:github/other/web",
					"pkg:github/ACME/API",
				],
			},
			[repo("acme", "api"), repo("other", "web")],
		);

		expect(scope.repos.map((r) => `${r.owner}/${r.name}`)).toEqual([
			"acme/api",
			"other/web",
		]);
		expect(scope.declaredRepoKeys).toHaveLength(3);
	});

	test("accepts plain owner/name keys and ignores blanks", () => {
		const scope = resolveSketchPrScope(
			{ title: "Plain", repoKeys: ["acme/api", "   "] },
			[repo("acme", "api")],
		);
		expect(scope.repos.map((r) => r.name)).toEqual(["api"]);
		expect(scope.unclonedRepos).toEqual([]);
	});
});
