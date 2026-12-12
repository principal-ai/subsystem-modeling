/**
 * HTTP routes for package graphs. Called at the top of the main dispatcher;
 * returns `null` for any path that is not under `/api/package-graphs`.
 *
 * The host does not scan a repo itself: a caller that can read the working
 * tree (the CLI's `package-graph create`) builds the model and posts it here.
 */

import {
	deletePackageGraph,
	getPackageGraph,
	listPackageGraphs,
	savePackageGraph,
	type PackageGraphSaveInput,
} from "./package-graph-store";

export interface PackageGraphHttpHandlers {
	/** Open (or focus) the tab for a stored graph. */
	open?: (packageGraphId: string) => Promise<{ ok: boolean; error?: string; tabId?: string }>;
	/** Delete a graph and close any tab rendering it. */
	delete?: (packageGraphId: string) => Promise<{ ok: boolean; error?: string }>;
}

const PREFIX = "/api/package-graphs";

export async function handlePackageGraphRequest(
	req: Request,
	handlers: PackageGraphHttpHandlers = {},
): Promise<Response | null> {
	const url = new URL(req.url);
	if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return null;
	const reply = (data: unknown, status = 200) => Response.json(data, { status });
	const fail = (error: string, status = 400) => reply({ ok: false, error }, status);

	if (url.pathname === PREFIX) {
		if (req.method === "GET") {
			const repoKey = url.searchParams.get("repo")?.trim() || undefined;
			return reply({ ok: true, packageGraphs: await listPackageGraphs({ repoKey }) });
		}
		if (req.method === "POST") {
			let body: unknown;
			try {
				body = await req.json();
			} catch {
				return fail("Invalid JSON body");
			}
			const result = await savePackageGraph(body as PackageGraphSaveInput);
			if (!result.ok) return fail(result.error);
			return reply(
				{ ok: true, created: result.created, packageGraph: result.packageGraph },
				result.created ? 201 : 200,
			);
		}
		return fail("Method not allowed", 405);
	}

	const match = /^\/api\/package-graphs\/([^/]+)(\/open)?$/.exec(url.pathname);
	if (!match) return fail("Not found", 404);
	let id: string;
	try {
		id = decodeURIComponent(match[1]!);
	} catch {
		return fail("Invalid package graph id");
	}

	if (match[2]) {
		if (req.method !== "POST") return fail("Method not allowed", 405);
		if (!handlers.open) return fail("Tab opening is unavailable", 503);
		const result = await handlers.open(id);
		return result.ok
			? reply({ ok: true, tabId: result.tabId })
			: fail(result.error ?? "Package graph not found", 404);
	}

	if (req.method === "GET") {
		const packageGraph = await getPackageGraph(id);
		return packageGraph ? reply({ ok: true, packageGraph }) : fail("Package graph not found", 404);
	}
	if (req.method === "DELETE") {
		const result = handlers.delete
			? await handlers.delete(id)
			: { ok: await deletePackageGraph(id) };
		return result.ok ? reply({ ok: true }) : fail("Package graph not found", 404);
	}
	return fail("Method not allowed", 405);
}
