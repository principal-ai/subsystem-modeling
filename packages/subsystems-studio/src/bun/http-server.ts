/**
 * HTTP server for agent ↔ principal-studio communication.
 *
 * Runs alongside the Unix socket IPC server on a configurable port
 * (3045 for release builds, 3046 for the dev build, override via
 * `PRINCIPAL_STUDIO_HTTP_PORT`; see `studio-http-port.ts`). Provides a
 * REST API for subsystem graphs and graphify knowledge graphs so agents
 * can POST diagrams, ensure code graphs, list stored graphs, and open tabs.
 *
 * Uses Bun.serve — zero new dependencies.
 */

import { existsSync, readFileSync } from "node:fs";
import { handleRemoteModelRequest, type OpenRemoteModelsHandler } from "./remote-model-http";
import { handlePackageGraphRequest, type PackageGraphHttpHandlers } from "./package-graph-http";
import { handleMergedPullRequestHttpRequest } from "./merged-pull-request-http";
import { handleSettingsRequest, type SettingsHttpHandlers } from "./settings-http";
import { handleThemeRequest } from "./theme-http";
import {
	getGraphifyStatus,
	installGraphify,
	isGraphifyNotInstalledError,
	loadGraphifyGraph,
} from "./graphify-runner";
import {
	ensureGraphifyGraph,
	listGraphifyGraphs,
	listGraphifyRepos,
} from "./graphify-store";
import {
	getSubsystemModel,
	isRepoPurl,
	linkSubsystemModelPullRequests,
	listSubsystemModels,
	normalizeDeclarationProvenance,
	normalizePullRequestRefs,
	purlRepoKey,
	subsystemModelFilePath,
	updateSubsystemModel,
	upsertSubsystemModel,
	type StoredSubsystemModel,
	type SubsystemModelDocument,
} from "./subsystem-model-store";
import {
	findSubsystemModelProblems,
	portableDocumentFrom,
} from "./subsystem-model-validation";
import {
	acceptSubsystemModelProposal,
	createSubsystemModelProposal,
	listSubsystemModelProposals,
	pendingProposalCount,
	rejectSubsystemModelProposal,
} from "./proposal-store";
import { autoAcceptProposalIfConfident } from "./jev-maintenance";
import { buildProposalSourceContext } from "./proposal-source-context";
import {
	checkAgentWalkthroughEvent,
	type AgentWalkthroughEvent,
} from "../shared/agentWalkthroughEvents";
import { loadViewerSettings } from "./viewer-settings";
import { getMaintainerProbeRegistry } from "./maintainer-probe";
import { listSubsystemModelRuns } from "./subsystem-model-runs";
import { readMaintenanceSnapshot } from "./maintenance-status";
import { maintenanceRuns } from "./subsystem-maintenance-runs";
import type { MaintainPlanResult } from "./maintain-model";
import { registerProjectInAlexandria } from "./alexandria";
import {
	createC4Sketch,
	deleteC4Sketch,
	getC4Sketch,
	listC4Sketches,
	updateC4Sketch,
	type C4SketchCreateInput,
	type C4SketchPatch,
} from "./c4-sketch-store";
import { buildInfraSketch, type InfraSketchRepo } from "./infra-sketch";
import {
	PROVIDER_SETUP,
	checkDeployments,
	connectProvider,
	disconnectProvider,
	isDeploymentProvider,
	listProviderStatuses,
} from "./deployment-providers";
import {
	deleteDeploymentObservation,
	listDeploymentObservations,
	putDeploymentObservations,
} from "./deployment-observation-store";
import type { SubsystemModelProposalChange, SubsystemC4Source } from "../shared/contract";
import { resolveStudioHttpPort } from "./studio-http-port";
import {
	lookupStudioRoutes,
	MAX_STUDIO_ROUTE_LOOKUPS,
	STUDIO_ROUTE_METHODS,
	studioRouteCatalog,
	type StudioRouteLookupRequest,
} from "./route-catalog";
const PORT = resolveStudioHttpPort();

/** Callback invoked when an agent requests a graph be opened in a tab. */
export type OpenGraphTabHandler = (id: string) => Promise<{ ok: boolean; error?: string; tabId?: string }>;

/** Callback invoked when an agent opens a scoped showcase tab over model ids. */
export type OpenShowcaseTabHandler = (opts: {
	title?: string;
	ids: string[];
}) => Promise<{ ok: boolean; error?: string; tabId?: string }>;

/** Callback invoked when an agent opens a model's C4 projection tab. */
export type OpenC4TabHandler = (
	id: string,
	source?: SubsystemC4Source,
) => Promise<{ ok: boolean; error?: string; tabId?: string }>;

/** Callback invoked when an agent opens a C4 sketch tab. */
export type OpenC4SketchHandler = (
	sketchId: string,
) => Promise<{ ok: boolean; error?: string; tabId?: string }>;

/** Callback invoked when a sketch is deleted (close any tab rendering it). */
export type DeleteC4SketchHandler = (
	sketchId: string,
) => Promise<{ ok: boolean; error?: string }>;

/** Callback invoked when an agent deletes a graph (bridged so the host can
 *  close tabs rendering it before the record disappears). */
export type DeleteGraphHandler = (id: string) => Promise<{ ok: boolean; error?: string }>;

/** Notify the renderer when HTTP creates/accepts/rejects proposals. */
export type ProposalsChangedHandler = (graphId: string, pendingCount: number) => void;

export type MaintainStartResult = {
	ok: boolean;
	started?: boolean;
	alreadyRunning?: boolean;
	model?: string;
	error?: string;
	maintenanceRunId?: string;
};

