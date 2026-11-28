/**
 * Resolve a C4 sketch's declared repo keys into a merged-PR feed scope.
 *
 * The sketch's top-level `repoKeys` are authoritative — they decide which
 * repos are grouped into the deployment view. A declared repo with no local
 * checkout stays in the result as "uncloned" instead of silently vanishing,
 * which matters for an authored architecture hypothesis: the intended shape
 * should remain visible even when only some of it is queryable.
 */

import { purlOwnerName } from "@principal-ai/subsystems-react";
import type { MergedPullRequestRepo } from "../../shared/contract";
import type { MergedPullRequestsScope } from "./MergedPullRequestsView";

/** `owner/name` for a repo key, tolerating plain `owner/name` strings too. */
function repoKeyToOwnerName(repoKey: string): string | undefined {
	return purlOwnerName(repoKey)?.trim() || repoKey.trim() || undefined;
}

export function resolveSketchPrScope(
	sketch: { title: string; repoKeys: readonly string[] },
	localRepos: readonly MergedPullRequestRepo[],
): MergedPullRequestsScope {
	const byOwnerName = new Map(
		localRepos.map((repo) => [`${repo.owner}/${repo.name}`.toLowerCase(), repo]),
	);
	const repos: MergedPullRequestRepo[] = [];
	const unclonedRepos: string[] = [];
	const seen = new Set<string>();

	for (const repoKey of sketch.repoKeys) {
		const ownerName = repoKeyToOwnerName(repoKey);
		const identity = ownerName?.toLowerCase();
		if (!identity || seen.has(identity)) continue;
		seen.add(identity);
		const repo = byOwnerName.get(identity);
		if (repo) repos.push(repo);
		else if (ownerName) unclonedRepos.push(ownerName);
	}

	return {
		title: sketch.title,
		declaredRepoKeys: [...sketch.repoKeys],
		repos,
		unclonedRepos,
	};
}
