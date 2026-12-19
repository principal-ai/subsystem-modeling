/**
 * What Studio tells the audit about repositories: where each one is checked
 * out, and whether it is there at all. The audit verifies a component from a
 * parse of its own file.
 */
import type { AuditCheckoutProvider } from "../../../subsystems-core/src/audit/checkout-provider";
import type {
	SubsystemGraphifyAggregateStatus,
	SubsystemGraphifyPurlReadiness,
	SubsystemGraphifyReadiness,
} from "../shared/contract";
import { resolveCurrentCheckout, resolveRepoRootForPurl } from "./repo-checkout";
import { isRepoPurl, purlRepoKey } from "./subsystem-model-store";

/**
 * Whether each repository a model names can be read here. `ready` means a
 * local checkout with a commit; `unavailable` means there is none to read.
 * The type keeps its older name because it is part of the RPC contract.
 */
export async function assessSubsystemCheckoutReadiness(graph: {
	components: Array<{ purl?: string }>;
}): Promise<SubsystemGraphifyReadiness> {
	const byPurl = new Map<string, SubsystemGraphifyPurlReadiness>();
	for (const c of graph.components) {
		const key = purlRepoKey(c.purl);
		// Internal and non-repo purls have no checkout to read.
		if (!key || !isRepoPurl(key) || byPurl.has(key)) continue;
		const current = await resolveCurrentCheckout(key);
		byPurl.set(key, current
			? { purl: key, status: "ready", repoRoot: current.repoRoot }
			: { purl: key, status: "unavailable" });
	}
	const purls = [...byPurl.values()].sort((a, b) => a.purl.localeCompare(b.purl));
	const ready = purls.filter((p) => p.status === "ready").length;
	const status: SubsystemGraphifyAggregateStatus =
		ready === 0 ? "unavailable" : ready === purls.length ? "possible" : "partial";
	return { status, purls };
}

export function createStudioAuditProvider(): AuditCheckoutProvider {
	return {
		readiness: async (model) => {
			const readiness = await assessSubsystemCheckoutReadiness(model);
			// The contract's wider unions hold only these values here.
			return readiness as Awaited<ReturnType<AuditCheckoutProvider["readiness"]>>;
		},
		resolveRepoRoot: resolveRepoRootForPurl,
	};
}