/**
 * Host-backed Maintain operations. Injected by the Studio host because the
 * runner depends on the OpenCode session service, Graphify, and the in-memory
 * in-flight registry — none of which belong in the HTTP layer.
 */
export type MaintainHttpHandlers = {
	plan: (graphId: string) => Promise<MaintainPlanResult>;
	start: (
		graphId: string,
		opts: { model?: string },
	) => Promise<MaintainStartResult>;
	isRunning: (graphId: string) => boolean;
};

let server: ReturnType<typeof Bun.serve> | null = null;
let onProposalsChanged: ProposalsChangedHandler | null = null;

/** Push an agent walkthrough event to the renderer (bridged by the host). */
export type AgentWalkthroughEventHandler = (
	graphId: string,
	event: AgentWalkthroughEvent,
) => void;
let onAgentWalkthroughEvent: AgentWalkthroughEventHandler | null = null;
export function setAgentWalkthroughEventHandler(
	handler: AgentWalkthroughEventHandler | null,
): void {
	onAgentWalkthroughEvent = handler;
}

/**
 * Per-model replay buffer so a tab opened mid-walkthrough (or a curl GET) can
 * see what was sent. In-memory only; cleared on DELETE or daemon restart.
 */
const WALKTHROUGH_BUFFER_MAX = 500;
const walkthroughBuffers = new Map<string, AgentWalkthroughEvent[]>();
export function getAgentWalkthroughEvents(graphId: string): AgentWalkthroughEvent[] {
	return walkthroughBuffers.get(graphId) ?? [];
}

function json(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
	});
}

function error(message: string, status = 400, extra?: Record<string, unknown>): Response {
	return json({ ok: false, error: message, ...extra }, status);
}

async function parseBody(req: Request): Promise<unknown> {
	try {
		return await req.json();
	} catch {
		return null;
	}
}

/** Guard for the per-repo local-root map: all keys/values must be strings. */
function isRepoRoots(v: unknown): v is Record<string, string> {
	if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
	return Object.values(v).every((root) => typeof root === "string");
}

function githubRemote(owner: unknown, name: unknown): string | undefined {
	if (typeof owner !== "string" || typeof name !== "string") return undefined;
	if (!owner || !name) return undefined;
	return `https://github.com/${owner}/${name}.git`;
}

/** `pkg:github/owner/name` → `https://github.com/owner/name.git`. */
function githubRemoteFromPurlKey(key: string): string | undefined {
	const parts = key.split("/");
	const name = parts.pop();
	const owner = parts.pop();
	return githubRemote(owner, name);
}

/** First component purl (repo key) in the payload — repo identity is purl-derived. */
function firstComponentPurlKey(body: Record<string, unknown>): string | undefined {
	const components = body["components"];
	if (!Array.isArray(components)) return undefined;
	for (const c of components) {
		if (!c || typeof c !== "object") continue;
		const key = purlRepoKey((c as { purl?: string }).purl);
		if (key && isRepoPurl(key)) return key;
	}
	return undefined;
}

/**
 * Roots shipped with a create/update payload are not stored on the model — they
 * are registered into Alexandria (the system of record for repo→checkout) so
 * later resolution can find them. Idempotent; unknown remotes are skipped.
 */
function registerSuppliedRoots(body: Record<string, unknown>): void {
	if (typeof body["repoRoot"] === "string" && body["repoRoot"]) {
		const key = firstComponentPurlKey(body);
		registerProjectInAlexandria(
			body["repoRoot"],
			key ? githubRemoteFromPurlKey(key) : undefined,
		);
	}
	if (isRepoRoots(body["repoRoots"])) {
		for (const [key, root] of Object.entries(body["repoRoots"])) {
			if (root) registerProjectInAlexandria(root, githubRemoteFromPurlKey(key));
		}
	}
}

function ensureFailResponse(result: { error: string; durationMs: number }): Response {
	const notInstalled = isGraphifyNotInstalledError(result.error);
	return error(
		result.error,
		notInstalled ? 503 : 400,
		{
			code: notInstalled ? "graphify_not_installed" : "ensure_failed",
			installCommand: notInstalled ? getGraphifyStatus().installCommand : undefined,
			durationMs: result.durationMs,
		},
	);
}

