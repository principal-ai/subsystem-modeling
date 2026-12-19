/** Repositories and constructs known from saved models and their audits. */
import type { ConstructInventoryRepo, SourceConstruct } from "../shared/contract";
import { getSubsystemModel, isRepoPurl, listSubsystemModels, purlRepoKey } from "./subsystem-model-store";
import { listVerifiedConstructs } from "./verified-constructs";

export interface ConstructRepositoryDependencies {
	models?: () => Promise<Array<{ components: ReadonlyArray<{ purl?: string }> }>>;
	verified?: typeof listVerifiedConstructs;
}

/** Saved model metadata/audits only. Never discovers, loads, or verifies a graph. */
export async function listConstructRepositories(dependencies: ConstructRepositoryDependencies = {}): Promise<ConstructInventoryRepo[]> {
	const models = dependencies.models ? await dependencies.models() : (
		await Promise.all((await listSubsystemModels()).map((entry) => getSubsystemModel(entry.id)))
	).filter((model) => model !== null);
	const repos = new Map<string, ConstructInventoryRepo>();
	for (const model of models) {
		const keys = new Set(model.components.map((component) => purlRepoKey(component.purl))
			.filter((key): key is string => !!key && isRepoPurl(key)));
		const counted = new Set<string>();
		for (const repoKey of keys) {
			const key = repoKey.toLowerCase();
			if (counted.has(key)) continue;
			counted.add(key);
			let repo = repos.get(key);
			if (!repo) {
				const [owner = "", name = ""] = repoKey.slice("pkg:github/".length).split("/");
				repo = {
					repoKey, owner, name, graphStatus: "unknown", modelCount: 0, inventorySource: "model-audits",
					hasPackageInfo: false, isMonorepo: false, packages: [],
					coverage: { verified: 0, unresolved: 0, unsupported: 0, error: 0 },
				};
				repos.set(key, repo);
			}
			repo.modelCount = (repo.modelCount ?? 0) + 1;
		}
	}
	if (!repos.size) return [];
	for (const saved of await (dependencies.verified ?? listVerifiedConstructs)()) {
		const repo = repos.get(saved.repoKey.toLowerCase());
		if (!repo) continue;
		repo.hasPackageInfo = saved.hasPackageInfo;
		repo.isMonorepo = saved.isMonorepo;
		const byIdentity = new Map<string, SourceConstruct>();
		repo.packages = saved.packages.map((pkg) => ({
			...pkg,
			constructs: pkg.constructs.flatMap((construct) => {
				if (!construct.symbol) return [];
				const id = `${construct.file}\0${construct.symbol}`;
				const association = { modelId: construct.modelId, modelTitle: construct.modelTitle, alias: construct.alias };
				const existing = byIdentity.get(id);
				if (existing) {
					existing.models.push(association);
					return [];
				}
				const row: SourceConstruct = {
					id, name: construct.name, symbol: construct.symbol, construct: construct.construct,
					file: construct.file, purl: construct.purl, repoKey: repo.repoKey,
					packageRelativeFile: construct.packageRelativeFile, graphNodeIds: [], graphStartLine: construct.startLine,
					models: [association],
					span: { startLine: construct.startLine, endLine: construct.endLine, contentHash: construct.contentHash },
					verification: { status: "verified", checkedAt: construct.auditedAt,
						evidence: "Saved model audit; source freshness is checked when opened." },
				};
				byIdentity.set(id, row);
				return [row];
			}),
		})).filter((pkg) => pkg.constructs.length > 0);
		repo.coverage.verified = byIdentity.size;
	}
	return [...repos.values()].sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
}