async function handleGraphifyRequest(req: Request, url: URL, method: string): Promise<Response | null> {
	const path = url.pathname;

	if (path === "/api/graphify/status" && method === "GET") {
		const detailed = url.searchParams.get("detailed") === "1";
		const status = detailed
			? await (await import("./graphify-runner")).getGraphifyStatusDetailed()
			: getGraphifyStatus();
		return json({ ok: true, ...status });
	}

	if (path === "/api/graphify/install" && method === "POST") {
		const result = await installGraphify();
		if (!result.ok) {
			return error(result.error ?? "install failed", 500, {
				code: "install_failed",
				stdout: result.stdout,
				stderr: result.stderr,
			});
		}
		return json({ ok: true, ...getGraphifyStatus(), bin: result.bin });
	}

	if (path === "/api/graphify-graph" && method === "GET") {
		const graphs = await listGraphifyGraphs();
		return json({ ok: true, graphs });
	}

	if (path === "/api/graphify/repos" && method === "GET") {
		const repos = await listGraphifyRepos();
		return json({ ok: true, repos, graphify: getGraphifyStatus() });
	}

	if (path === "/api/graphify-graph/ensure" && method === "POST") {
		const body = (await parseBody(req)) as Record<string, unknown> | null;
		if (!body) return error("Invalid JSON body");
		if (typeof body["purl"] !== "string" || !body["purl"].trim()) {
			return error("purl is required");
		}
		const result = await ensureGraphifyGraph({
			purl: body["purl"],
			repoRoot: typeof body["repoRoot"] === "string" ? body["repoRoot"] : undefined,
			force: body["force"] === true,
			bin: typeof body["bin"] === "string" ? body["bin"] : undefined,
		});
		if (!result.ok) return ensureFailResponse(result);
		return json({
			ok: true,
			status: result.status,
			purl: result.purl,
			headSha: result.headSha,
			dirtyHash: result.dirtyHash,
			slotKey: result.slotKey,
			repoRoot: result.repoRoot,
			graphJsonPath: result.graphJsonPath,
			nodeCount: result.nodeCount,
			edgeCount: result.edgeCount,
			durationMs: result.durationMs,
			meta: result.meta,
		});
	}

	// Ensure (if needed) then return raw graph.json for the current purl identity.
	if (path === "/api/graphify-graph/raw" && method === "GET") {
		const purl = url.searchParams.get("purl")?.trim();
		if (!purl) return error("purl query param is required");
		const repoRoot = url.searchParams.get("repoRoot")?.trim() || undefined;
		const cacheOnly = url.searchParams.get("cacheOnly") === "1";
		const force = url.searchParams.get("force") === "1";

		if (cacheOnly) {
			const listed = await listGraphifyGraphs();
			const key = purl.split("#")[0]?.trim() ?? purl;
			const hit = listed.find((g) => g.purlKey === key || g.purl === key);
			if (!hit || !existsSync(hit.graphJsonPath)) {
				return error("no cached graph for purl", 404, { code: "cache_miss" });
			}
			const body = readFileSync(hit.graphJsonPath);
			return new Response(body, {
				status: 200,
				headers: {
					"Content-Type": "application/json",
					"Access-Control-Allow-Origin": "*",
					"X-Graphify-Path": hit.graphJsonPath,
					"X-Graphify-Slot": hit.slotKey,
				},
			});
		}

		const result = await ensureGraphifyGraph({ purl, repoRoot, force });
		if (!result.ok) return ensureFailResponse(result);
		const body = readFileSync(result.graphJsonPath);
		return new Response(body, {
			status: 200,
			headers: {
				"Content-Type": "application/json",
				"Access-Control-Allow-Origin": "*",
				"X-Graphify-Status": result.status,
				"X-Graphify-Path": result.graphJsonPath,
				"X-Graphify-Slot": result.slotKey,
				"X-Graphify-Head": result.headSha,
				...(result.dirtyHash ? { "X-Graphify-Dirty": result.dirtyHash } : {}),
			},
		});
	}

	return null;
}

/**
 * Route handler for subsystem graph API requests.
 *
 * Handles CRUD operations on subsystem graphs and opens graphs in tabs.
 * Called by the HTTP server's fetch callback.
 */
export async function handleSubsystemModelRequest(
	req: Request,
	onOpenTab: OpenGraphTabHandler,
	onDeleteGraph: DeleteGraphHandler,
	onOpenShowcase: OpenShowcaseTabHandler,
	maintain?: MaintainHttpHandlers,
	onOpenC4?: OpenC4TabHandler,
	onOpenC4Sketch?: OpenC4SketchHandler,
	onDeleteC4Sketch?: DeleteC4SketchHandler,
	onOpenRemoteModels?: OpenRemoteModelsHandler,
	settings?: SettingsHttpHandlers,
	packageGraphs?: PackageGraphHttpHandlers,
): Promise<Response> {
	const url = new URL(req.url);
	const path = url.pathname;
	const method = req.method;

	const remote = await handleRemoteModelRequest(req, onOpenRemoteModels);
	if (remote) return remote;

	const packageGraph = await handlePackageGraphRequest(req, packageGraphs);
	if (packageGraph) return packageGraph;

	if (settings) {
		const theme = await handleThemeRequest(req, settings);
		if (theme) return theme;
	}

	if (settings) {
		const configured = await handleSettingsRequest(req, { settings });
		if (configured) return configured;
	}

	// CORS preflight
	if (method === "OPTIONS") {
		return new Response(null, {
			status: 204,
			headers: {
				"Access-Control-Allow-Origin": "*",
				"Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
				"Access-Control-Allow-Headers": "Content-Type",
			},
		});
	}

	// Health check
	if (path === "/health" && method === "GET") {
		return json({ status: "ok", graphify: getGraphifyStatus() });
	}

	// Agent-facing merged-PR data — the same local-repo source the Merged PRs
	// tab reads, with existing subsystem-model associations attached.
	const mergedPullRequests = await handleMergedPullRequestHttpRequest(req);
	if (mergedPullRequests) return mergedPullRequests;

	// Route discovery — same GET index / POST lookup shape as the desktop
	// bridge, so agents can find Studio's HTTP surface without scraping code.
	if (path === "/routes" && method === "GET") {
		return json({
			service: "Principal Studio HTTP Bridge",
			port: PORT,
			groups: studioRouteCatalog.map(({ name, description, routes }) => ({
				name,
				description,
				routes: routes.map(({ method: routeMethod, path: routePath, summary }) => ({
					method: routeMethod,
					path: routePath,
					summary,
				})),
			})),
			lookup: {
				method: "POST",
				path: "/routes",
				maxRoutes: MAX_STUDIO_ROUTE_LOOKUPS,
				body: { routes: [{ path: "/api/subsystem-model", method: "POST" }] },
				note: "Use exact route patterns from this index, without query strings. Omit method to return every method for a path. Unknown matches are reported per entry.",
			},
		});
	}

	if (path === "/routes" && method === "POST") {
		const body = (await parseBody(req)) as { routes?: unknown } | null;
		const routes = body?.routes;
		if (
			!Array.isArray(routes) ||
			routes.length === 0 ||
			routes.length > MAX_STUDIO_ROUTE_LOOKUPS
		) {
			return error(
				`routes must be an array of 1-${MAX_STUDIO_ROUTE_LOOKUPS} { path, method? } entries`,
			);
		}
		const requests: StudioRouteLookupRequest[] = [];
		for (const [index, value] of routes.entries()) {
			if (!value || typeof value !== "object" || Array.isArray(value)) {
				return error(
					`routes[${index}] must have an absolute route pattern without query strings, fragments, or whitespace, and an optional valid HTTP method`,
				);
			}
			const { path: routePath, method: routeMethod } = value as Record<
				string,
				unknown
			>;
			if (
				typeof routePath !== "string" ||
				!routePath.startsWith("/") ||
				/[\s?#\\]/.test(routePath) ||
				routePath.includes("//")
			) {
				return error(
					`routes[${index}] must have an absolute route pattern without query strings, fragments, or whitespace, and an optional valid HTTP method`,
				);
			}
			if (routeMethod === undefined) {
				requests.push({ path: routePath });
				continue;
			}
			if (
				typeof routeMethod !== "string" ||
				!STUDIO_ROUTE_METHODS.has(routeMethod.toUpperCase())
			) {
				return error(
					`routes[${index}] must have an absolute route pattern without query strings, fragments, or whitespace, and an optional valid HTTP method`,
				);
			}
			requests.push({ path: routePath, method: routeMethod.toUpperCase() });
		}
		return json({ success: true, results: lookupStudioRoutes(requests) });
	}

	// Maintainer liveness probe — the maintain agent's Step-0 tool call. Landing
	// it proves the model can actually run tools headless before a long run.
	if (path === "/api/maintainer/probe" && method === "POST") {
		const body = (await parseBody(req)) as { runId?: unknown } | null;
		const runId = typeof body?.runId === "string" && body.runId ? body.runId : "";
		if (!runId) return error("runId is required", 400);
		getMaintainerProbeRegistry().mark(runId);
		return json({ ok: true });
	}

	const graphify = await handleGraphifyRequest(req, url, method);
	if (graphify) return graphify;

	// --- Subsystem graphs ---

	// List all graphs
	if (path === "/api/subsystem-model" && method === "GET") {
		const graphs = await listSubsystemModels();
		return json({
			ok: true,
			graphs: graphs.map((g) => ({
				...g,
				path: subsystemModelFilePath(g.id),
			})),
		});
	}

	// Create a new graph
	if (path === "/api/subsystem-model" && method === "POST") {
		const body = (await parseBody(req)) as Record<string, unknown> | null;
		if (!body) return error("Invalid JSON body");
		if (!body["title"] || typeof body["title"] !== "string") return error("title is required");
		if (!Array.isArray(body["components"])) return error("components array is required");
		const problems = findSubsystemModelProblems(body);
		if (problems.length > 0) return error(`invalid graph: ${problems.join("; ")}`);
		normalizeDeclarationProvenance(body["components"]);

		registerSuppliedRoots(body);

		// Fold a re-create onto the existing model when it has the same subject
		// identity (normalized title + referenced purl set) instead of minting a
		// duplicate. `force: true` opts out and always creates a new record.
		// Accept a single `pullRequest` or a `pullRequests` array so an authoring
		// bot can associate the model in the same call that creates it.
		const pullRequests = normalizePullRequestRefs(
			body["pullRequests"] ??
				(body["pullRequest"] !== undefined ? [body["pullRequest"]] : undefined),
		);
		const { record, action } = await upsertSubsystemModel(
			{
				title: body["title"] as string,
				description: typeof body["description"] === "string" ? body["description"] : undefined,
				notes: typeof body["notes"] === "string" ? body["notes"] : undefined,
				components: body["components"] as SubsystemModelDocument["components"],
				trails: body["trails"] as StoredSubsystemModel["trails"],
				pullRequests,
			},
			{ force: body["force"] === true },
		);
		return json({ ok: true, graph: record, reused: action === "updated" }, action === "created" ? 201 : 200);
	}

	// Verify all components of a graph (host-side verify machinery)
	const graphVerifyMatch = path.match(/^\/api\/subsystem-model\/([^/]+)\/verify$/);
	if (graphVerifyMatch && method === "GET") {
		const id = graphVerifyMatch[1];
		const { verifySubsystemModel } = await import("./verify-subsystem-component");
		const result = await verifySubsystemModel(id);
		if (!result.ok) return error(result.error, 404);
		return json({ ok: true, ...result.data });
	}

	// Dry-run span-derivation classification (graphify anchor + tree-sitter).
	// Read-only spike: reports how decidable each construct's span is.
	if (path === "/api/subsystem-model/classify-spans" && method === "GET") {
		const ensure = url.searchParams.get("ensure") === "1";
		const { classifyAllSpans } = await import("./span-derivation");
		const report = await classifyAllSpans({ ensure });
		return json({ ok: true, ...report });
	}
	const classifySpansMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/classify-spans$/,
	);
	if (classifySpansMatch && method === "GET") {
		const ensure = url.searchParams.get("ensure") === "1";
		const { classifyModelSpans } = await import("./span-derivation");
		const report = await classifyModelSpans(classifySpansMatch[1]!, { ensure });
		if (!report) return error("unknown graph", 404);
		return json({ ok: true, ...report });
	}

	// Verify a single component of a graph
	const componentVerifyMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/verify\/([^/]+)$/,
	);
	if (componentVerifyMatch && method === "GET") {
		const id = componentVerifyMatch[1];
		const componentAlias = componentVerifyMatch[2];
		const { verifySubsystemComponent } = await import("./verify-subsystem-component");
		const result = await verifySubsystemComponent(id, componentAlias);
		return json(result);
	}

	// Dry-run audit (same as RPC auditSubsystemModel)
	const auditMatch = path.match(/^\/api\/subsystem-model\/([^/]+)\/audit$/);
	if (auditMatch && method === "GET") {
		const id = auditMatch[1]!;
		const { auditSubsystemModel } = await import("./verify-subsystem-component");
		const result = await auditSubsystemModel(id);
		if (!result.ok) return error(result.error, 404);
		return json({
			ok: true,
			report: result.report,
			fingerprint: result.fingerprint,
		});
	}

	// Maintain plan (read-only): fresh deterministic audit + next routed stage.
	// Lets an external orchestrator decide whether a run is worth starting
	// without duplicating the router's priority order.
	const maintainPlanMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/maintain\/plan$/,
	);
	if (maintainPlanMatch && method === "GET") {
		if (!maintain) return error("maintain is not available in this host", 503);
		const result = await maintain.plan(maintainPlanMatch[1]!);
		return json(result, result.ok ? 200 : 404);
	}

	// Keep the legacy fields, adding the authoritative parent-attempt snapshot.
	const maintainStatusMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/maintain\/status$/,
	);
	if (maintainStatusMatch && method === "GET") {
		if (!maintain) return error("maintain is not available in this host", 503);
		const id = maintainStatusMatch[1]!;
		const graph = await getSubsystemModel(id);
		if (!graph) return error(`unknown graph: ${id}`, 404);
		const runs = await listSubsystemModelRuns({ graphId: id, limit: 10 });
		let snapshot, delivery;
		try {
			snapshot = await readMaintenanceSnapshot(graph, { isRunning: () => maintain.isRunning(id) });
			delivery = await maintenanceRuns.deliveryStatus(id);
		} catch {
			return error("Maintenance status could not be read reliably", 503);
		}
		return json({
			ok: true,
			graphId: id,
			running: maintain.isRunning(id),
			runs,
			snapshot,
			delivery,
		});
	}

	// Start the sequenced Maintain run (audit → routed stages, stopping when a
	// stage leaves proposals for a human). Returns immediately; poll /status.
	const maintainStartMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/maintain$/,
	);
	if (maintainStartMatch && method === "POST") {
		if (!maintain) return error("maintain is not available in this host", 503);
		const body = (await parseBody(req)) as { model?: unknown } | null;
		if (body?.model !== undefined && typeof body.model !== "string") {
			return error("model must be a string when provided");
		}
		const result = await maintain.start(maintainStartMatch[1]!, {
			model: body?.model?.trim() || undefined,
		});
		return json(result, result.ok ? 202 : 400);
	}

	// Backfill missing `site` constructs on calls steps. Dry-run unless
	// `{ apply: true }`; one model by id, or every model with the id-less path.
	const backfillOneMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/backfill-sites$/,
	);
	const backfillAll = path === "/api/subsystem-model/backfill-sites";
	if ((backfillOneMatch || backfillAll) && method === "POST") {
		const body = (await parseBody(req)) as { apply?: boolean } | null;
		const { backfillTrailSites } = await import("./backfill-trail-sites");
		const result = await backfillTrailSites(
			backfillOneMatch?.[1],
			{ dryRun: body?.apply !== true },
		);
		if (!result.ok) return error(result.error ?? "backfill failed", 404);
		return json(result);
	}

	// List / create proposals
	const proposalsMatch = path.match(/^\/api\/subsystem-model\/([^/]+)\/proposals$/);
	if (proposalsMatch) {
		const id = proposalsMatch[1]!;
		if (method === "GET") {
			const includeResolved = url.searchParams.get("includeResolved") === "1";
			const proposals = await listSubsystemModelProposals(id, { includeResolved });
			const pendingCount = await pendingProposalCount(id);
			return json({ ok: true, proposals, pendingCount });
		}
		if (method === "POST") {
			const body = (await parseBody(req)) as Record<string, unknown> | null;
			if (!body) return error("Invalid JSON body");
			if (typeof body["rationale"] !== "string") return error("rationale is required");
			if (!Array.isArray(body["changes"])) return error("changes array is required");
			const created = await createSubsystemModelProposal({
				graphId: id,
				rationale: body["rationale"],
				changes: body["changes"] as SubsystemModelProposalChange[],
				finding:
					typeof body["finding"] === "object" && body["finding"] !== null
						? (body["finding"] as never)
						: undefined,
				author: typeof body["author"] === "string" ? body["author"] : undefined,
				runId: typeof body["runId"] === "string" ? body["runId"] : undefined,
			});
			if (!created.ok) return error(created.error);
			const settings = loadViewerSettings();
			let proposal = created.proposal;
			let autoAccepted = false;
			if (settings.autoAcceptSubsystemModelProposals) {
				const graph = await getSubsystemModel(id);
				const sourceContext = graph
					? await buildProposalSourceContext(graph, proposal)
					: undefined;
				const gate = await autoAcceptProposalIfConfident(id, proposal, {
					enabled: true,
					threshold: settings.autoAcceptSubsystemModelConfidenceThreshold,
					settings,
					sourceContext,
				});
				proposal = gate.proposal;
				autoAccepted = gate.accepted;
				if (gate.error) {
					const pendingCount = await pendingProposalCount(id);
					onProposalsChanged?.(id, pendingCount);
					return json(
						{
							ok: true,
							proposal: gate.proposal,
							autoAccepted: false,
							autoAcceptError: gate.error,
						},
						201,
					);
				}
			}
			const pendingCount = await pendingProposalCount(id);
			onProposalsChanged?.(id, pendingCount);
			return json({ ok: true, proposal, autoAccepted }, 201);
		}
	}

	// Agent walkthrough events: ephemeral, view-local; never touches proposal-store.
	const walkthroughMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/walkthrough-events$/,
	);
	if (walkthroughMatch) {
		const id = walkthroughMatch[1]!;
		if (method === "GET") {
			return json({ ok: true, events: getAgentWalkthroughEvents(id) });
		}
		if (method === "DELETE") {
			walkthroughBuffers.delete(id);
			return json({ ok: true });
		}
		if (method === "POST") {
			const body = await parseBody(req);
			const checked = checkAgentWalkthroughEvent(body, id);
			if (!checked.ok) return error(checked.error);
			const event = checked.event;
			const buffer = walkthroughBuffers.get(id) ?? [];
			buffer.push(event);
			if (buffer.length > WALKTHROUGH_BUFFER_MAX) buffer.shift();
			walkthroughBuffers.set(id, buffer);
			onAgentWalkthroughEvent?.(id, event);
			return json({ ok: true, delivered: onAgentWalkthroughEvent !== null }, 202);
		}
	}

	// Bulk accept: apply every pending proposal.
	const acceptAllMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/proposals\/accept-all$/,
	);
	if (acceptAllMatch && method === "POST") {
		const id = acceptAllMatch[1]!;
		const pending = await listSubsystemModelProposals(id);
		const accepted: string[] = [];
		const failed: { id: string; error: string }[] = [];
		for (const proposal of pending) {
			const res = await acceptSubsystemModelProposal(id, proposal.id);
			if (res.ok) accepted.push(proposal.id);
			else failed.push({ id: proposal.id, error: res.error });
		}
		const pendingCount = await pendingProposalCount(id);
		onProposalsChanged?.(id, pendingCount);
		return json({ ok: true, accepted, failed, pendingCount });
	}

	// Accept / reject a proposal
	const proposalActionMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/proposals\/([^/]+)\/(accept|reject)$/,
	);
	if (proposalActionMatch && method === "POST") {
		const id = proposalActionMatch[1]!;
		const proposalId = proposalActionMatch[2]!;
		const action = proposalActionMatch[3]!;
		const result =
			action === "accept"
				? await acceptSubsystemModelProposal(id, proposalId)
				: await rejectSubsystemModelProposal(id, proposalId);
		if (!result.ok) return error(result.error, 400);
		const pendingCount = await pendingProposalCount(id);
		onProposalsChanged?.(id, pendingCount);
		return json({ ok: true, proposal: result.proposal });
	}

	// C4 sketches — authored, unverified hypotheses. Separate from models and
	// from the accepted element store.
	if (path === "/api/c4-sketches" && method === "GET") {
		const repoKey = url.searchParams.get("repo")?.trim() || undefined;
		const sketches = await listC4Sketches(repoKey ? { repoKey } : undefined);
		return json({ ok: true, sketches });
	}

	if (path === "/api/c4-sketches" && method === "POST") {
		const body = (await parseBody(req)) as Record<string, unknown> | null;
		if (!body) return error("Invalid JSON body");
		const result = await createC4Sketch({
			title: typeof body["title"] === "string" ? body["title"] : "",
			repoKeys: body["repoKeys"] as string[] | undefined,
			model: body["model"] as C4SketchCreateInput["model"],
			author: typeof body["author"] === "string" ? body["author"] : undefined,
			description:
				typeof body["description"] === "string" ? body["description"] : undefined,
			notes: typeof body["notes"] === "string" ? body["notes"] : undefined,
		});
		if (!result.ok) return error(result.error, 400);
		return json({ ok: true, sketch: result.sketch }, 201);
	}

	// Propose a sketch from declared infrastructure (wrangler / terraform). Must
	// sit before the `:id` routes, which would otherwise read "from-infra" as an id.
	if (path === "/api/c4-sketches/from-infra" && method === "POST") {
		const body = (await parseBody(req)) as Record<string, unknown> | null;
		if (!body) return error("Invalid JSON body");
		const text = (key: string) =>
			typeof body[key] === "string" ? (body[key] as string) : undefined;
		const built = await buildInfraSketch({
			repos: body["repos"] as InfraSketchRepo[],
			title: text("title"),
			systemLabel: text("systemLabel"),
			author: text("author"),
			description: text("description"),
			notes: text("notes"),
		});
		if (!built.ok) return error(built.error, 400);
		const result = await createC4Sketch(built.input);
		if (!result.ok) return error(result.error, 400);
		return json(
			{ ok: true, sketch: result.sketch, manifest: built.manifest, filesRead: built.filesRead },
			201,
		);
	}

	// Deployment observations — what was seen running, keyed by resource. Kept
	// apart from sketches and accepted elements: runtime state, not architecture.
	if (path === "/api/deployments/providers" && method === "GET") {
		return json({ ok: true, providers: await listProviderStatuses(), setup: PROVIDER_SETUP });
	}
	const providerMatch = path.match(/^\/api\/deployments\/providers\/([^/]+)$/);
	if (providerMatch) {
		const provider = decodeURIComponent(providerMatch[1]!);
		if (!isDeploymentProvider(provider)) return error(`unsupported provider: ${provider}`, 404);
		if (method === "PUT") {
			// Write-only: the token goes to the OS keychain and no route returns it.
			const body = (await parseBody(req)) as Record<string, unknown> | null;
			if (!body) return error("Invalid JSON body");
			const result = await connectProvider(provider, {
				token: body["token"],
				accountId: body["accountId"],
			});
			if (!result.ok) {
				return json(
					{ ok: false, error: result.error, ...(result.accounts ? { accounts: result.accounts } : {}) },
					400,
				);
			}
			return json({ ok: true, provider: result.status });
		}
		if (method === "DELETE") {
			await disconnectProvider(provider);
			return json({ ok: true });
		}
	}
	if (path === "/api/deployments/check" && method === "POST") {
		const body = (await parseBody(req)) as Record<string, unknown> | null;
		const keys = body?.["resourceKeys"];
		if (!Array.isArray(keys) || !keys.every((k) => typeof k === "string") || keys.length === 0) {
			return error("resourceKeys must be a non-empty array of strings", 400);
		}
		const result = await checkDeployments(keys as string[]);
		return json(result, result.ok || result.observations.length > 0 ? 200 : 409);
	}
	if (path === "/api/deployments/observations") {
		const keys = url.searchParams.getAll("key").map((k) => k.trim()).filter(Boolean);
		if (method === "GET") {
			const observations = await listDeploymentObservations(keys.length > 0 ? keys : undefined);
			return json({ ok: true, observations });
		}
		if (method === "PUT") {
			const body = (await parseBody(req)) as Record<string, unknown> | null;
			if (!body) return error("Invalid JSON body");
			const result = await putDeploymentObservations(body["observations"]);
			if (!result.ok) return error(result.error, 400);
			return json({ ok: true, observations: result.observations });
		}
		if (method === "DELETE") {
			if (keys.length !== 1) return error("exactly one key query parameter is required", 400);
			const removed = await deleteDeploymentObservation(keys[0]!);
			if (!removed) return error(`no observation for ${keys[0]}`, 404);
			return json({ ok: true });
		}
	}

	const c4SketchOpenMatch = path.match(/^\/api\/c4-sketches\/([^/]+)\/open$/);
	if (c4SketchOpenMatch && method === "POST") {
		if (!onOpenC4Sketch) return error("C4 sketch tabs are not available in this host", 503);
		const result = await onOpenC4Sketch(c4SketchOpenMatch[1]!);
		if (!result.ok) return error(result.error ?? "could not open C4 sketch tab", 404);
		return json(result);
	}

	const c4SketchMatch = path.match(/^\/api\/c4-sketches\/([^/]+)$/);
	if (c4SketchMatch) {
		const sketchId = c4SketchMatch[1]!;
		if (method === "GET") {
			const sketch = await getC4Sketch(sketchId);
			if (!sketch) return error("Sketch not found", 404);
			return json({ ok: true, sketch });
		}
		if (method === "PUT") {
			const body = (await parseBody(req)) as C4SketchPatch | null;
			if (!body) return error("Invalid JSON body");
			const result = await updateC4Sketch(sketchId, body);
			if (!result.ok) return error(result.error, 400);
			return json({ ok: true, sketch: result.sketch });
		}
		if (method === "DELETE") {
			const result = onDeleteC4Sketch
				? await onDeleteC4Sketch(sketchId)
				: { ok: await deleteC4Sketch(sketchId) };
			if (!result.ok) return error(result.error ?? "Sketch not found", 404);
			return json({ ok: true });
		}
	}

	// C4 projection of a model — accepted containers when available, else a
	// draft derived from `process` keys. Read-only.
	const c4OpenMatch = path.match(/^\/api\/subsystem-model\/([^/]+)\/c4\/open$/);
	if (c4OpenMatch && method === "POST") {
		if (!onOpenC4) return error("C4 tabs are not available in this host", 503);
		const body = (await parseBody(req)) as { source?: unknown } | null;
		const raw = typeof body?.source === "string" ? body.source : undefined;
		if (raw !== undefined && raw !== "auto" && raw !== "accepted" && raw !== "draft") {
			return error("source must be auto, accepted, or draft", 400);
		}
		const result = await onOpenC4(c4OpenMatch[1]!, raw);
		if (!result.ok) return error(result.error ?? "could not open C4 tab", 404);
		return json(result);
	}

	const c4Match = path.match(/^\/api\/subsystem-model\/([^/]+)\/c4$/);
	if (c4Match && method === "GET") {
		const id = c4Match[1]!;
		const raw = url.searchParams.get("source") ?? "auto";
		if (raw !== "auto" && raw !== "accepted" && raw !== "draft") {
			return error("source must be auto, accepted, or draft", 400);
		}
		const graph = await getSubsystemModel(id);
		if (!graph) return error("Graph not found", 404);
		const { buildC4ProjectionForModel } = await import("./c4-projection");
		const projection = await buildC4ProjectionForModel(graph, raw);
		return json({ ok: true, ...projection });
	}

	// PR associations — the bot-facing small mutation. Create/update accept
	// `pullRequests` too; this endpoint avoids resending a whole model to add
	// or remove one link.
	const pullRequestLinksMatch = path.match(
		/^\/api\/subsystem-model\/([^/]+)\/pull-requests$/,
	);
	if (pullRequestLinksMatch) {
		const id = pullRequestLinksMatch[1]!;
		const existing = await getSubsystemModel(id);
		if (!existing) return error("Graph not found", 404);
		if (method === "GET") {
			return json({ ok: true, pullRequests: existing.pullRequests ?? [] });
		}
		if (method !== "POST" && method !== "DELETE") {
			return error("Method not allowed", 405);
		}
		const body = (await parseBody(req)) as Record<string, unknown> | null;
		const rawRefs =
			body?.["pullRequests"] ??
			(body?.["pullRequest"] !== undefined ? [body["pullRequest"]] : undefined);
		let incoming = normalizePullRequestRefs(rawRefs);
		if (!incoming && method === "DELETE") {
			// Also allow ?owner=&repo=&number= for a curl-friendly unlink.
			incoming = normalizePullRequestRefs([
				{
					owner: url.searchParams.get("owner"),
					repo: url.searchParams.get("repo"),
					number: url.searchParams.get("number"),
				},
			]);
		}
		if (!incoming) return error("pullRequests is required", 400);
		const requestedMode = body?.["mode"];
		const mode =
			method === "DELETE"
				? "remove"
				: requestedMode === "replace" || requestedMode === "remove"
					? requestedMode
					: "add";
		const updated = await linkSubsystemModelPullRequests(id, incoming, { mode });
		if (!updated) return error("Graph not found", 404);
		return json({ ok: true, graph: updated });
	}

	// Get / Open / Update / Delete by id
	const graphMatch = path.match(/^\/api\/subsystem-model\/([^/]+)$/);
	if (graphMatch) {
		const id = graphMatch[1];

		if (method === "GET") {
			const graph = await getSubsystemModel(id);
			if (!graph) return error("Graph not found", 404);
			return json({ ok: true, graph });
		}

		if (method === "PUT") {
			const body = (await parseBody(req)) as Record<string, unknown> | null;
			if (!body) return error("Invalid JSON body");
			const existing = await getSubsystemModel(id);
			if (!existing) return error("Graph not found", 404);
			// Local roots are host metadata, not document fields — learn them into
			// Alexandria rather than persisting them on the record.
			registerSuppliedRoots(body);
			delete body["repoRoot"];
			delete body["repoRoots"];
			delete body["repo"];
			// Validate the *resulting* document: existing overlaid with the patch.
			const merged = {
				...portableDocumentFrom(existing as unknown as Record<string, unknown>),
				...portableDocumentFrom(body),
			};
			const problems = findSubsystemModelProblems(merged);
			if (problems.length > 0) return error(`invalid graph: ${problems.join("; ")}`);
			if (body["components"] !== undefined) normalizeDeclarationProvenance(body["components"]);
			const updated = await updateSubsystemModel(id, body as Parameters<typeof updateSubsystemModel>[1]);
			if (!updated) return error("Graph not found", 404);
			return json({ ok: true, graph: updated });
		}

		if (method === "DELETE") {
			const deleted = await onDeleteGraph(id);
			if (!deleted) return error("Graph not found", 404);
			return json({ ok: true });
		}
	}

	// Open a graph in a tab
	if (path === "/api/subsystem-model/open" && method === "POST") {
		const body = (await parseBody(req)) as { id?: string } | null;
		if (!body?.id) return error("id is required");
		const result = await onOpenTab(body.id);
		return json(result);
	}

	// Open a scoped showcase tab over an explicit, ordered set of model ids
	if (path === "/api/subsystem-model/showcase" && method === "POST") {
		const body = (await parseBody(req)) as {
			title?: unknown;
			ids?: unknown;
		} | null;
		if (!body || !Array.isArray(body.ids) || body.ids.length === 0) {
			return error("ids must be a non-empty array of model ids");
		}
		if (body.ids.some((id) => typeof id !== "string" || id.length === 0)) {
			return error("ids must be a non-empty array of model ids");
		}
		const result = await onOpenShowcase({
			title: typeof body.title === "string" ? body.title : undefined,
			ids: body.ids as string[],
		});
		if (!result.ok) return error(result.error ?? "could not open showcase", 404);
		return json(result, 201);
	}

	return error("Not found", 404);
}

/**
 * Start the HTTP server. `onOpenTab` is called when an agent wants to open
 * a graph in the viewer (the host bridges it to the renderer via RPC).
 */
export function startHttpServer(
	onOpenTab: OpenGraphTabHandler,
	onDeleteGraph: DeleteGraphHandler,
	onOpenShowcase: OpenShowcaseTabHandler,
	proposalsChanged?: ProposalsChangedHandler,
	maintain?: MaintainHttpHandlers,
	onOpenC4?: OpenC4TabHandler,
	onOpenC4Sketch?: OpenC4SketchHandler,
	onDeleteC4Sketch?: DeleteC4SketchHandler,
	onOpenRemoteModels?: OpenRemoteModelsHandler,
	settings?: SettingsHttpHandlers,
	packageGraphs?: PackageGraphHttpHandlers,
): void {
	onProposalsChanged = proposalsChanged ?? null;
	server = Bun.serve({
		port: PORT,
		hostname: "127.0.0.1",
		// Audits and Maintain plans can run longer than Bun's 10s default; this
		// is the maximum Bun allows and keeps plan/audit requests from being cut
		// off mid-pass on larger models.
		idleTimeout: 255,
		async fetch(req) {
			return handleSubsystemModelRequest(req, onOpenTab, onDeleteGraph, onOpenShowcase, maintain, onOpenC4, onOpenC4Sketch, onDeleteC4Sketch, onOpenRemoteModels, settings, packageGraphs);
		},
	});

	console.log(`[principal-studio] HTTP server listening at http://127.0.0.1:${PORT}`);
}

/** Stop the HTTP server (called on SIGINT/SIGTERM). */
export function stopHttpServer(): void {
	server?.stop();
	server = null;
}

/** Exported for tests — parse a graphify graph.json from disk. */
export function readGraphifyGraphFile(path: string) {
	return loadGraphifyGraph(path);
}
