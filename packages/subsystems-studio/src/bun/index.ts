/**
 * Principal Studio host (bun process).
 *
 * Boot inputs: */

// Global error handlers to prevent crashes from unhandled rejections/exceptions
process.on("uncaughtException", (err) => {
	console.error("[studio] uncaughtException:", err);
});
process.on("unhandledRejection", (reason) => {
	console.error("[studio] unhandledRejection:", reason);
});

/**
 * Principal Studio host (bun process).
 *
 * Boot inputs:
 *   - Tour: argv[2] / TOUR_FILE and TOUR_REPO_ROOT (default cwd).
 *   - Subsystem model: SUBSYSTEM_MODEL_ID — opens a stored model tab on cold
 *     start (used by `principal-ai subsystem-model create/open`).
 *
 * Opens an Electrobun window and exposes a tiny RPC surface to the mainview
 * so it can render tours, subsystem models, and related surfaces, and
 * resolve slice snippets from the working tree (local mode).
 *
 * Replaces the prior OTEL events manager prototype; see git history if you
 * need that back.
 */

import {
	ApplicationMenu,
	BrowserView,
	BrowserWindow,
	Screen,
	Utils,
	type RPCSchema,
} from "electrobun/bun";
import { promises as fs } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
	parsePurl,
} from "@principal-ai/alexandria-core-library";
import { parseTourOrThrow } from "@principal-ai/file-city-builder";
import { handoffToRunning, startIpcServer, type LoadTourMessage } from "./ipc";
import {
	getAgentWalkthroughEvents,
	setAgentWalkthroughEventHandler,
	startHttpServer,
} from "./http-server";
import { remoteModelSources, remoteSourceErrorMessage } from "./remote-model-sources";
import { resolveSandboxed } from "./sandboxed-path";
import {
	DETACHED_WINDOW_SIZE,
	displayNearestPoint,
	placeWindowAtDropPoint,
	TabWindowRegistry,
} from "./tab-windows";
import { deleteSubsystemModel, getSubsystemModel, linkSubsystemModelPullRequests, listSubsystemModels, purlRepoKey, resolveRepoRootForComponent, setSubsystemModelChangeListener, stampVerifiedCommits, startSubsystemModelDirWatcher, subsystemModelFilePath, touchSubsystemModelOpened, updateSubsystemModel } from "./subsystem-model-store";
import { buildC4ProjectionForModel } from "./c4-projection";
import {
	c4SketchFilePath,
	deleteC4Sketch,
	getC4Sketch,
	listC4Sketches,
	setC4SketchChangeListener,
	startC4SketchDirWatcher,
} from "./c4-sketch-store";
import {
	deletePackageGraph,
	getPackageGraph,
	listPackageGraphs,
	packageGraphFilePath,
	setPackageGraphChangeListener,
	startPackageGraphDirWatcher,
} from "./package-graph-store";
import { listDeploymentObservations } from "./deployment-observation-store";
import {
	checkDeployments,
	connectProvider,
	disconnectProvider,
	isDeploymentProvider,
	listProviderStatuses,
} from "./deployment-providers";
import { mergeSubsystemModels, type MergeInputModel } from "./merge-submodel-models";
import type { ModelProvenanceSnapshot } from "../shared/contract";
import {
	modelProvenance,
	modelProvenanceDetail,
	planAutoRePin,
	purlCommitFreshness,
} from "./purl-commits";
import { attachSignatureAugmentations } from "./augmentation-store";
import { publishSubsystemModelGist } from "./gist-publish";
import {
	getMergedPullRequestFiles,
	listMergedPullRequestRepos,
	listMergedPullRequests,
	searchMergedPullRequestsByAuthor,
} from "./merged-pull-requests";
import {
	getRepoCreatedAt,
	getRepoGitSummary,
	getRepoLastMerge,
	getRepoLineBreakdown,
} from "./repo-insights";
import { listRecentCommits } from "./recent-commits";
import { getGithubApiRateLimit } from "./github-rate-limit";
import {
	auditFixGroups,
	buildAuditFingerprint,
	deleteSubsystemModelAudit,
	getSubsystemModelAuditListSummary,
	loadSubsystemModelAudit,
	summarizeLanes,
} from "./audit-report-store";
import {
	acceptSubsystemModelProposal as acceptProposalInStore,
	createSubsystemModelProposal,
	deleteAllPendingSubsystemModelProposals,
	deleteSubsystemModelProposals,
	getSubsystemModelProposal,
	listSubsystemModelProposals,
	pendingProposalCount,
	rejectSubsystemModelProposal as rejectProposalInStore,
	setProposalSecondOpinion,
} from "./proposal-store";
import {
	buildVerificationBrief,
	maintainSubsystemModelSequence,
	nextMaintainRouteForModel,
	planMaintainForModel,
} from "./maintain-model";
import {
	autoAcceptProposalIfConfident,
	evaluateProposalSecondOpinion,
	probeJudge,
} from "./jev-maintenance";
import { buildProposalSourceContext } from "./proposal-source-context";
import { listMaintainSessions } from "./maintain-sessions";
import {
	deleteSubsystemModelRuns,
	listSubsystemModelRuns,
} from "./subsystem-model-runs";
import {
	resolveSubsystemMaintainerModel,
	type OpenCodeModelInfo,
} from "./opencode-models";
import { auditSubsystemModel, applyDeterministicSpanFixes, applySubsystemModelAuditFix, promoteAcceptedDeclarationSpans, verifySubsystemComponent } from "./verify-subsystem-component";
import { inspectSubsystemSymbol } from "./inspect-symbol";
import { listVerifiedConstructs, readSubsystemSpan } from "./verified-constructs";
import { constructInventory, listConstructRepositories } from "./construct-inventory";
import { searchConstructRepositories } from "./construct-repository-search";
import { constructTimeline } from "./construct-timeline-proxy";
import { assessConstructComplexity } from "./jev-complexity";
import {
	configureOllama,
	ollamaStatus,
	parseConfigureInput,
	type SettingsHttpHandlers,
} from "./settings-http";
import {
	getGraphifyStatus,
	getGraphifyStatusDetailed,
	installGraphify,
	isGraphifyNotInstalledError,
	resolveGraphifyBin,
	uninstallGraphify,
	updateGraphify,
} from "./graphify-runner";
import {
	getStudioVersionStatus,
	getStudioVersionStatusDetailed,
	startStudioUpdate,
} from "./studio-version";
import {
	getOpencodeV2Status,
	getOpencodeV2StatusDetailed,
	installOpencodeV2,
	resolveOpencode2Bin,
	updateOpencodeV2,
} from "./opencode-v2";
import {
	getOpencodeV2ProbeState,
	setOpencodeV2ProbeListener,
	startOpencodeV2Probe,
	stopOpencodeV2Probe,
} from "./opencode-v2-probe";
import {
	getOpencodeLiveFeed,
	getOpencodeLiveFeedByGraphId,
	subscribeOpencodeLiveFeeds,
} from "./opencode-v2-live";
import { ensureGraphifyGraph, listGraphifyGraphs, listGraphifyRepos, assessSubsystemGraphifyReadiness } from "./graphify-store";
import { resolveRepoRootForPurl } from "./repo-checkout";
import { repoHistoryBounds } from "./git-repo";
import { buildMaintenanceOverview } from "./maintenance-overview";
import { ensurePackageLayers, listPackageLayers, listPackageLayerRepos } from "./package-layer-store";
import {
	fastForwardRepoMonitorRepo,
	getRepoMonitorStatus,
	listRepoFiles,
	onRepoMonitorChanged,
	rebuildRepoMonitorRepo,
	restartRepoMonitor,
	shutdownRepoMonitor,
	startRepoMonitor,
} from "./repo-monitor";
import {
	walkTours,
	resolveLocalRepoIdentity,
	resolveUserIdentity,
} from "./library";
import type {
	DefaultTabFlags,
	GraphifyCliStatus,
	MaintenanceOverviewModel,
	MaintenanceOverviewProposal,
	OpencodeV2Status,

	RepoInfo,
	ServerSessionRow,
	SessionEventRow,
	SessionSummary,
	TabFullState,
	TabSummary,
	StudioMessages,
	StudioRequests,
	StudioVersionStatus,
	SubsystemModelAuditFixGroup,
	SubsystemModelAuditReport,
	SubsystemModelVerification,
	SubsystemC4Source,
	PartialViewerSettings,
	ViewerMode,
	ViewerSettings,
} from "../shared/contract";
import { resolveRepoRootFromAlexandria } from "./alexandria";
import {
	listRecentServerSessions,
	probeOpencodeServer,
	setServerEventWatch,
} from "./server-sessions";
import {
	buildSessionIndex,
	processSessionEvents,
	type BuiltSessionEvents,
	type SessionWarmupEvent,
} from "./session-pipeline";
import {
	loadViewerSettings,
	patchViewerSettings,
} from "./viewer-settings";
import { createRegularAuditScheduler } from "./regular-audit";
import { reconcileOrphanedRuns } from "./subsystem-model-run-reconcile";
import { maintenanceRuns } from "./subsystem-maintenance-runs";
import { createMaintenanceOutcomeSender } from "./maintenance-outcome-delivery";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { initializeStudioTelemetry, withStudioSpan } from "../shared/telemetry";
import { resolveStudioTheme } from "../shared/studio-theme";

initializeStudioTelemetry("subsystems-studio-host");

/**
 * Resident store — the in-memory home for the recent window's processed
 * (trimmed) session event timelines, keyed by sessionId. The Agent Sessions
 * window is small and trimmed rows are compact (timestamp + accumulated, no
 * raw/normalized payloads), so a window-sized cap is fine. Serves
 * getSessionEvents / getAgentSessionsOverview with zero I/O; filled lazily
 * from the disk cache / pipeline on first read and promoted on every fresh
 * build.
 */
const residentEvents = new Map<string, ResidentSession>();
const RESIDENT_CAP = 512;

function boundResidentStore(): void {
	while (residentEvents.size > RESIDENT_CAP) {
		const oldest = residentEvents.keys().next().value;
		if (oldest === undefined) break;
		residentEvents.delete(oldest);
	}
}

/**
 * RPC-facing session loader: resident store → shared pipeline → resident
 * promotion. The disk-cache fast path and the processing pipeline live in
 * `session-pipeline.ts` (`processSessionEvents`); this host wrapper adds the
 * in-memory resident layer on top so the visible window is served with zero
 * I/O after its first build.
 */
async function buildSessionEvents(
	sessionId: string,
	opts: { includeRaw?: boolean; useCache?: boolean },
): Promise<BuiltSessionEvents> {
	const includeRaw = opts.includeRaw === true;
	const useCache = opts.useCache !== false;

	// Resident store — in-memory fast path for the visible window. Gated on
	// `useCache` like the disk path so live refreshes (`useCache: false`) always
	// re-process a growing session instead of serving a stale snapshot.
	if (useCache && !includeRaw) {
		const resident = residentEvents.get(sessionId);
		if (resident) return { ok: true, ...resident };
	}
	const res = await processSessionEvents(sessionId, { includeRaw, useCache });
	if (res.ok && !includeRaw) {
		residentEvents.set(sessionId, {
			events: res.events,
			repoRoot: res.repoRoot,
			repos: res.repos,
			session: res.session,
		});
		boundResidentStore();
	}
	return res;
}

// ---------------------------------------------------------------------------
// Session re-processing worker (Bun.Worker)
//
// Agent Sessions is an opt-in tab, so nothing here runs unless that view is
// open and asks for a live refresh of a growing session. The worker is then
// spawned on demand and re-processes that session WITHOUT touching this host's
// single-threaded event loop — in-process processing starved the webview's
// RPCs (listTabs timed out → the tab strip never populated). It runs
// `session-pipeline.ts` directly; it writes the shared disk cache and the host
// reads it, so the only cross-thread traffic is control signals (postMessage),
// never event payloads. There is deliberately no boot-time warm-up pass.
//
// The worker is its own build artifact: `bun build` doesn't emit sibling
// chunks for `new Worker(new URL(...))`, so dev resolves the `.ts` source and
// the packaged app resolves the compiled `session-warmup-worker.js` staged
// next to `index.js` by scripts/stage-bundle.ts.
// ---------------------------------------------------------------------------

function warmupWorkerURL(): URL {
	// Dev runs the host as .ts; packaged builds run it as .js. The worker
	// sibling keeps the same extension so the packaged stage step can emit it.
	const ext = import.meta.url.endsWith(".ts") ? "ts" : "js";
	return new URL(`./session-warmup-worker.${ext}`, import.meta.url);
}

let warmupWorker: Worker | null = null;

// Sessions the renderer asked to live-refresh (getSessionEvents with
// `useCache: false`). When the worker reports one of these done, the host
// invalidates its resident copy (the worker's disk cache is now fresher) and
// pushes `sessionsUpdated` so the renderer re-fetches.
const requestedLiveRefresh = new Set<string>();

/** Ask the worker to re-process a set of sessions off-loop, spawning it on
 *  first use. Returns false when no worker could be started (caller falls back
 *  to inline processing). */
function refreshInWorker(sessionIds: string[]): boolean {
	const worker = ensureSessionWorker();
	if (!worker) return false;
	for (const id of sessionIds) requestedLiveRefresh.add(id);
	worker.postMessage({ type: "refresh", sessionIds });
	return true;
}

/** Push a host→renderer notification that these sessions' caches are fresh. */
function broadcastSessionsUpdated(sessionIds: string[]): void {
	if (sessionIds.length === 0) return;
	sendToAllWindows("sessionsUpdated", { sessionIds });
}

/** Spawn the session worker on first use. Returns null when it cannot start. */
function ensureSessionWorker(): Worker | null {
	if (warmupWorker) return warmupWorker;
	try {
		const worker = new Worker(warmupWorkerURL());
		warmupWorker = worker;
		worker.addEventListener("message", (ev: MessageEvent) => {
			const msg = ev.data as SessionWarmupEvent;
			if (msg.type === "progress") {
				// A requested live-refresh finished: drop the host's resident
				// copy so the next read hits the worker's fresh disk cache, and
				// tell the renderer to re-fetch.
				if (requestedLiveRefresh.delete(msg.sessionId)) {
					residentEvents.delete(msg.sessionId);
					broadcastSessionsUpdated([msg.sessionId]);
				}
			} else if (msg.type === "done") {
				console.log(`[principal-studio] session worker: ${msg.processed}/${msg.total} sessions refreshed`);
			} else if (msg.type === "error") {
				console.warn(`[principal-studio] session worker error: ${msg.message}`);
			}
		});
		worker.addEventListener("error", (err: ErrorEvent) => {
			console.warn(`[principal-studio] session worker failed: ${err.message}`);
			warmupWorker = null;
		});
		return worker;
	} catch (err) {
		console.warn(`[principal-studio] could not start session worker: ${(err as Error).message}`);
		return null;
	}
}



const LIBRARY_TAB_ID = "library";
const AGENT_SESSIONS_TAB_ID = "agent-sessions";
const MAINTENANCE_SESSIONS_TAB_ID = "maintenance-sessions";
const SUBSYSTEMS_TAB_ID = "subsystems";
const SHARED_SUBSYSTEMS_TAB_ID = "shared-subsystems";
const CONSTRUCTS_TAB_ID = "constructs";
const MAINTENANCE_TAB_ID = "maintenance";
const GRAPHIFY_TAB_ID = "graphify";
const PACKAGE_LAYERS_TAB_ID = "package-layers";
const OPENCODE_V2_TAB_ID = "opencode-v2";
const MERGED_PULL_REQUESTS_TAB_ID = "merged-pull-requests";
const RECENT_COMMITS_TAB_ID = "recent-commits";

/** Permanent tabs controlled by `ViewerSettings.defaultTabs`. Order here is
 *  the strip order when all are enabled. */
const PERMANENT_TAB_DEFS: Array<{
	id: string;
	kind:
		| "agent-sessions"
		| "maintenance-sessions"
		| "subsystems"
		| "shared-subsystems"
		| "constructs"
		| "maintenance"
		| "graphify"
		| "package-layers"
		| "library"
		| "opencode-v2"
		| "merged-pull-requests"
		| "recent-commits";
	title: string;
	flag: keyof DefaultTabFlags;
}> = [
	{
		id: SUBSYSTEMS_TAB_ID,
		kind: "subsystems",
		title: "Subsystems",
		flag: "subsystems",
	},
	{
		id: SHARED_SUBSYSTEMS_TAB_ID,
		kind: "shared-subsystems",
		title: "Shared Subsystems",
		flag: "sharedSubsystems",
	},
	{
		id: CONSTRUCTS_TAB_ID,
		kind: "constructs",
		title: "Constructs",
		flag: "constructs",
	},
	{
		id: MAINTENANCE_TAB_ID,
		kind: "maintenance",
		title: "Maintainer",
		flag: "maintenance",
	},
	{
		id: AGENT_SESSIONS_TAB_ID,
		kind: "agent-sessions",
		title: "Agent Sessions",
		flag: "sessions",
	},
	{
		id: MAINTENANCE_SESSIONS_TAB_ID,
		kind: "maintenance-sessions",
		title: "Maintenance Sessions",
		flag: "maintenanceSessions",
	},
	{
		id: GRAPHIFY_TAB_ID,
		kind: "graphify",
		title: "Graphify",
		flag: "graphify",
	},
	{
		id: PACKAGE_LAYERS_TAB_ID,
		kind: "package-layers",
		title: "Package Layers",
		flag: "packageLayers",
	},
	{
		id: OPENCODE_V2_TAB_ID,
		kind: "opencode-v2",
		title: "OpenCode V2",
		flag: "opencodeV2",
	},
	{
		id: MERGED_PULL_REQUESTS_TAB_ID,
		kind: "merged-pull-requests",
		title: "Merged PRs",
		flag: "mergedPullRequests",
	},
	{
		id: RECENT_COMMITS_TAB_ID,
		kind: "recent-commits",
		title: "Commits",
		flag: "recentCommits",
	},
	{
		id: LIBRARY_TAB_ID,
		kind: "library",
		title: "Tours",
		flag: "tours",
	},
];

function isPermanentTabId(id: string): boolean {
	return PERMANENT_TAB_DEFS.some((d) => d.id === id);
}

function isPermanentTabAvailable(def: (typeof PERMANENT_TAB_DEFS)[number]): boolean {
	return def.kind !== "shared-subsystems" || remoteModelSources.list().length > 0;
}

// ---------------------------------------------------------------------------
// CLI args / env
// ---------------------------------------------------------------------------

function resolveMode(): ViewerMode {
	const raw = process.env["TOUR_MODE"];
	if (raw === "remote") return "remote";
	if (raw === "local" || raw === undefined || raw === "") return "local";
	console.warn(
		`[principal-studio] unknown TOUR_MODE='${raw}', falling back to 'local'`,
	);
	return "local";
}

function resolveTourFilePath(): string | null {
	const argPath = process.argv[2];
	const envPath = process.env["TOUR_FILE"];
	const raw = argPath ?? envPath ?? null;
	if (!raw) return null;
	return isAbsolute(raw) ? raw : resolve(process.cwd(), raw);
}

function resolveRepoRoot(tourFilePath: string | null): string {
	const argRoot = process.argv[3];
	const envRoot = process.env["TOUR_REPO_ROOT"];
	const raw = argRoot ?? envRoot;
	if (raw) return isAbsolute(raw) ? raw : resolve(process.cwd(), raw);
	// Sensible default: parent dir of the tour file, so a `*.tour.json` dropped
	// next to a checkout has things "just work".
	if (tourFilePath) return dirname(tourFilePath);
	return process.cwd();
}

// Which permanent tab the window opens on. `principal-ai agent-sessions` spawns
// with PRINCIPAL_STUDIO_START_TAB=agent-sessions so a bare launch lands straight on
// the Agent Sessions overview. Otherwise resume the tab that was active when the
// last session closed, if it's still enabled; falling back to Subsystems when
// that tab is enabled, else the first enabled permanent tab.
function resolveStartTab(settings: ViewerSettings): string {
	const raw = process.env["PRINCIPAL_STUDIO_START_TAB"];
	if (raw && isPermanentTabId(raw) && PERMANENT_TAB_DEFS.some((d) => d.id === raw && isPermanentTabAvailable(d))) {
		return raw;
	}
	const last = PERMANENT_TAB_DEFS.find((d) => d.id === settings.lastActiveTabId && isPermanentTabAvailable(d));
	if (last && settings.defaultTabs[last.flag]) return last.id;
	if (settings.defaultTabs.subsystems) return SUBSYSTEMS_TAB_ID;
	const firstEnabled = PERMANENT_TAB_DEFS.find(
		(d) => settings.defaultTabs[d.flag] && isPermanentTabAvailable(d),
	);
	return firstEnabled?.id ?? SUBSYSTEMS_TAB_ID;
}

// Per-tab state. Tour tabs are fully self-contained views of one File City
// introduction tour; the library tab is a permanent first tab that lists cached
// tours. Tabs from different repos do not share env vars, repoRoot, or
// sandboxing.
interface TourTabState {
	id: string;
	kind: "tour";
	title: string;
	mode: ViewerMode;
	tourFilePath: string;
	repoRoot: string;
	loaded: LoadedTour;
	repoOwner?: string;
	repoName?: string;
	repoPurl?: string;
}

interface LibraryTabState {
	id: typeof LIBRARY_TAB_ID;
	kind: "library";
	title: "Tours";
}

interface AgentSessionsTabState {
	id: typeof AGENT_SESSIONS_TAB_ID;
	kind: "agent-sessions";
	title: "Agent Sessions";
}

interface MaintenanceSessionsTabState {
	id: typeof MAINTENANCE_SESSIONS_TAB_ID;
	kind: "maintenance-sessions";
	title: "Maintenance Sessions";
}

interface SubsystemsTabState {
	id: typeof SUBSYSTEMS_TAB_ID;
	kind: "subsystems";
	title: "Subsystems";
}

interface SharedSubsystemsTabState {
	id: typeof SHARED_SUBSYSTEMS_TAB_ID;
	kind: "shared-subsystems";
	title: "Shared Subsystems";
}

interface RemoteSubsystemModelTabState {
	id: string;
	kind: "remote-subsystem-model";
	title: string;
	sourceId: string;
	modelKey: string;
}

interface ConstructsTabState {
	id: typeof CONSTRUCTS_TAB_ID;
	kind: "constructs";
	title: "Constructs";
}

interface MaintenanceTabState {
	id: typeof MAINTENANCE_TAB_ID;
	kind: "maintenance";
	title: "Maintainer";
}

interface GraphifyTabState {
	id: typeof GRAPHIFY_TAB_ID;
	kind: "graphify";
	title: "Graphify";
}

interface PackageLayersTabState {
	id: typeof PACKAGE_LAYERS_TAB_ID;
	kind: "package-layers";
	title: "Package Layers";
}

interface OpencodeV2TabState {
	id: typeof OPENCODE_V2_TAB_ID;
	kind: "opencode-v2";
	title: "OpenCode V2";
}

interface MergedPullRequestsTabState {
	id: typeof MERGED_PULL_REQUESTS_TAB_ID;
	kind: "merged-pull-requests";
	title: "Merged PRs";
}

interface RecentCommitsTabState {
	id: typeof RECENT_COMMITS_TAB_ID;
	kind: "recent-commits";
	title: "Commits";
}

interface SessionEventsTabState {
	id: string;
	kind: "session-events";
	title: string;
	sessionId: string;
	agent?: string;
}

interface RepoInsightsTabState {
	id: string;
	kind: "repo-insights";
	title: string;
	owner: string;
	repo: string;
}

interface SubsystemModelTabState {
	id: string;
	kind: "subsystem-model";
	title: string;
	graphId: string;
	/** Trail to select when the view mounts (opened from a row). */
	focusTrailId?: string;
	/** Open the sidebar's issues view on mount (opened from a row). */
	showIssues?: boolean;
	/** With `showIssues`, land focused on this verification layer. */
	focusIssueCategory?: string;
	/** Live Maintain session whose collapsible event panel is mounted over the
	 *  graph (opened from the Maintenance tab's live strip). */
	liveSessionId?: string;
	liveTitle?: string;
	liveAgent?: string;
}

/**
 * A read-only C4 projection of a stored model, rendered in its own tab. The
 * tab carries the requested source; the view resolves `auto` against the
 * model's accepted containers.
 */
interface SubsystemC4TabState {
	id: string;
	kind: "subsystem-c4";
	title: string;
	graphId: string;
	c4Source?: SubsystemC4Source;
}

/** An agent-driven walkthrough of one subsystem model. */
interface AgentWalkthroughTabState {
	id: string;
	kind: "agent-walkthrough";
	title: string;
	graphId: string;
}

/** A read-only authored C4 hypothesis. */
interface C4SketchTabState {
	id: string;
	kind: "c4-sketch";
	title: string;
	sketchId: string;
}

/** A repo's packages and their dependencies, as last scanned. */
interface PackageGraphTabState {
	id: string;
	kind: "package-graph";
	title: string;
	packageGraphId: string;
}

/** Merged PRs for the repos declared by a C4 sketch, beside that sketch. */
interface DeploymentPullRequestsTabState {
	id: string;
	kind: "deployment-prs";
	title: string;
	sketchId: string;
}

/**
 * A read-only, agent-authored slice of the Subsystems list: the same view and
 * rows as the permanent Subsystems tab, but scoped to an explicit, ordered set
 * of model ids and without the filter header.
 */
interface SubsystemShowcaseTabState {
	id: string;
	kind: "subsystem-showcase";
	title: string;
	showcaseIds: string[];
}

type TabState =
	| LibraryTabState
	| AgentSessionsTabState
	| MaintenanceSessionsTabState
	| SubsystemsTabState
	| SharedSubsystemsTabState
	| RemoteSubsystemModelTabState
	| ConstructsTabState
	| MaintenanceTabState
	| GraphifyTabState
	| PackageLayersTabState
	| OpencodeV2TabState
	| MergedPullRequestsTabState
	| RecentCommitsTabState
	| SessionEventsTabState
	| RepoInsightsTabState
	| SubsystemModelTabState
	| SubsystemC4TabState
	| AgentWalkthroughTabState
	| C4SketchTabState
	| PackageGraphTabState
	| DeploymentPullRequestsTabState
	| SubsystemShowcaseTabState
	| TourTabState;

function permanentTabState(
	def: (typeof PERMANENT_TAB_DEFS)[number],
):
	| AgentSessionsTabState
	| MaintenanceSessionsTabState
	| SharedSubsystemsTabState
	| SubsystemsTabState
	| ConstructsTabState
	| MaintenanceTabState
	| GraphifyTabState
	| PackageLayersTabState
	| OpencodeV2TabState
	| MergedPullRequestsTabState
	| RecentCommitsTabState
	| LibraryTabState {
	if (def.kind === "agent-sessions") {
		return { id: AGENT_SESSIONS_TAB_ID, kind: "agent-sessions", title: "Agent Sessions" };
	}
	if (def.kind === "maintenance-sessions") {
		return {
			id: MAINTENANCE_SESSIONS_TAB_ID,
			kind: "maintenance-sessions",
			title: "Maintenance Sessions",
		};
	}
	if (def.kind === "subsystems") {
		return { id: SUBSYSTEMS_TAB_ID, kind: "subsystems", title: "Subsystems" };
	}
	if (def.kind === "shared-subsystems") {
		return { id: SHARED_SUBSYSTEMS_TAB_ID, kind: "shared-subsystems", title: "Shared Subsystems" };
	}
	if (def.kind === "constructs") {
		return { id: CONSTRUCTS_TAB_ID, kind: "constructs", title: "Constructs" };
	}
	if (def.kind === "maintenance") {
		return { id: MAINTENANCE_TAB_ID, kind: "maintenance", title: "Maintainer" };
	}
	if (def.kind === "graphify") {
		return { id: GRAPHIFY_TAB_ID, kind: "graphify", title: "Graphify" };
	}
	if (def.kind === "package-layers") {
		return {
			id: PACKAGE_LAYERS_TAB_ID,
			kind: "package-layers",
			title: "Package Layers",
		};
	}
	if (def.kind === "opencode-v2") {
		return { id: OPENCODE_V2_TAB_ID, kind: "opencode-v2", title: "OpenCode V2" };
	}
	if (def.kind === "merged-pull-requests") {
		return {
			id: MERGED_PULL_REQUESTS_TAB_ID,
			kind: "merged-pull-requests",
			title: "Merged PRs",
		};
	}
	if (def.kind === "recent-commits") {
		return {
			id: RECENT_COMMITS_TAB_ID,
			kind: "recent-commits",
			title: "Commits",
		};
	}
	return { id: LIBRARY_TAB_ID, kind: "library", title: "Tours" };
}

/**
 * Rebuild the permanent-tab prefix of `tabs` from settings. Transient tabs
 * (tours, models, …) are preserved after the permanent ones so strip order
 * stays stable when flags flip.
 */
function syncPermanentTabs(settings: ViewerSettings): void {
	const transient = Array.from(tabs.values()).filter(
		(t) => !isPermanentTabId(t.id),
	);
	tabs.clear();
	for (const def of PERMANENT_TAB_DEFS) {
		if (settings.defaultTabs[def.flag] && isPermanentTabAvailable(def)) {
			tabs.set(def.id, permanentTabState(def));
		}
	}
	for (const t of transient) tabs.set(t.id, t);
	if (!tabs.has(suggestedTabId)) {
		suggestedTabId =
			Array.from(tabs.keys())[0] ??
			PERMANENT_TAB_DEFS.find((d) => settings.defaultTabs[d.flag])?.id ??
			SUBSYSTEMS_TAB_ID;
	}
}

/** Force a permanent tab into the strip (CLI ACTIVATE_TAB / START_TAB), even
 *  when settings currently hide it. Does not persist a settings change. */
function ensurePermanentTab(id: string): void {
	const def = PERMANENT_TAB_DEFS.find((d) => d.id === id);
	if (!def || !isPermanentTabAvailable(def) || tabs.has(id)) return;
	// Insert at the permanent-tab position: rebuild with this tab forced on.
	const forced: ViewerSettings = {
		selectedTheme: viewerSettings.selectedTheme,
		themeOverrides: viewerSettings.themeOverrides,
		defaultTabs: {
			sessions:
				id === AGENT_SESSIONS_TAB_ID || viewerSettings.defaultTabs.sessions,
			maintenanceSessions:
				id === MAINTENANCE_SESSIONS_TAB_ID ||
				viewerSettings.defaultTabs.maintenanceSessions,
			tours: id === LIBRARY_TAB_ID || viewerSettings.defaultTabs.tours,
			graphify: id === GRAPHIFY_TAB_ID || viewerSettings.defaultTabs.graphify,
			packageLayers:
				id === PACKAGE_LAYERS_TAB_ID || viewerSettings.defaultTabs.packageLayers,
			subsystems:
				id === SUBSYSTEMS_TAB_ID || viewerSettings.defaultTabs.subsystems,
			sharedSubsystems:
				id === SHARED_SUBSYSTEMS_TAB_ID || viewerSettings.defaultTabs.sharedSubsystems,
			constructs:
				id === CONSTRUCTS_TAB_ID || viewerSettings.defaultTabs.constructs,
			maintenance:
				id === MAINTENANCE_TAB_ID || viewerSettings.defaultTabs.maintenance,
			opencodeV2:
				id === OPENCODE_V2_TAB_ID || viewerSettings.defaultTabs.opencodeV2,
			mergedPullRequests:
				id === MERGED_PULL_REQUESTS_TAB_ID ||
				viewerSettings.defaultTabs.mergedPullRequests,
			recentCommits:
				id === RECENT_COMMITS_TAB_ID ||
				viewerSettings.defaultTabs.recentCommits,
		},
		showFailedRepoCityCards: viewerSettings.showFailedRepoCityCards,
		autoAcceptSubsystemModelProposals:
			viewerSettings.autoAcceptSubsystemModelProposals,
		autoAcceptSubsystemModelConfidenceThreshold:
			viewerSettings.autoAcceptSubsystemModelConfidenceThreshold,
		subsystemMaintainerModel: viewerSettings.subsystemMaintainerModel,
		regularAuditEnabled: viewerSettings.regularAuditEnabled,
		regularAuditIntervalMinutes: viewerSettings.regularAuditIntervalMinutes,
		autoApplyAuditFixes: viewerSettings.autoApplyAuditFixes,
		typesafeApiKey: viewerSettings.typesafeApiKey,
		secondOpinionProvider: viewerSettings.secondOpinionProvider,
		ollamaBaseUrl: viewerSettings.ollamaBaseUrl,
		ollamaJudgeModel: viewerSettings.ollamaJudgeModel,
		maintenanceRepoKey: viewerSettings.maintenanceRepoKey,
		lastActiveTabId: viewerSettings.lastActiveTabId,
	};
	syncPermanentTabs(forced);
}

const tabs = new Map<string, TabState>();
// Transient tabs can be dragged into their own window. Tabs not registered
// here live in the main window; detached windows also keep their own
// active-tab suggestion (the counterpart of `suggestedTabId` below).
const tabWindows = new TabWindowRegistry();
const detachedWindows = new Map<
	number,
	{ window: BrowserWindow; rpc: ReturnType<typeof createWindowRpc> }
>();
// The detached window whose RPC handler is currently running (null = main).
// The per-window RPC wrapper sets it synchronously, so tab-creating handlers
// must read it before their first await to place the tab in the asking window.
let currentRequestWindowId: number | null = null;
let viewerSettings: ViewerSettings = loadViewerSettings();

/** Settings access shared by the loopback HTTP API and the renderer IPC. */
const settingsHandlers: SettingsHttpHandlers = {
	get: () => viewerSettings,
	patch: (patch) => applySettingsPatch(patch),
	isMaintaining: () => maintainingGraphIds.size > 0,
};
// Which tab the host suggests showing. Not authoritative — the renderer owns
// the on-screen tab. Updated when the host creates a tab it wants visible, on
// external activation, and (as a resume point) whenever the renderer reports a
// switch via setActiveTab. Served to the renderer through listTabs so a freshly
// loaded webview resumes on the right tab.
let suggestedTabId: string = resolveStartTab(viewerSettings);
syncPermanentTabs(viewerSettings);
// CLI start-tab overrides settings for this launch so `principal-ai
// agent-sessions` still lands on Agent Sessions even if that flag is off.
{
	const start = process.env["PRINCIPAL_STUDIO_START_TAB"];
	const startDef = PERMANENT_TAB_DEFS.find((def) => def.id === start);
	if (start && startDef && isPermanentTabAvailable(startDef) && !tabs.has(start)) {
		ensurePermanentTab(start);
		suggestedTabId = start;
	}
}
let nextTabId = 1;

/** Tab ids shown in the main window, in strip order. */
function mainTabIds(): string[] {
	return Array.from(tabs.keys()).filter((id) => tabWindows.windowOf(id) === null);
}

/** Suggest `id` on screen in whichever window hosts it. */
function suggestTab(id: string): void {
	const windowId = tabWindows.windowOf(id);
	if (windowId === null) suggestedTabId = id;
	else tabWindows.suggest(windowId, id);
}

/** Register a freshly minted tab in the window that asked for it. */
function placeNewTab(id: string, windowId: number | null): void {
	if (windowId !== null && detachedWindows.has(windowId)) {
		tabWindows.assign(id, windowId);
	}
	suggestTab(id);
}

// Pre-load the payload so the renderer's first read is synchronous and any
// parse error surfaces at boot rather than after the window is up.

type LoadedTour =
	| { ok: true; payload: unknown; path: string }
	| { ok: false; error: string };

/**
 * Locate the renderable tour inside a cached/loaded file, coping with every
 * shape the store and CLI emit:
 *   - a bare tour                       — `{ steps, ... }`
 *   - the by-id wrapper                 — `{ owner, repo, entry, payload: <tour> }`
 *   - the newer audio envelope          — `{ ..., payload: { tour: <tour>, audio } }`
 * We pick the first object carrying a `steps[]` array. A tour authored against
 * a repo but cached without `repos[]` (the audio-envelope format drops it) is
 * repaired from the wrapper's `owner`/`repo` so strict `parseTourOrThrow`
 * validation — and the panel's repo resolution — still has a repo to anchor to.
 *
 * Returns `null` when the payload carries no tour (wrong shape, or unrelated).
 */
function extractTourPayload(raw: unknown): Record<string, unknown> | null {
	if (typeof raw !== "object" || raw === null) return null;
	const root = raw as Record<string, unknown>;
	const payload =
		typeof root["payload"] === "object" && root["payload"] !== null
			? (root["payload"] as Record<string, unknown>)
			: undefined;
	const nestedTour =
		payload && typeof payload["tour"] === "object" && payload["tour"] !== null
			? (payload["tour"] as Record<string, unknown>)
			: undefined;

	let tour: Record<string, unknown> | null = null;
	for (const candidate of [root, payload, nestedTour]) {
		if (candidate && Array.isArray(candidate["steps"])) {
			tour = candidate;
			break;
		}
	}
	if (!tour) return null;

	if (!Array.isArray(tour["repos"]) || (tour["repos"] as unknown[]).length === 0) {
		const owner = typeof root["owner"] === "string" ? (root["owner"] as string) : undefined;
		const name = typeof root["repo"] === "string" ? (root["repo"] as string) : undefined;
		if (owner && name) {
			tour = {
				...tour,
				repos: [
					{
						id: `pkg:github/${owner.toLowerCase()}/${name}`,
						name,
						remote: { host: "github", owner, name },
					},
				],
			};
		}
	}
	return tour;
}

function loadTourFile(path: string | null): LoadedTour {
	if (!path) {
		return {
			ok: false,
			error:
				"No tour file. Pass a path as the first arg or set TOUR_FILE=<path>.",
		};
	}
	let json: unknown;
	try {
		json = JSON.parse(readFileSync(path, "utf8"));
	} catch (err) {
		return { ok: false, error: `Failed to load ${path}: ${(err as Error).message}` };
	}

	const tour = extractTourPayload(json);
	if (!tour) {
		return {
			ok: false,
			error: `Failed to load ${path}: no tour found. Expected a tour payload with a \`steps[]\` array (a bare tour, the by-id wrapper, or the audio envelope).`,
		};
	}
	// Validate up front so a malformed tour fails at load with a clear message
	// rather than silently rendering an idle, empty city.
	try {
		parseTourOrThrow(JSON.stringify(tour));
	} catch (err) {
		return { ok: false, error: `Failed to load ${path}: ${(err as Error).message}` };
	}
	return { ok: true, payload: tour, path };
}

/**
 * Resolve a marker's `sourcePath` against a tab's repoRoot, refusing path
 * traversal. Returns the absolute path on disk.
 */
/**
 * The GitHub `owner/name` a tour was authored against, read from its (possibly
 * repaired) `repos[0].remote`. `extractTourPayload` guarantees this is present
 * for every shape we accept, so it's how a library-opened tour finds its repo.
 */
function tourRepoIdentity(
	loaded: LoadedTour,
): { owner: string; name: string } | null {
	if (!loaded.ok || typeof loaded.payload !== "object" || loaded.payload === null) {
		return null;
	}
	const repos = (loaded.payload as { repos?: unknown }).repos;
	if (!Array.isArray(repos) || repos.length === 0) return null;
	const remote = (repos[0] as { remote?: { owner?: unknown; name?: unknown } })
		.remote;
	if (typeof remote?.owner === "string" && typeof remote?.name === "string") {
		return { owner: remote.owner, name: remote.name };
	}
	return null;
}

function deriveTitle(loaded: LoadedTour, fallbackPath: string): string {
	if (loaded.ok && typeof loaded.payload === "object" && loaded.payload !== null) {
		const t = (loaded.payload as { title?: unknown }).title;
		if (typeof t === "string" && t) return t;
	}
	const base = fallbackPath.split("/").pop() ?? fallbackPath;
	return base.replace(/\.json$/i, "");
}

function addTabFromMessage(msg: LoadTourMessage): string {
	const tourFilePath = msg.tourFile;
	// Dedupe: re-firing the same tour (same on-disk path) focuses the existing
	// tab rather than spawning a duplicate. Closing and reopening a tab is the
	// way to force a re-load.
	for (const existing of tabs.values()) {
		if (existing.kind === "tour" && existing.tourFilePath === tourFilePath) {
			suggestedTabId = existing.id;
			console.log(`[principal-studio] tab ${existing.id} focused (already open): ${tourFilePath}`);
			return existing.id;
		}
	}

	const id = String(nextTabId++);
	let loaded = loadTourFile(tourFilePath);

	// Tours render against a whole working tree, so they're always local. The CLI
	// `tour view` passes the repoRoot (cwd); a tour opened from the library
	// carries none, so we resolve it from the Alexandria registry by the GitHub
	// owner/repo the tour was authored against. When the registry doesn't know
	// that repo we can't render the city, so we fail the tab with a clear message
	// rather than an empty/idle view.
	let repoRoot: string;
	if (!msg.repoRoot) {
		const identity = tourRepoIdentity(loaded);
		const resolved = identity
			? resolveRepoRootFromAlexandria(identity.owner, identity.name)
			: null;
		if (resolved) {
			repoRoot = resolved;
		} else {
			repoRoot = "";
			const repoLabel = identity
				? `${identity.owner}/${identity.name}`
				: "this tour's repository";
			loaded = {
				ok: false,
				error: `We couldn't find a local checkout of ${repoLabel}. This tour renders against the repository's files, but it isn't in your Alexandria registry — open the repo once in the Principal desktop app (or clone it) and reopen the tour.`,
			};
		}
	} else {
		repoRoot = msg.repoRoot;
	}
	const mode: ViewerMode = "local";
	const tab: TabState = {
		id,
		kind: "tour",
		title: deriveTitle(loaded, tourFilePath),
		mode,
		tourFilePath,
		repoRoot,
		loaded,
		repoOwner: msg.repoOwner,
		repoName: msg.repoName,
		repoPurl: msg.repoPurl,
	};
	tabs.set(id, tab);
	suggestedTabId = id;
	console.log(`[principal-studio] tab ${id} added: ${tourFilePath} (tour, ${mode})`);
	return id;
}

/**
 * Focus or create the tab that renders a session's raw → normalized →
 * accumulated event feed. Dedupes by sessionId. Only opencode and cursor
 * sessions are supported — callers check the agent before invoking (the
 * renderer disables the button for unsupported agents).
 */
function openSessionEventsTab(
	sessionId: string,
	title?: string,
	agent?: string,
): string {
	for (const existing of tabs.values()) {
		if (existing.kind === "session-events" && existing.sessionId === sessionId) {
			suggestedTabId = existing.id;
			console.log(`[principal-studio] session-events tab ${existing.id} focused (already open): ${sessionId}`);
			broadcastTabsChanged(existing.id);
			return existing.id;
		}
	}
	const id = String(nextTabId++);
	tabs.set(id, {
		id,
		kind: "session-events",
		title: `Events — ${title ?? sessionId.slice(0, 12)}`,
		sessionId,
		agent,
	});
	suggestedTabId = id;
	console.log(`[principal-studio] session-events tab ${id} added: ${sessionId}`);
	broadcastTabsChanged(id);
	return id;
}

function openRepoInsightsTab(owner: string, repo: string): string {
	const normalizedOwner = owner.trim();
	const normalizedRepo = repo.trim();
	for (const existing of tabs.values()) {
		if (
			existing.kind === "repo-insights" &&
			existing.owner.toLowerCase() === normalizedOwner.toLowerCase() &&
			existing.repo.toLowerCase() === normalizedRepo.toLowerCase()
		) {
			suggestTab(existing.id);
			broadcastTabsChanged(existing.id);
			return existing.id;
		}
	}
	const requestWindow = currentRequestWindowId;
	const id = String(nextTabId++);
	tabs.set(id, {
		id,
		kind: "repo-insights",
		title: `${normalizedOwner}/${normalizedRepo}`,
		owner: normalizedOwner,
		repo: normalizedRepo,
	});
	placeNewTab(id, requestWindow);
	broadcastTabsChanged(id);
	return id;
}

/**
 * Focus a model's graph tab and open (or retarget) its collapsible live
 * Maintain events panel for an OpenCode session. Replaces the old per-session
 * maintain-events tab.
 */
async function openMaintainLive(opts: {
	sessionId: string;
	graphId: string;
	title?: string;
	agent?: string;
}): Promise<{ ok: boolean; tabId?: string; error?: string }> {
	const tabId = await openSubsystemModelTab(opts.graphId, undefined, {
		live: {
			sessionId: opts.sessionId,
			title: opts.title,
			agent: opts.agent,
		},
	});
	if (!tabId) return { ok: false, error: `unknown graph ${opts.graphId}` };
	broadcastMaintainLivePanelChanged({
		graphId: opts.graphId,
		sessionId: opts.sessionId,
		title: opts.title,
		agent: opts.agent,
	});
	console.log(
		`[principal-studio] maintain live panel opened on graph ${opts.graphId}: ${opts.sessionId}`,
	);
	return { ok: true, tabId };
}

async function openSubsystemModelTab(
	graphId: string,
	trailId?: string,
	focus?: {
		showIssues?: boolean;
		focusIssueCategory?: string;
		live?: { sessionId: string; title?: string; agent?: string };
	},
): Promise<string | null> {
	const requestWindow = currentRequestWindowId;
	// Fast path: already open — no I/O. Broadcast first so the tab switches
	// immediately; stamp last-opened in the background. The detail view owns
	// its Loading / not-found empty states and fills in via getSubsystemModel.
	for (const existing of tabs.values()) {
		if (existing.kind === "subsystem-model" && existing.graphId === graphId) {
			// Keep the deep-link target current: reopening from a trail
			// row selects it; a plain open (row click) clears it.
			existing.focusTrailId = trailId;
			// The issues focus is sticky-on-open only: a reopen that asks for it
			// sets it, a reopen that doesn't clears it so stale focus doesn't
			// linger on a tab the user is revisiting for something else. The
			// view re-reads these when the tab is (re)broadcast.
			existing.showIssues = focus?.showIssues;
			existing.focusIssueCategory = focus?.focusIssueCategory;
			if (focus?.live) {
				existing.liveSessionId = focus.live.sessionId;
				existing.liveTitle = focus.live.title;
				existing.liveAgent = focus.live.agent;
			}
			suggestTab(existing.id);
			console.log(`[principal-studio] subsystem-model tab ${existing.id} focused (already open): ${graphId}`);
			broadcastTabsChanged(existing.id);
			void touchSubsystemModelOpened(graphId).catch(() => {});
			// Refresh a stale label in the background if the graph was
			// renamed since the tab opened (cheap index read, off the click path).
			void listSubsystemModels()
				.then((entries) => {
					const entry = entries.find((e) => e.id === graphId);
					if (entry && existing.title !== entry.title) {
						existing.title = entry.title;
						broadcastTabsChanged(existing.id);
					}
				})
				.catch(() => {});
			return existing.id;
		}
	}
	// Resolve the title from the small index file instead of parsing the full
	// graph record, so a first open doesn't block on graph JSON I/O either.
	let title: string | null = null;
	try {
		title = (await listSubsystemModels()).find((e) => e.id === graphId)?.title ?? null;
	} catch {
		title = null;
	}
	if (title == null) {
		// Stale or missing index entry — fall back to a full read. A null
		// return preserves the unknown-graph contract: no tab is created and
		// callers report the error; the detail view is never mounted.
		const graph = await getSubsystemModel(graphId);
		if (!graph) return null;
		title = graph.title;
	}
	const id = String(nextTabId++);
	tabs.set(id, {
		id,
		kind: "subsystem-model",
		title,
		graphId,
		...(trailId ? { focusTrailId: trailId } : {}),
		...(focus?.showIssues ? { showIssues: true } : {}),
		...(focus?.focusIssueCategory
			? { focusIssueCategory: focus.focusIssueCategory }
			: {}),
		...(focus?.live
			? {
					liveSessionId: focus.live.sessionId,
					liveTitle: focus.live.title,
					liveAgent: focus.live.agent,
				}
			: {}),
	});
	placeNewTab(id, requestWindow);
	console.log(`[principal-studio] subsystem-model tab ${id} added: ${graphId}`);
	broadcastTabsChanged(id);
	// Fire-and-forget: the last-opened stamp (full re-read + record/index
	// rewrites) must not gate tab visibility.
	void touchSubsystemModelOpened(graphId).catch(() => {});
	return id;
}

async function remoteResult<T extends object>(operation: () => Promise<T>) {
	try { return { ok: true as const, ...await operation() }; }
	catch (err) { return { ok: false as const, error: remoteSourceErrorMessage(err) }; }
}

async function openRemoteModelsTab(sourceId: string, key?: string) {
	return remoteResult(async () => {
		remoteModelSources.getSource(sourceId);
		if (!key) {
			ensurePermanentTab(SHARED_SUBSYSTEMS_TAB_ID);
			suggestedTabId = SHARED_SUBSYSTEMS_TAB_ID;
			broadcastTabsChanged(SHARED_SUBSYSTEMS_TAB_ID);
			return { tabId: SHARED_SUBSYSTEMS_TAB_ID };
		}
		const existing = Array.from(tabs.values()).find((tab) =>
			tab.kind === "remote-subsystem-model" && tab.sourceId === sourceId && tab.modelKey === key);
		if (existing) {
			suggestedTabId = existing.id;
			broadcastTabsChanged(existing.id);
			return { tabId: existing.id };
		}
		const model = await remoteModelSources.get(sourceId, key);
		const id = `remote-model-${nextTabId++}`;
		tabs.set(id, { id, kind: "remote-subsystem-model", title: model.document.title, sourceId, modelKey: key });
		suggestedTabId = id;
		broadcastTabsChanged(id);
		return { tabId: id };
	});
}

/**
 * Open a model's C4 projection in its own tab. Fast path focuses an already
 * open C4 tab and retargets its source; otherwise resolves the title from the
 * index (falling back to a full read) and mints the tab.
 */
async function openSubsystemC4Tab(
	graphId: string,
	source?: SubsystemC4Source,
): Promise<string | null> {
	const requestWindow = currentRequestWindowId;
	for (const existing of tabs.values()) {
		if (existing.kind === "subsystem-c4" && existing.graphId === graphId) {
			if (source !== undefined) existing.c4Source = source;
			suggestTab(existing.id);
			console.log(
				`[principal-studio] subsystem-c4 tab ${existing.id} focused (already open): ${graphId}`,
			);
			broadcastTabsChanged(existing.id);
			void touchSubsystemModelOpened(graphId).catch(() => {});
			return existing.id;
		}
	}

	let title: string | null = null;
	try {
		title = (await listSubsystemModels()).find((e) => e.id === graphId)?.title ?? null;
	} catch {
		title = null;
	}
	if (title == null) {
		const graph = await getSubsystemModel(graphId);
		if (!graph) return null;
		title = graph.title;
	}

	const id = String(nextTabId++);
	tabs.set(id, {
		id,
		kind: "subsystem-c4",
		title: `C4 · ${title}`,
		graphId,
		...(source ? { c4Source: source } : {}),
	});
	placeNewTab(id, requestWindow);
	console.log(`[principal-studio] subsystem-c4 tab ${id} added: ${graphId}`);
	broadcastTabsChanged(id);
	void touchSubsystemModelOpened(graphId).catch(() => {});
	return id;
}

/**
 * Open an authored C4 sketch in its own tab. A sketch can exist without a
 * model; `modelId` optionally pins the model to ground it against.
 */
/** Open (or focus) the agent-walkthrough tab for a model. */
async function openAgentWalkthroughTab(graphId: string): Promise<string | null> {
	const requestWindow = currentRequestWindowId;
	for (const existing of tabs.values()) {
		if (existing.kind === "agent-walkthrough" && existing.graphId === graphId) {
			suggestTab(existing.id);
			broadcastTabsChanged(existing.id);
			return existing.id;
		}
	}
	const graph = await getSubsystemModel(graphId);
	if (!graph) return null;
	const id = String(nextTabId++);
	tabs.set(id, {
		id,
		kind: "agent-walkthrough",
		title: `Agent walkthrough · ${graph.title}`,
		graphId,
	});
	placeNewTab(id, requestWindow);
	console.log(`[principal-studio] agent-walkthrough tab ${id} added: ${graphId}`);
	broadcastTabsChanged(id);
	return id;
}

async function openC4SketchTab(sketchId: string): Promise<string | null> {
	const requestWindow = currentRequestWindowId;
	for (const existing of tabs.values()) {
		if (existing.kind === "c4-sketch" && existing.sketchId === sketchId) {
			suggestTab(existing.id);
			broadcastTabsChanged(existing.id);
			return existing.id;
		}
	}

	const sketch = await getC4Sketch(sketchId);
	if (!sketch) return null;
	const id = String(nextTabId++);
	tabs.set(id, {
		id,
		kind: "c4-sketch",
		title: `C4 sketch · ${sketch.title}`,
		sketchId,
	});
	placeNewTab(id, requestWindow);
	console.log(`[principal-studio] c4-sketch tab ${id} added: ${sketchId}`);
	broadcastTabsChanged(id);
	return id;
}

/**
 * Open a merged-PR feed scoped to a sketch's repoKeys. The sketch is the
 * grouping: editing its repoKeys re-scopes this tab on the renderer side.
 */
async function openDeploymentPullRequestsTab(sketchId: string): Promise<string | null> {
	const requestWindow = currentRequestWindowId;
	for (const existing of tabs.values()) {
		if (existing.kind === "deployment-prs" && existing.sketchId === sketchId) {
			suggestTab(existing.id);
			broadcastTabsChanged(existing.id);
			return existing.id;
		}
	}

	const sketch = await getC4Sketch(sketchId);
	if (!sketch) return null;
	const id = String(nextTabId++);
	tabs.set(id, {
		id,
		kind: "deployment-prs",
		title: `Deployment PRs · ${sketch.title}`,
		sketchId,
	});
	placeNewTab(id, requestWindow);
	console.log(`[principal-studio] deployment-prs tab ${id} added: ${sketchId}`);
	broadcastTabsChanged(id);
	return id;
}

async function openPackageGraphTab(packageGraphId: string): Promise<string | null> {
	const requestWindow = currentRequestWindowId;
	for (const existing of tabs.values()) {
		if (existing.kind === "package-graph" && existing.packageGraphId === packageGraphId) {
			suggestTab(existing.id);
			broadcastTabsChanged(existing.id);
			return existing.id;
		}
	}

	const graph = await getPackageGraph(packageGraphId);
	if (!graph) return null;
	const id = String(nextTabId++);
	tabs.set(id, {
		id,
		kind: "package-graph",
		title: `Packages · ${graph.title}`,
		packageGraphId,
	});
	placeNewTab(id, requestWindow);
	console.log(`[principal-studio] package-graph tab ${id} added: ${packageGraphId}`);
	broadcastTabsChanged(id);
	return id;
}

/** Delete a package graph and close any tab rendering it. */
async function deletePackageGraphAndCloseTabs(
	packageGraphId: string,
): Promise<{ ok: boolean; error?: string }> {
	for (const tab of Array.from(tabs.values())) {
		if (tab.kind === "package-graph" && tab.packageGraphId === packageGraphId) {
			closeTabById(tab.id);
		}
	}
	const deleted = await deletePackageGraph(packageGraphId);
	return deleted
		? { ok: true }
		: { ok: false, error: `unknown package graph: ${packageGraphId}` };
}

/** Delete a sketch and close any tab rendering it. */
async function deleteC4SketchAndCloseTabs(
	sketchId: string,
): Promise<{ ok: boolean; error?: string }> {
	for (const tab of Array.from(tabs.values())) {
		if (
			(tab.kind === "c4-sketch" || tab.kind === "deployment-prs") &&
			tab.sketchId === sketchId
		) {
			closeTabById(tab.id);
		}
	}
	const deleted = await deleteC4Sketch(sketchId);
	return deleted ? { ok: true } : { ok: false, error: `unknown sketch: ${sketchId}` };
}

/**
 * Open an agent-authored showcase: a Subsystems-like tab scoped to an explicit,
 * ordered set of stored model ids and stripped of the filter header. Unknown
 * ids are dropped; returns null when none survive so callers report the error.
 */
async function openSubsystemShowcaseTab(opts: {
	title?: string;
	ids: string[];
}): Promise<string | null> {
	const known = new Set((await listSubsystemModels()).map((e) => e.id));
	const seen = new Set<string>();
	const ids: string[] = [];
	for (const id of opts.ids) {
		if (!known.has(id) || seen.has(id)) continue;
		seen.add(id);
		ids.push(id);
	}
	if (ids.length === 0) return null;
	const title =
		opts.title?.trim() || `Subsystem showcase (${ids.length})`;
	const id = String(nextTabId++);
	tabs.set(id, { id, kind: "subsystem-showcase", title, showcaseIds: ids });
	suggestedTabId = id;
	console.log(`[principal-studio] subsystem-showcase tab ${id} added: ${ids.length} model(s)`);
	broadcastTabsChanged(id);
	return id;
}

/** Shared by the renderer RPC and the agent HTTP route: delete a graph and
 *  close any tab rendering it so the view can't linger on a missing record. */
async function deleteGraphAndCloseTabs(graphId: string): Promise<{ ok: boolean; error?: string }> {
	for (const tab of Array.from(tabs.values())) {
		if (
			(tab.kind === "subsystem-model" || tab.kind === "subsystem-c4") &&
			tab.graphId === graphId
		) {
			closeTabById(tab.id);
		}
	}
	const deleted = await deleteSubsystemModel(graphId);
	if (deleted) {
		await deleteSubsystemModelAudit(graphId);
		await deleteSubsystemModelProposals(graphId);
		await deleteSubsystemModelRuns(graphId);
		return { ok: true };
	}
	return { ok: false, error: `unknown graph: ${graphId}` };
}

/**
 * Distinct GitHub repos referenced by a model's components, derived from their
 * purls. The model stores no `repo` field — purls are the single source of
 * truth, so this is computed per listing.
 */
function githubReposFromComponents(
	components: ReadonlyArray<{ purl?: string }>,
): Array<{ owner: string; name: string }> {
	const byKey = new Map<string, { owner: string; name: string }>();
	for (const c of components) {
		const match = /^pkg:github\/([^/]+)\/([^/#?]+)/.exec((c.purl ?? "").trim());
		if (!match) continue;
		const owner = match[1]!;
		const name = match[2]!;
		const key = `${owner}/${name}`.toLowerCase();
		if (!byKey.has(key)) byKey.set(key, { owner, name });
	}
	return [...byKey.values()];
}

/**
 * Deduped component file anchors for the Subsystems tab file panel.
 * Components sharing a file (multiple symbols per module) collapse to one
 * entry carrying each component's id/name/construct; file-less components
 * (external / custom_entity) are skipped.
 */
function subsystemFilesFromComponents(
	components: ReadonlyArray<{
		alias: string;
		name: string;
		construct: string;
		file?: string;
		purl?: string;
		declarationSpan?: { startLine?: number };
	}>,
): Array<{
	file: string;
	purl?: string;
	components: Array<{
		alias: string;
		name: string;
		construct: string;
		startLine?: number;
	}>;
}> {
	const byKey = new Map<
		string,
		{
			file: string;
			purl?: string;
			components: Array<{
				alias: string;
				name: string;
				construct: string;
				startLine?: number;
			}>;
		}
	>();
	for (const c of components) {
		if (!c.file) continue;
		const key = `${c.purl ?? ""}\0${c.file}`;
		let entry = byKey.get(key);
		if (!entry) {
			entry = { file: c.file, purl: c.purl, components: [] };
			byKey.set(key, entry);
		}
		if (!entry.components.some((m) => m.alias === c.alias)) {
			entry.components.push({
				alias: c.alias,
				name: c.name,
				construct: c.construct,
				startLine: c.declarationSpan?.startLine,
			});
		}
	}
	return [...byKey.values()];
}

/**
 * Per-trail step sites for the Subsystems tab file → trail expansion. Step
 * `file`s are repo-root-relative (same form as component `file`) and repo
 * attribution is the step's own `purl`, which is required — there is nothing to
 * infer from the endpoint components, so they are not consulted.
 */
function subsystemTrailsFromModel(
	trails?: ReadonlyArray<{
		id: string;
		title: string;
		steps?: ReadonlyArray<{
			file: string;
			span?: { startLine: number };
			from: string;
			to: string;
			purl?: string;
		}>;
	}>,
): Array<{
	id: string;
	title: string;
	stepCount: number;
	files: Array<{ file: string; purl?: string; lines?: number[] }>;
	steps: Array<{ file: string; purl?: string; line?: number }>;
}> {
	const out: Array<{
		id: string;
		title: string;
		stepCount: number;
		files: Array<{ file: string; purl?: string; lines?: number[] }>;
		steps: Array<{ file: string; purl?: string; line?: number }>;
	}> = [];
	for (const w of trails ?? []) {
		const steps = w.steps ?? [];
		const files: Array<{ file: string; purl?: string; lines?: number[] }> = [];
		const byKey = new Map<string, (typeof files)[number]>();
		const stepSites: Array<{ file: string; purl?: string; line?: number }> = [];
		for (const s of steps) {
			if (!s.file) continue;
			// A step names its own site purl — `purl` is required on a trail step,
			// so there is nothing to infer. An unauthored step (hand-written file,
			// or a record predating the requirement) falls through with no purl and
			// is still listed by file.
			const purl = s.purl;
			const key = `${purl ?? ""}\0${s.file}`;
			let entry = byKey.get(key);
			if (!entry) {
				entry = { file: s.file, purl, lines: [] };
				byKey.set(key, entry);
				files.push(entry);
			}
			const line = s.span?.startLine;
			if (Number.isFinite(line) && (line as number) > 0 && !entry.lines!.includes(line as number)) {
				entry.lines!.push(line as number);
			}
			stepSites.push({
				file: s.file,
				purl,
				line: Number.isFinite(line) && (line as number) > 0 ? (line as number) : undefined,
			});
		}
		for (const f of files) f.lines!.sort((a, b) => a - b);
		out.push({
			id: w.id,
			title: w.title,
			stepCount: steps.length,
			files,
			steps: stepSites,
		});
	}
	return out;
}


// ---------------------------------------------------------------------------
// RPC schema + handlers
// ---------------------------------------------------------------------------

// The request/message schemas + all payload types (TabSummary, TabFullState,
// SessionSummary, SessionGroup, SessionEventRow, RepoInfo, LibraryEntry,
// UserIdentity, ViewerMode) live in src/shared/contract.ts — the
// single cross-process contract both this host and the renderer import.
type StudioRPC = {
	bun: RPCSchema<{
		requests: StudioRequests;
		messages: StudioMessages;
	}>;
	webview: RPCSchema<{
		requests: Record<string, never>;
		messages: Record<string, never>;
	}>;
};

function getTab(id: string): TabState | null {
	return tabs.get(id) ?? null;
}

async function readFileLocal(tab: TourTabState, path: string): Promise<{ ok: boolean; content?: string; error?: string }> {
	try {
		const absolute = resolveSandboxed(tab.repoRoot, path);
		const content = await fs.readFile(absolute, "utf8");
		return { ok: true, content };
	} catch (err) {
		return { ok: false, error: (err as Error).message };
	}
}

/**
 * Permanent, non-tour tabs (library, agent sessions, subsystems).
 * They carry no tour payload and don't serve files or notes; several RPC
 * handlers use this to reject calls aimed at tour-only state.
 */
function isStaticTab(
	tab: TabState,
): tab is
	| LibraryTabState
	| AgentSessionsTabState
	| MaintenanceSessionsTabState
	| SubsystemsTabState
	| SharedSubsystemsTabState
	| ConstructsTabState
	| MaintenanceTabState
	| GraphifyTabState
	| PackageLayersTabState
	| OpencodeV2TabState
	| MergedPullRequestsTabState
	| RecentCommitsTabState {
	return (
		tab.kind === "library" ||
		tab.kind === "agent-sessions" ||
		tab.kind === "maintenance-sessions" ||
		tab.kind === "subsystems" ||
		tab.kind === "shared-subsystems" ||
		tab.kind === "constructs" ||
		tab.kind === "maintenance" ||
		tab.kind === "graphify" ||
		tab.kind === "package-layers" ||
		tab.kind === "opencode-v2" ||
		tab.kind === "merged-pull-requests" ||
		tab.kind === "recent-commits"
	);
}

/** Narrows to tour tabs — the only tabs that carry a tour payload. */
function isTourTab(tab: TabState): tab is TourTabState {
	return tab.kind === "tour";
}

function summarize(tab: TabState): TabSummary {
	if (tab.kind === "remote-subsystem-model") {
		return { id: tab.id, kind: tab.kind, title: tab.title };
	}
	if (tab.kind === "repo-insights") {
		return { id: tab.id, kind: tab.kind, title: tab.title };
	}
	if (tab.kind === "session-events") {
		return { id: tab.id, kind: "session-events", title: tab.title };
	}
	if (tab.kind === "subsystem-model") {
		return {
			id: tab.id,
			kind: "subsystem-model",
			title: tab.title,
			path: subsystemModelFilePath(tab.graphId),
		};
	}
	if (tab.kind === "subsystem-c4") {
		return {
			id: tab.id,
			kind: "subsystem-c4",
			title: tab.title,
			path: subsystemModelFilePath(tab.graphId),
		};
	}
	if (tab.kind === "agent-walkthrough") {
		return { id: tab.id, kind: "agent-walkthrough", title: tab.title };
	}
	if (tab.kind === "c4-sketch") {
		return { id: tab.id, kind: "c4-sketch", title: tab.title };
	}
	if (tab.kind === "package-graph") {
		return { id: tab.id, kind: "package-graph", title: tab.title };
	}
	if (tab.kind === "deployment-prs") {
		return { id: tab.id, kind: "deployment-prs", title: tab.title };
	}
	if (tab.kind === "subsystem-showcase") {
		return { id: tab.id, kind: "subsystem-showcase", title: tab.title };
	}
	if (isStaticTab(tab)) {
		return { id: tab.id, kind: tab.kind, title: tab.title };
	}
	return {
		id: tab.id,
		kind: "tour",
		title: tab.title,
		mode: tab.mode,

	};
}

function fullState(tab: TabState): TabFullState {
	if (tab.kind === "remote-subsystem-model") {
		return { ok: true, id: tab.id, kind: tab.kind, title: tab.title, sourceId: tab.sourceId, modelKey: tab.modelKey };
	}
	if (tab.kind === "repo-insights") {
		return {
			ok: true,
			id: tab.id,
			kind: tab.kind,
			title: tab.title,
			repoOwner: tab.owner,
			repoName: tab.repo,
		};
	}
	if (tab.kind === "session-events") {
		return {
			ok: true,
			id: tab.id,
			kind: "session-events",
			title: tab.title,
			sessionId: tab.sessionId,
		};
	}
	if (tab.kind === "subsystem-model") {
		return {
			ok: true,
			id: tab.id,
			kind: "subsystem-model",
			title: tab.title,
			graphId: tab.graphId,
			focusTrailId: tab.focusTrailId,
			showIssues: tab.showIssues,
			focusIssueCategory: tab.focusIssueCategory,
			liveSessionId: tab.liveSessionId,
			liveTitle: tab.liveTitle,
			liveAgent: tab.liveAgent,
		};
	}
	if (tab.kind === "subsystem-c4") {
		return {
			ok: true,
			id: tab.id,
			kind: "subsystem-c4",
			title: tab.title,
			graphId: tab.graphId,
			c4Source: tab.c4Source,
		};
	}
	if (tab.kind === "agent-walkthrough") {
		return {
			ok: true,
			id: tab.id,
			kind: "agent-walkthrough",
			title: tab.title,
			graphId: tab.graphId,
		};
	}
	if (tab.kind === "c4-sketch") {
		return {
			ok: true,
			id: tab.id,
			kind: "c4-sketch",
			title: tab.title,
			sketchId: tab.sketchId,
		};
	}
	if (tab.kind === "package-graph") {
		return {
			ok: true,
			id: tab.id,
			kind: "package-graph",
			title: tab.title,
			packageGraphId: tab.packageGraphId,
		};
	}
	if (tab.kind === "deployment-prs") {
		return {
			ok: true,
			id: tab.id,
			kind: "deployment-prs",
			title: tab.title,
			sketchId: tab.sketchId,
		};
	}
	if (tab.kind === "subsystem-showcase") {
		return {
			ok: true,
			id: tab.id,
			kind: "subsystem-showcase",
			title: tab.title,
			showcaseIds: tab.showcaseIds,
		};
	}
	if (isStaticTab(tab)) {
		return { ok: true, id: tab.id, kind: tab.kind, title: tab.title };
	}
	if (!tab.loaded.ok) {
		return {
			ok: false,
			error: tab.loaded.error,
			id: tab.id,
			kind: "tour",
			title: tab.title,
			mode: tab.mode,

			repoRoot: tab.repoRoot,
			tourFilePath: tab.tourFilePath,
		};
	}
	// Resolve repo identity the same way the library listing does: prefer an
	// explicit owner/name carried by the open message,
	// otherwise recover it from the working tree's git origin. This is what lets
	// the tab header show `owner/name` (+ GitHub link) for local tours instead
	// of `local / <path>`.
	const identity =
		tab.repoOwner && tab.repoName
			? { owner: tab.repoOwner, repo: tab.repoName }
			: resolveLocalRepoIdentity(tab.repoRoot);
	return {
		ok: true,
		id: tab.id,
		kind: "tour",
		title: tab.title,
		mode: tab.mode,

		repoRoot: tab.repoRoot,
		tourFilePath: tab.tourFilePath,
		payload: tab.loaded.payload,
		owner: identity.owner,
		repo: identity.repo,
	};
}

/** Handler-map type derived from the RPC contract — restores the contextual
 *  typing the handlers lost when the object was hoisted out of defineRPC. */
type RequestHandlers = {
	[K in keyof StudioRequests]: (
		params: StudioRequests[K]["params"],
	) => StudioRequests[K]["response"] | Promise<StudioRequests[K]["response"]>;
};

/** The resident store's value — the trimmed events plus the metadata the RPC
 *  responses carry, so a memory hit needs no extra reads. */
interface ResidentSession {
	events: SessionEventRow[];
	repoRoot?: string;
	repos: RepoInfo[];
	session: { slug: string; title: string; agent?: string };
}

/**
 * Build the recent-session index: opencode sqlite (window-filtered, with
 * parent/child grouping) plus durable-transcript agents (cline/pi/grok/codex).
 * Shared by the listSessions RPC and the warm-up worker.
 */

const requests: RequestHandlers = {
			listTabs: () => listTabsFor(null),
			getTab: ({ id }) => {
				const tab = getTab(id);
				if (!tab) {
					return {
						ok: false,
						error: `unknown tab: ${id}`,
						id,
						kind: "tour",
						title: "",
					};
				}
				return fullState(tab);
			},
			setActiveTab: ({ id }) => setActiveTabFor(null, id),
			closeTab: ({ id }) => closeTabById(id),
			detachTab: ({ id, dropPoint }) => detachTab(id, null, dropPoint),
			attachTab: ({ id }) => attachTab(id),
			readSubsystemFile: async ({ purl, file }) => {
				const root = resolveRepoRootForComponent(purl);
				if (!root) return { ok: false, error: "no local checkout for this repo" };
				try {
					const absolute = resolveSandboxed(root, file);
					const content = await fs.readFile(absolute, "utf8");
					return { ok: true, content };
				} catch (err) {
					return { ok: false, error: (err as Error).message };
				}
			},
			readSubsystemSpan: async ({ purl, file, startLine, endLine, contentHash }) =>
				readSubsystemSpan({ purl, file, startLine, endLine, contentHash }),
			assessConstructComplexity: async (input) =>
				assessConstructComplexity(input, {
					settings: viewerSettings,
				}),
		readFile: async ({ tabId, path, repo }) => {
			const tab = getTab(tabId);
			if (!tab) return { ok: false, error: `unknown tab: ${tabId}` };
			if (tab.kind === "subsystem-model") {
				// Preferred: the caller names the repo (step `purl` or repo
				// key) — resolve the checkout straight from Alexandria and
				// serve sandboxed, with no component lookup involved.
				if (repo) {
					const root = resolveRepoRootForComponent(repo);
					if (!root) return { ok: false, error: "graph has no local root for this file" };
					try {
						const absolute = resolveSandboxed(root, path);
						const content = await fs.readFile(absolute, "utf8");
						return { ok: true, content };
					} catch {
						return { ok: false, error: `file not found in graph repos: ${path}` };
					}
				}
				// Legacy bare-path reads: prefer the owning component's
				// checkout, else fall back to the graph's other referenced
				// checkouts (seam files with no exported symbol to anchor).
				// Every candidate stays inside resolveSandboxed.
				const graph = await getSubsystemModel(tab.graphId);
				const component = graph?.components.find((c) => c.file === path);
				const roots: string[] = [];
				const pushRoot = (purl: string | undefined) => {
					const root = purl
						? resolveRepoRootForComponent(purl)
						: undefined;
					if (root && !roots.includes(root)) roots.push(root);
				};
				pushRoot(component?.purl);
				for (const c of graph?.components ?? []) pushRoot(c.purl);
				if (roots.length === 0) return { ok: false, error: "graph has no local root for this file" };
				for (const root of roots) {
					try {
						const absolute = resolveSandboxed(root, path);
						const content = await fs.readFile(absolute, "utf8");
						return { ok: true, content };
					} catch {
						/* not under this root — try the next referenced checkout */
					}
				}
				return { ok: false, error: `file not found in graph repos: ${path}` };
			}
				if (!isTourTab(tab)) {
					return { ok: false, error: `${tab.kind} tab does not serve files` };
				}
				return readFileLocal(tab, path);
			},
			getFileTree: async ({ tabId, path }) => {
				const walkPath = path ?? null;
				if (!walkPath) {
					const tab = getTab(tabId);
					if (!tab || !isTourTab(tab)) return { files: [] };
					return { files: await listRepoFiles(tab.repoRoot) };
				}
				return { files: await listRepoFiles(walkPath) };
			},
			getRepoFileTree: async ({ purl }) => {
				const root = resolveRepoRootForComponent(purl);
				if (!root) {
					return { files: [], error: "no local checkout for this repo" };
				}
				try {
					return { files: await listRepoFiles(root), repoRoot: root };
				} catch (err) {
					return { files: [], error: (err as Error).message };
				}
			},
			listTours: async () => {
				const entries = (await walkTours()).sort(
					(a, b) => b.mtimeMs - a.mtimeMs,
				);
				return { entries };
			},
			listSessions: async ({ days }) => buildSessionIndex({ days }),
			listMaintainSessions: async ({ days, limit }) =>
				listMaintainSessions({ days, limit }),
			listSubsystemModelRuns: async ({ graphId, days, limit }) => ({
				ok: true as const,
				runs: await listSubsystemModelRuns({ graphId, days, limit }),
			}),

			openExternal: ({ url }) => {
				if (url.startsWith("debug:")) {
					console.log("[scroll-debug] " + url.slice(6));
					return { ok: true };
				}
				// Hand-off to the OS shell. The webview never navigates externally —
				// we always route through this so https links open in the user's
				// browser rather than replacing the viewer's view stack.
				const ok = Utils.openExternal(url);
				return { ok };
			},
			writeClipboard: ({ text }) => {
				// The webview's navigator.clipboard requires the click's transient
				// activation, which is gone once we await the brief RPC first. Write
				// from the host instead (macOS-only app).
				try {
					const proc = Bun.spawnSync({
						cmd: ["pbcopy"],
						stdin: Buffer.from(text),
						stdout: "pipe",
						stderr: "pipe",
					});
					if (proc.exitCode === 0) return { ok: true };
					return {
						ok: false,
						error:
							proc.stderr.toString().trim() || `pbcopy exited ${proc.exitCode}`,
					};
				} catch (err) {
					return { ok: false, error: (err as Error).message };
				}
			},
			openFile: ({ purl }) => {
				const parsed = parsePurl(purl);
				const owner = parsed?.namespace;
				const name = parsed?.name;
				const subpath = parsed?.subpath;
				if (!owner || !name || !subpath) {
					return {
						ok: false,
						error: "expected pkg:<type>/<owner>/<name>#<path>",
					};
				}
				const rel = safeSubpath(subpath);
				if (rel === null) {
					return { ok: false, error: "unsafe file path in purl" };
				}
				// Prefer the Alexandria registry: if owner/name maps to a local
				// clone on disk, open the file there.
				const root = resolveRepoRootFromAlexandria(owner, name);
				if (root) {
					const abs = join(root, rel);
					if (existsSync(abs)) {
						Utils.openExternal(`file://${abs}`);
						return { ok: true };
					}
				}
				// Fallback: open on GitHub (default branch "main"; a 404 shows
				// GitHub's own navigate-to-default-branch affordance).
				const url = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/blob/main/${rel
					.split("/")
					.map(encodeURIComponent)
					.join("/")}`;
				Utils.openExternal(url);
				return { ok: true };
			},
			getUserIdentity: async () => {
				// Source repoRoot from a tour tab (the suggested/active one first,
				// else any) for the git fallback. The gh-CLI path needs neither.
				const active = getTab(suggestedTabId);
				const tourTab =
					active && active.kind === "tour"
						? active
						: (Array.from(tabs.values()).find(
								(t): t is TourTabState => t.kind === "tour",
						  ) ?? null);
				return resolveUserIdentity(tourTab?.repoRoot);
			},
			getSettings: () => viewerSettings,
			setSettings: ({ settings }) => ({ ok: true, settings: applySettingsPatch(settings) }),
			getRegularAuditStatus: () => regularAuditScheduler.getStatus(),
			getOpencodeServerStatus: async () => probeOpencodeServer(),
			getRepoMonitorStatus: async () => getRepoMonitorStatus(),
			startRepoMonitor: async () => startRepoMonitor(),
			restartRepoMonitor: async () => restartRepoMonitor(),
			rebuildRepoMonitorRepo: async ({ path }) => rebuildRepoMonitorRepo(path),
			fastForwardRepo: async ({ purl }) => {
				const root = resolveRepoRootForComponent(purl);
				if (!root) {
					return { ok: false, error: "no local checkout for this repo" };
				}
				try {
					const result = await fastForwardRepoMonitorRepo(root);
					return { ...result, repoRoot: root };
				} catch (err) {
					return { ok: false, repoRoot: root, error: (err as Error).message };
				}
			},
			getServerSessions: async () => listRecentServerSessions(),
			setServerEventWatch: async ({ active }) => {
				setServerEventWatch(active, active ? broadcastServerEvents : undefined);
				return { ok: true };
			},
			openTourFromCache: async ({ file, repoRoot }) => {
				try {
					// Tours are always local-mode: they render against a working tree,
					// never a marker-derived remote file set. The host resolves the
					// tour's repo from Alexandria when the caller has no repoRoot.
					const msg: LoadTourMessage = {
						kind: "LOAD_TOUR",
						tourFile: file,
						mode: "local",
					};
					if (repoRoot) msg.repoRoot = repoRoot;
					const tabId = addTabFromMessage(msg);
					broadcastTabsChanged(tabId);
					try {
						browserWindow.focus();
					} catch {
						// non-fatal
					}
					return { ok: true, tabId };
				} catch (err) {
					return { ok: false, error: (err as Error).message };
				}
			},
			getSessionEvents: async ({ sessionId, includeRaw, offset, limit, useCache }) => {
				// A live refresh (`useCache: false`) no longer re-processes on
				// this host's event loop: serve the current cache for the
				// immediate response and kick the warm-up worker to re-process
				// off-loop. When it finishes, `sessionsUpdated` tells the
				// renderer to re-fetch the fresh cache. Falls back to inline
				// processing if no worker is running.
				const wantLive = useCache === false && !includeRaw;
				let built = await buildSessionEvents(sessionId, {
					includeRaw,
					useCache: wantLive ? true : useCache,
				});
				if (built.ok && wantLive && !refreshInWorker([sessionId])) {
					const live = await processSessionEvents(sessionId, {
						includeRaw: false,
						useCache: false,
					});
					if (live.ok) built = live;
				}
				if (!built.ok) return { ok: false, error: built.error };
				const total = built.events.length;
				const start = Math.max(0, offset ?? 0);
				const end = limit !== undefined ? Math.min(total, start + limit) : total;
				return {
					ok: true,
					events: built.events.slice(start, end),
					total,
					hasMore: end < total,
					repoRoot: built.repoRoot,
					repos: built.repos,
					session: built.session,
				};
			},

			getAgentSessionsOverview: async ({ days, scope }) => {
				try {
					const processSummaries = async (
						sessions: SessionSummary[],
					): Promise<
						Array<{
							id: string;
							agent: string;
							session: { slug: string; title: string; agent?: string };
							repoRoot?: string;
							repos: RepoInfo[];
							events: SessionEventRow[];
						}>
					> => {
						const processed: Array<{
							id: string;
							agent: string;
							session: { slug: string; title: string; agent?: string };
							repoRoot?: string;
							repos: RepoInfo[];
							events: SessionEventRow[];
						}> = [];
						for (const s of sessions) {
							const res = await buildSessionEvents(s.id, {
								includeRaw: false,
								useCache: true,
							});
							if (res.ok) {
								processed.push({
									id: s.id,
									agent: res.session.agent ?? s.agent ?? "opencode",
									session: res.session,
									repoRoot: res.repoRoot,
									repos: res.repos,
									events: res.events,
								});
							}
						}
						return processed;
					};

					if (scope === "maintain") {
						const index = await listMaintainSessions({ days });
						return {
							ok: true,
							groups: [],
							standalone: index.sessions,
							hasMore: index.hasMore,
							processed: await processSummaries(index.sessions),
						};
					}

					const index = await buildSessionIndex({ days });
					const sessions: SessionSummary[] = [];
					for (const g of index.groups) sessions.push(g.parent);
					sessions.push(...index.standalone);
					return {
						ok: true,
						groups: index.groups,
						standalone: index.standalone,
						hasMore: index.hasMore,
						processed: await processSummaries(sessions),
					};
				} catch (err) {
					return {
						ok: false,
						error: (err as Error).message,
						groups: [],
						standalone: [],
						processed: [],
					};
				}
			},

			listRemoteModelSources: async () =>
				remoteResult(async () => ({ sources: remoteModelSources.list().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) })),
			configureRemoteModelSource: async ({ input }) => {
				const result = await remoteResult(() => remoteModelSources.configure(input));
				if (result.ok) {
					const previousSuggestion = suggestedTabId;
					syncPermanentTabs(viewerSettings);
					broadcastTabsChanged(suggestedTabId !== previousSuggestion ? suggestedTabId : undefined);
				}
				return result;
			},
			listRemoteModels: async ({ sourceId, cursor }) =>
				remoteResult(async () => ({ page: await remoteModelSources.browse(sourceId, cursor) })),
			getRemoteModel: async ({ sourceId, key }) =>
				remoteResult(async () => ({ model: await remoteModelSources.get(sourceId, key) })),
			openRemoteModel: ({ sourceId, key }) => openRemoteModelsTab(sourceId, key),
			getSubsystemModel: async ({ graphId }) => {
				const graph = await getSubsystemModel(graphId);
				if (!graph) return { ok: false, error: `unknown graph: ${graphId}` };
				// Overlay accepted signature augmentations for display only —
				// never written back to the stored model.
				const components = await attachSignatureAugmentations(graph.components);
				return { ok: true, graph: { ...graph, components } };
			},
			getSubsystemModelPath: async ({ graphId }) => {
				const graph = await getSubsystemModel(graphId);
				if (!graph) return { ok: false, error: `unknown graph: ${graphId}` };
				return { ok: true, path: subsystemModelFilePath(graphId) };
			},
			updateSubsystemModel: async ({ graphId, patch }) => {
				const updated = await updateSubsystemModel(graphId, patch);
				if (!updated) return { ok: false, error: `unknown graph: ${graphId}` };
				return { ok: true, graph: updated };
			},
			linkSubsystemModelPullRequests: async ({ graphId, pullRequests, mode }) => {
				const updated = await linkSubsystemModelPullRequests(graphId, pullRequests, { mode });
				if (!updated) return { ok: false, error: `unknown graph: ${graphId}` };
				return { ok: true, graph: updated };
			},
			getComposedSubsystemModel: async ({ repoKey, modelIds }) => {
				const entries = await listSubsystemModels();
				// A showcase tab passes its id set; without one, compose every
				// model touching the repo (the permanent Subsystems tab).
				const scope = modelIds ? new Set(modelIds) : null;
				const models: MergeInputModel[] = [];
				for (const e of entries) {
					if (scope && !scope.has(e.id)) continue;
					const full = await getSubsystemModel(e.id);
					if (!full) continue;
					const touches = (full.components ?? []).some(
						(c) => (purlRepoKey(c.purl) ?? "__no-repo__") === repoKey,
					);
					if (touches) models.push({ 
						id: e.id, 
						document: full,
						verifiedAtCommits: full.verifiedAtCommits,
					});
				}
				const merged = mergeSubsystemModels(models);
				// Overlay accepted signature augmentations for display only.
				const components = await attachSignatureAugmentations(
					merged.document.components,
				);
				return {
					ok: true as const,
					document: { ...merged.document, components },
					sidecar: merged.sidecar,
					modelIds: models.map((m) => m.id),
				};
			},
			listSubsystemModels: async () =>
				withStudioSpan(
					"studio.rpc.list_subsystem_models",
					{
						kind: SpanKind.SERVER,
						attributes: {
							"rpc.system": "electrobun",
							"rpc.method": "listSubsystemModels",
							"studio.tab.kind": "subsystems",
						},
					},
					async (span) => {
						const entries = await listSubsystemModels();
						const graphs = await Promise.all(
							entries.map(async (e) => {
								const full = await getSubsystemModel(e.id);
								const graphify = full
									? await assessSubsystemGraphifyReadiness(full, graphifyBuildingPurls)
									: undefined;
										let lastAudit:
									| {
											checkedAt: string;
											needsUpdate: boolean;
											issueCount: number;
											verdict: "fully_verified" | "partially_verified" | "issues";
											stale: boolean;
											verification?: SubsystemModelVerification;
									  }
									| undefined;
								if (full) {
									const fingerprint = await buildAuditFingerprint({
										updatedAt: full.updatedAt,
										components: full.components,
										graphify,
									});
									const summary = await getSubsystemModelAuditListSummary(
										e.id,
										fingerprint,
										{ hasTrails: (full.trails?.length ?? 0) > 0 },
									);
									if (summary) {
										lastAudit = {
											checkedAt: summary.checkedAt,
											needsUpdate: summary.needsUpdate,
											issueCount: summary.issueCount,
											verdict: summary.verdict,
											stale: summary.stale,
											verification: summary.verification,
										};
									}
								}
								const pendingCount = await pendingProposalCount(e.id);
								return {
									id: e.id,
									title: e.title,
									description: e.description,
									notes: full?.notes,
									componentCount: e.componentCount,
									edgeCount: e.edgeCount,
									createdAt: e.createdAt,
									updatedAt: e.updatedAt,
									lastOpenedAt: e.lastOpenedAt,
								repos: full
									? githubReposFromComponents(full.components)
									: undefined,
							files: full
								? subsystemFilesFromComponents(full.components)
								: undefined,
							trails: full
								? subsystemTrailsFromModel(full.trails)
								: undefined,
								path: subsystemModelFilePath(e.id),
									gist: e.gist ?? full?.gist,
									pullRequests: e.pullRequests ?? full?.pullRequests,
									graphify,
									lastAudit,
									createdAtCommits: full?.createdAtCommits,
									verifiedAtCommits: full?.verifiedAtCommits,
									purlFreshness:
										full && (full.createdAtCommits || full.verifiedAtCommits)
											? await purlCommitFreshness(full, full.components)
											: undefined,
									pendingProposalCount: pendingCount > 0 ? pendingCount : undefined,
								};
							}),
						);
						span.setAttribute("studio.model.count", graphs.length);
						span.setAttribute(
							"studio.model.component_count",
							graphs.reduce((total, graph) => total + graph.componentCount, 0),
						);
						return { graphs };
					},
				),
			listPullRequestModelLinks: async () => {
				// Index-only: the merge tab polls this while open, so it must not
				// pay the per-model graphify/audit/freshness cost of
				// listSubsystemModels.
				const entries = await listSubsystemModels();
				const links = entries.flatMap((entry) =>
					(entry.pullRequests ?? []).map((pullRequest) => ({
						pullRequest,
						modelId: entry.id,
						modelTitle: entry.title,
						modelUpdatedAt: entry.updatedAt,
					})),
				);
				return { links };
			},
			searchConstructRepositories: async ({ query }) => {
				try {
					return { ok: true, repos: searchConstructRepositories(query) };
				} catch {
					return { ok: false, error: "Could not search the Alexandria registry.", repos: [] };
				}
			},
			listConstructInventory: async () => {
				try {
					return { ok: true, repos: await listConstructRepositories() };
				} catch {
					return { ok: false, error: "Could not load the graph construct inventory.", repos: [] };
				}
			},
			getConstructInventory: async ({ purl }) => {
				try {
					const result = constructInventory.peek(purl);
					return { ...result, ok: !result.error };
				} catch {
					return { ok: false, loading: false, error: "Could not load the selected construct inventory." };
				}
			},
			listVerifiedConstructs: async () => {
				try {
					const repos = await listVerifiedConstructs();
					return { ok: true as const, repos };
				} catch (err) {
					return { ok: false as const, error: (err as Error).message, repos: [] };
				}
			},
			getConstructRepositoryInfo: async ({ purl }) => {
				try {
					const root = resolveRepoRootForPurl(purl);
					if (!root) return { ok: false, error: "No local checkout is registered for this repository." };
					const bounds = await repoHistoryBounds(root);
					return bounds
						? { ok: true, ...bounds }
						: { ok: false, error: "Could not read this repository's history." };
				} catch {
					return { ok: false, error: "Could not read this repository's history." };
				}
			},
			getConstructTimeline: async ({ purl }) => {
				try {
					const readout = await constructTimeline.get(purl);
					if (!readout) return { ok: true };
					return { ok: true, meta: readout.meta, summary: readout.summary };
				} catch (error) {
					return { ok: false, error: error instanceof Error ? error.message : "Could not read the timeline checkpoint." };
				}
			},
			getConstructTimelineHistory: async ({ purl }) => {
				try {
					return { ok: true, commits: await constructTimeline.getHistory(purl) };
				} catch {
					return { ok: false, error: "Could not read local Git history." };
				}
			},
			getConstructTimelineFiles: async ({ purl, sha }) => {
				try {
					return { ok: true, snapshot: await constructTimeline.getFiles(purl, sha) };
				} catch (error) {
					return { ok: false, error: error instanceof Error ? error.message : "Could not read commit file coverage." };
				}
			},
			extendConstructTimeline: async ({ purl, options }) => {
				try {
					return { ok: true, meta: await constructTimeline.extend(purl, options ?? {}) };
				} catch (error) {
					return { ok: false, error: error instanceof Error ? error.message : "Could not extend the timeline." };
				}
			},
			resetConstructTimeline: async ({ purl }) => {
				try {
					await constructTimeline.reset(purl);
					return { ok: true };
				} catch (error) {
					return { ok: false, error: error instanceof Error ? error.message : "Could not reset the timeline." };
				}
			},
			cancelConstructTimeline: async ({ purl }) => {
				try {
					constructTimeline.cancel(purl);
					return { ok: true };
				} catch {
					return { ok: false, error: "Could not cancel the timeline extension." };
				}
			},
			getMaintenanceOverview: async () => {
				const entries = await listSubsystemModels();
				const overviewRows = await Promise.all(
					entries.map(async (e): Promise<
						[MaintenanceOverviewModel, MaintenanceOverviewProposal[]]
					> => {
						const full = await getSubsystemModel(e.id);
						let verdict: MaintenanceOverviewModel["verdict"] = "unknown";
						let verification: SubsystemModelVerification | undefined;
						let lanes: MaintenanceOverviewModel["lanes"] = {
							construct: "none",
							"static-topology": "none",
							"dynamic-topology": "none",
							trail: "none",
						};
						let stale = false;
						let checkedAt: string | undefined;
						let fixGroups: MaintenanceOverviewModel["fixGroups"];
						if (full) {
							const graphify = await assessSubsystemGraphifyReadiness(
								full,
								graphifyBuildingPurls,
							);
							const fingerprint = await buildAuditFingerprint({
								updatedAt: full.updatedAt,
								components: full.components,
								graphify,
							});
							const summary = await getSubsystemModelAuditListSummary(
								e.id,
								fingerprint,
								{ hasTrails: (full.trails?.length ?? 0) > 0 },
							);
							if (summary) {
								verdict = summary.verdict;
								verification = summary.verification;
								lanes = summary.lanes;
								stale = summary.stale;
								checkedAt = summary.checkedAt;
								fixGroups =
									summary.fixGroups.length > 0
										? summary.fixGroups
										: undefined;
							}
						}
						// Cheap provenance tier — a couple of git calls per referenced
						// repo, reusing the record this handler already fetched. Runs
						// per model on every overview pass, so it deliberately excludes
						// the per-commit walk (see getModelProvenanceDetail).
						// `auditVerdict` rides along so the badge can refuse to read
						// "Verified" when the saved audit no longer supports it — the
						// pin says the code did not move; it says nothing about
						// whether the audit that earned it still passes.
						const provenance = full
							? {
									...(await modelProvenance({
										createdAtCommits: full.createdAtCommits,
										verifiedAtCommits: full.verifiedAtCommits,
										components: full.components,
										trails: full.trails,
									})),
									auditVerdict: verdict === "unknown" ? undefined : verdict,
								}
							: undefined;
						// Carry the pin forward when nothing anchored moved. The proof is
						// content identity, not a re-audit — but it is a write, so it only
						// fires when a repo actually needs a new pin.
						if (provenance) await applyAutoRePin(e.id, provenance, full);
						const pending = await listSubsystemModelProposals(e.id);
						const lastRun = (
							await listSubsystemModelRuns({ graphId: e.id, limit: 1 })
						)[0];
						const model: MaintenanceOverviewModel = {
							provenance,
							graphId: e.id,
							title: e.title,
							verdict,
							verified: verification?.verified ?? 0,
							open: verification?.open ?? 0,
							blocking: verification?.blocking ?? 0,
							blocked: verification?.blocked ?? 0,
							na: verification?.na ?? 0,
							coverage: verification?.coverage ?? 0,
							pendingProposalCount: pending.length,
							fixGroups,
							recentRunAt: lastRun?.startedAt,
							stale,
							checkedAt,
							lanes,
							repos: githubReposFromComponents(full?.components ?? []),
							nextRoute: await nextMaintainRouteForModel(e.id),
						};
						return [
							model,
							pending.map((proposal) => ({
								graphId: e.id,
								title: e.title,
								proposal,
							})),
						];
					}),
				);
				const models = overviewRows.map(([model]) => model);
				const pendingProposals = overviewRows.flatMap(
					([, props]) => props,
				);
				return {
					ok: true as const,
					overview: buildMaintenanceOverview({
						models,
						pendingProposals,
						running: entries
							.filter((e) => maintainingGraphIds.has(e.id))
							.map((e) => e.id),
						auditing: entries
							.filter((e) => auditingGraphIds.has(e.id))
							.map((e) => e.id),
					}),
				};
			},
			openSubsystemModel: async ({
				graphId,
				trailId,
				showIssues,
				focusIssueCategory,
			}) => {
				const tabId = await openSubsystemModelTab(graphId, trailId, {
					showIssues,
					focusIssueCategory,
				});
				if (!tabId) return { ok: false, error: `unknown graph: ${graphId}` };
				return { ok: true, tabId };
			},
			getSubsystemC4Model: async ({ graphId, source }) => {
				const graph = await getSubsystemModel(graphId);
				if (!graph) return { ok: false, error: `unknown graph: ${graphId}` };
				const projection = await buildC4ProjectionForModel(graph, source ?? "auto");
				return { ok: true, projection };
			},
			openSubsystemC4Model: async ({ graphId, source }) => {
				const tabId = await openSubsystemC4Tab(graphId, source);
				if (!tabId) return { ok: false, error: `unknown graph: ${graphId}` };
				return { ok: true, tabId };
			},
			listC4Sketches: async ({ repoKey }) => ({
				ok: true,
				sketches: await listC4Sketches(repoKey ? { repoKey } : undefined),
			}),
			getC4Sketch: async ({ sketchId }) => {
				const sketch = await getC4Sketch(sketchId);
				if (!sketch) return { ok: false, error: `unknown sketch: ${sketchId}` };
				return { ok: true, sketch, path: c4SketchFilePath(sketchId) };
			},
			getDeploymentObservations: async ({ resourceKeys }) => ({
				ok: true,
				observations: await listDeploymentObservations(resourceKeys),
			}),
			getDeploymentProviders: async () => ({
				ok: true,
				providers: await listProviderStatuses(),
			}),
			connectDeploymentProvider: async ({ provider, token, accountId }) => {
				if (!isDeploymentProvider(provider)) {
					return { ok: false, error: `unsupported provider: ${provider}` };
				}
				const result = await connectProvider(provider, { token, accountId });
				return result.ok
					? { ok: true, provider: result.status }
					: {
							ok: false,
							error: result.error,
							...(result.accounts ? { accounts: result.accounts } : {}),
						};
			},
			disconnectDeploymentProvider: async ({ provider }) => {
				if (!isDeploymentProvider(provider)) {
					return { ok: false, error: `unsupported provider: ${provider}` };
				}
				await disconnectProvider(provider);
				return { ok: true };
			},
			checkDeployments: async ({ resourceKeys }) => {
				const result = await checkDeployments(resourceKeys);
				return {
					ok: result.ok,
					...(result.error ? { error: result.error } : {}),
					checked: result.observations.length,
				};
			},
			openC4Sketch: async ({ sketchId }) => {
				const tabId = await openC4SketchTab(sketchId);
				if (!tabId) return { ok: false, error: `unknown sketch: ${sketchId}` };
				return { ok: true, tabId };
			},
			openDeploymentPullRequestsTab: async ({ sketchId }) => {
				const tabId = await openDeploymentPullRequestsTab(sketchId);
				if (!tabId) return { ok: false, error: `unknown sketch: ${sketchId}` };
				return { ok: true, tabId };
			},
			deleteC4Sketch: async ({ sketchId }) => deleteC4SketchAndCloseTabs(sketchId),
			listPackageGraphs: async ({ repoKey }) => ({
				ok: true,
				packageGraphs: await listPackageGraphs(repoKey ? { repoKey } : undefined),
			}),
			getPackageGraph: async ({ packageGraphId }) => {
				const packageGraph = await getPackageGraph(packageGraphId);
				if (!packageGraph) {
					return { ok: false, error: `unknown package graph: ${packageGraphId}` };
				}
				return { ok: true, packageGraph, path: packageGraphFilePath(packageGraphId) };
			},
			openPackageGraph: async ({ packageGraphId }) => {
				const tabId = await openPackageGraphTab(packageGraphId);
				if (!tabId) return { ok: false, error: `unknown package graph: ${packageGraphId}` };
				return { ok: true, tabId };
			},
			deletePackageGraph: async ({ packageGraphId }) =>
				deletePackageGraphAndCloseTabs(packageGraphId),
			deleteSubsystemModel: async ({ graphId }) => deleteGraphAndCloseTabs(graphId),
			shareSubsystemModelAsGist: async ({ graphId }) => {
				const graph = await getSubsystemModel(graphId);
				if (!graph) return { ok: false, error: `unknown graph: ${graphId}` };
				const result = await publishSubsystemModelGist({
					document: graph,
					existing: graph.gist ?? null,
				});
				if (!result.ok) return { ok: false, error: result.error };
				const updated = await updateSubsystemModel(graphId, {
					gist: { id: result.gistId, fileName: result.fileName },
				});
				if (!updated) {
					return {
						ok: false,
						error: `Gist published (${result.gistId}) but failed to stamp the local record.`,
					};
				}
				return {
					ok: true,
					gistId: result.gistId,
					gistUrl: result.gistUrl,
					viewUrl: result.viewUrl,
					fileName: result.fileName,
					created: result.created,
				};
			},
			verifySubsystemComponent: async ({ graphId, componentAlias }) =>
				verifySubsystemComponent(graphId, componentAlias),
			inspectSubsystemSymbol: async ({ purl, file, symbol, nodeId }) =>
				inspectSubsystemSymbol({ purl, file, symbol, nodeId }),
			auditSubsystemModel: async ({ graphId }) =>
				auditAndStageOneClickFixes(graphId),
			auditSubsystemModels: async ({ graphIds }) => {
				auditSubsystemModelsInBackground(graphIds);
				return { ok: true, started: true };
			},
			applySubsystemModelAuditFix: async ({ graphId, fixId, componentAlias }) => {
				const applied = await applySubsystemModelAuditFix({
					graphId,
					fixId,
					componentAlias,
				});
				// A per-finding Apply closes that finding, so the staged batch no
				// longer describes reality — drop it rather than offer stale work.
				if (applied.ok) {
					pendingAuditFixPreviews.delete(graphId);
					// The write landed on disk: notify every surface (graph canvas,
					// Maintain list, badges) exactly as the batch path does, so the
					// change appears without a close/reopen.
					broadcastSubsystemModelChanged({ graphId, reason: "updated" });
					broadcastSubsystemModelProposalsChanged({
						graphId,
						pendingCount: await pendingProposalCount(graphId),
					});
				}
				return applied;
			},
			getPendingAuditFixes: async ({ graphId }) => ({
				ok: true,
				groups: pendingAuditFixPreviews.get(graphId) ?? [],
			}),
			resolvePendingAuditFixes: async ({ graphId, apply }) => {
				const groups = pendingAuditFixPreviews.get(graphId) ?? [];
				pendingAuditFixPreviews.delete(graphId);
				if (!apply) return { ok: true, applied: 0 };
				// Each kind is one unscoped call, which re-verifies every
				// component for that fix before writing — so a kind with no
				// adoptable instance fails softly rather than aborting the rest.
				let applied = 0;
				let lastReport: SubsystemModelAuditReport | undefined;
				let lastFingerprint: string | undefined;
				let lastError: string | undefined;
				for (const group of groups) {
					const res = await applySubsystemModelAuditFix({
						graphId,
						fixId: group.fixId,
					});
					if (!res.ok) {
						lastError = res.error;
						continue;
					}
					applied += res.applied ?? 0;
					lastReport = res.report;
					lastFingerprint = res.fingerprint;
				}
				if (applied === 0 && lastError) {
					return { ok: false, error: lastError };
				}
				broadcastSubsystemModelChanged({ graphId, reason: "updated" });
				broadcastSubsystemModelProposalsChanged({
					graphId,
					pendingCount: await pendingProposalCount(graphId),
				});
				return {
					ok: true,
					applied,
					report: lastReport,
					fingerprint: lastFingerprint,
				};
			},
			// Expensive provenance tier: the per-commit walk and the remote's
			// position on it. Deliberately a separate call from the cheap
			// snapshot that rides on list/overview passes — a whole-log read per
			// referenced repo does not belong on a path that runs per model per
			// refresh.
			getModelProvenanceDetail: async ({ id }) => {
				const full = await getSubsystemModel(id);
				if (!full) return { id };
				const snapshot = await modelProvenance({
					createdAtCommits: full.createdAtCommits,
					verifiedAtCommits: full.verifiedAtCommits,
					components: full.components,
					trails: full.trails,
				});
				return await modelProvenanceDetail(id, {
					createdAtCommits: full.createdAtCommits,
					verifiedAtCommits: full.verifiedAtCommits,
					components: full.components,
					trails: full.trails,
				}, snapshot.anchorChanges);
			},
			getSubsystemModelAudit: async ({ graphId }) => {
				const full = await getSubsystemModel(graphId);
				if (!full) return { ok: false, error: `unknown graph: ${graphId}` };
				const saved = await loadSubsystemModelAudit(graphId);
				if (!saved) return { ok: false, error: `no audit saved for ${graphId}` };
				const graphify = await assessSubsystemGraphifyReadiness(
					full,
					graphifyBuildingPurls,
				);
				const live = await buildAuditFingerprint({
					updatedAt: full.updatedAt,
					components: full.components,
					graphify,
				});
				return {
					ok: true,
					report: saved.report,
					fingerprint: saved.fingerprint,
					checkedAt: saved.report.checkedAt,
					stale: saved.fingerprint !== live,
					// The per-lane statuses the maintainer shows — the issues list
					// renders the same statuses so a layer with nothing to verify
					// reads "not applicable" (grey), not "verified" (green).
					lanes: summarizeLanes(saved.report, {
						hasTrails: (full.trails?.length ?? 0) > 0,
					}),
				};
			},
			getSubsystemModelNextRoute: async ({ graphId }) => {
				const route = await nextMaintainRouteForModel(graphId);
				return {
					ok: true,
					next: route
						? { agent: route.agent, layer: route.layer, mode: route.mode }
						: null,
				};
			},
			getSubsystemModelBrief: async ({ graphId }) => {
				const full = await getSubsystemModel(graphId);
				if (!full) return { ok: false, error: `unknown graph: ${graphId}` };
				const saved = await loadSubsystemModelAudit(graphId);
				const graphify = await assessSubsystemGraphifyReadiness(
					full,
					graphifyBuildingPurls,
				);
				const live = await buildAuditFingerprint({
					updatedAt: full.updatedAt,
					components: full.components,
					graphify,
				});
				return {
					ok: true,
					brief: buildVerificationBrief({
						graph: full,
						report: saved?.report,
						stale: saved ? saved.fingerprint !== live : undefined,
					}),
					checkedAt: saved?.report.checkedAt,
					stale: saved ? saved.fingerprint !== live : undefined,
				};
			},
			listSubsystemModelProposals: async ({ graphId, includeResolved }) => {
				const full = await getSubsystemModel(graphId);
				if (!full) return { ok: false, error: `unknown graph: ${graphId}` };
				const proposals = await listSubsystemModelProposals(graphId, {
					includeResolved: includeResolved === true,
				});
				const pendingCount = await pendingProposalCount(graphId);
				return { ok: true, proposals, pendingCount };
			},
			proposeSubsystemModelCorrection: async ({
				graphId,
				rationale,
				changes,
				finding,
				author,
				runId,
			}) => {
				const created = await createSubsystemModelProposal({
					graphId,
					rationale,
					changes,
					finding,
					author,
					runId,
				});
				if (!created.ok) return { ok: false, error: created.error };
				let proposal = created.proposal;
				let autoAccepted = false;
				if (viewerSettings.autoAcceptSubsystemModelProposals) {
					const graph = await getSubsystemModel(graphId);
					const sourceContext = graph
						? await buildProposalSourceContext(graph, proposal)
						: undefined;
					const gate = await autoAcceptProposalIfConfident(
						graphId,
						proposal,
						{
							enabled: true,
							threshold:
								viewerSettings.autoAcceptSubsystemModelConfidenceThreshold,
							settings: viewerSettings,
							sourceContext,
						},
					);
					proposal = gate.proposal;
					autoAccepted = gate.accepted;
				}
				const pendingCount = await pendingProposalCount(graphId);
				broadcastSubsystemModelProposalsChanged({ graphId, pendingCount });
				if (autoAccepted) {
					broadcastSubsystemModelChanged({ graphId, reason: "updated" });
				}
				return { ok: true, proposal, autoAccepted };
			},
			acceptSubsystemModelProposal: async ({ graphId, proposalId }) => {
				const result = await acceptProposalInStore(graphId, proposalId);
				if (!result.ok) return { ok: false, error: result.error };
				const pendingCount = await pendingProposalCount(graphId);
				broadcastSubsystemModelProposalsChanged({ graphId, pendingCount });
				broadcastSubsystemModelChanged({ graphId, reason: "updated" });
				return { ok: true, proposal: result.proposal };
			},
			rejectSubsystemModelProposal: async ({ graphId, proposalId }) => {
				const result = await rejectProposalInStore(graphId, proposalId);
				if (!result.ok) return { ok: false, error: result.error };
				const pendingCount = await pendingProposalCount(graphId);
				broadcastSubsystemModelProposalsChanged({ graphId, pendingCount });
				return { ok: true, proposal: result.proposal };
			},
			deleteAllSubsystemModelProposals: async () => {
				const result = await deleteAllPendingSubsystemModelProposals();
				for (const graphId of result.graphIds) {
					broadcastSubsystemModelProposalsChanged({ graphId, pendingCount: 0 });
				}
				return { ok: true, deleted: result.deleted };
			},
			deleteSubsystemModelProposals: async ({ graphId }) => {
				await deleteSubsystemModelProposals(graphId);
				const pendingCount = await pendingProposalCount(graphId);
				broadcastSubsystemModelProposalsChanged({ graphId, pendingCount });
				return { ok: true };
			},
			scoreSubsystemModelProposal: async ({ graphId, proposalId, force }) => {
				const existing = await getSubsystemModelProposal(graphId, proposalId);
				if (!existing) return { ok: false, error: `unknown proposal: ${proposalId}` };
				if (existing.secondOpinion && !existing.secondOpinion.error && !force) {
					return { ok: true, proposal: existing, cached: true };
				}
				const graph = await getSubsystemModel(graphId);
				const sourceContext = graph
					? await buildProposalSourceContext(graph, existing)
					: undefined;
				const opinion = await evaluateProposalSecondOpinion(existing, {
					settings: viewerSettings,
					sourceContext,
				});
				const stored = await setProposalSecondOpinion(graphId, proposalId, opinion);
				if (!stored.ok) return { ok: false, error: stored.error };
				const pendingCount = await pendingProposalCount(graphId);
				broadcastSubsystemModelProposalsChanged({ graphId, pendingCount });
				return { ok: true, proposal: stored.proposal, cached: false };
			},
			maintainSubsystemModel: async ({ graphId, model, remember }) =>
				await startMaintainSubsystemModel(graphId, { model, remember }),
			openMaintainLive: async ({ sessionId, graphId, title, agent }) => {
				if (!sessionId) return { ok: false, error: "sessionId is required" };
				return await openMaintainLive({ sessionId, graphId, title, agent });
			},
			getSubsystemMaintainerModels: async ({ refresh, graphId }) => {
				try {
					const graph = graphId ? await getSubsystemModel(graphId) : null;
					if (graphId && !graph) return { ok: false, error: `unknown graph: ${graphId}` };
					const directory = graph?.components
						.map((c) => resolveRepoRootForComponent(c.purl)).find(Boolean);
					const resolved = await resolveSubsystemMaintainerModel({
						configured: viewerSettings.subsystemMaintainerModel,
						refresh: refresh === true,
						directory,
					});
					const toRow = (m: OpenCodeModelInfo) => ({
						ref: m.ref,
						id: m.id,
						providerID: m.providerID,
						name: m.name,
					});
					const freeModels = resolved.freeModels.map(toRow);
					const models = resolved.candidates.map(toRow);
					const goModels = resolved.goModels.map(toRow);
					return {
						ok: true,
						resolved: resolved.model,
						source: resolved.source,
						configured: viewerSettings.subsystemMaintainerModel,
						freeModels,
						models,
						goModels,
						note: resolved.note,
					};
				} catch (err) {
					return {
						ok: false,
						error: err instanceof Error ? err.message : String(err),
					};
				}
			},
			getOllamaStatus: async () => {
				try {
					return { ok: true, status: await ollamaStatus({ settings: settingsHandlers }) };
				} catch (err) {
					return { ok: false, error: err instanceof Error ? err.message : String(err) };
				}
			},
			configureOllama: async (params) => {
				try {
					const { ok: _ok, ...outcome } = await configureOllama(
						parseConfigureInput(params),
						{ settings: settingsHandlers },
					);
					return { ok: true, outcome };
				} catch (err) {
					return { ok: false, error: err instanceof Error ? err.message : String(err) };
				}
			},
			probeJudge: async () => probeJudge(viewerSettings),
			getGraphifyStatus: async ({ detailed }) => {
				const base = withGraphifyCliBusy(
					cachedDetailedGraphifyStatus ?? getGraphifyStatus(),
				);
				if (detailed) {
					refreshGraphifyStatusDetailed();
				}
				return base;
			},
			getOpencodeV2Status: async ({ detailed }) => {
				const base = withOpencodeV2CliBusy(
					cachedDetailedOpencodeV2Status ?? getOpencodeV2Status(),
				);
				if (detailed) {
					refreshOpencodeV2StatusDetailed();
				}
				return base;
			},
			installOpencodeV2: async () => startOpencodeV2CliJob("install"),
			updateOpencodeV2: async () => startOpencodeV2CliJob("update"),
			getOpencodeV2ProbeState: async () => getOpencodeV2ProbeState(),
			startOpencodeV2Probe: async ({ message, directory }) => {
				setOpencodeV2ProbeListener((probeState) => {
					broadcastOpencodeV2ProbeChanged({ state: probeState });
				});
				return startOpencodeV2Probe({
					message: typeof message === "string" ? message : undefined,
					directory: typeof directory === "string" ? directory : undefined,
				});
			},
			stopOpencodeV2Probe: async () => stopOpencodeV2Probe(),
			getAgentWalkthroughEvents: async ({ graphId }) => ({
				ok: true,
				events: getAgentWalkthroughEvents(graphId),
			}),
			getOpencodeLiveFeed: async ({ sessionId }) => {
				const feed = getOpencodeLiveFeed(sessionId);
				if (!feed) return { ok: false };
				return {
					ok: true,
					sessionId: feed.sessionId,
					status: feed.status,
					events: feed.events,
					total: feed.total,
					error: feed.error,
					title: feed.title,
					agent: feed.agent,
					graphId: feed.graphId,
				};
			},
			getMaintainRunState: async ({ graphId }) => {
				const feed = getOpencodeLiveFeedByGraphId(graphId);
				const feedRunning =
					feed?.status === "running" || feed?.status === "starting";
				return {
					ok: true,
					running: maintainingGraphIds.has(graphId) || feedRunning,
					sessionId: feed?.sessionId,
					title: feed?.title,
					agent: feed?.agent,
					status: feed?.status,
				};
			},
			getStudioVersionStatus: async ({ detailed }) => {
				const base = cachedDetailedStudioVersion ?? getStudioVersionStatus();
				if (detailed) {
					refreshStudioVersionDetailed();
				}
				return base;
			},
			updateStudio: async () => startStudioUpdate(),
			listGraphifyGraphs: async () => {
				const entries = await listGraphifyGraphs();
				return {
					graphs: entries.map((e) => ({
						purl: e.purl,
						purlKey: e.purlKey,
						headSha: e.headSha,
						dirtyHash: e.dirtyHash,
						slotKey: e.slotKey,
						repoRoot: e.repoRoot,
						builtAt: e.builtAt,
						nodeCount: e.nodeCount,
						edgeCount: e.edgeCount,
						graphJsonPath: e.graphJsonPath,
					})),
				};
			},
			listGraphifyRepos: async () => ({
				repos: await listGraphifyRepos(undefined, graphifyBuildingPurls),
				graphify: withGraphifyCliBusy(
					cachedDetailedGraphifyStatus ?? getGraphifyStatus(),
				),
			}),
			listMergedPullRequestRepos: async () => ({
				repos: await listMergedPullRequestRepos(),
			}),
			listMergedPullRequests: async ({ owner, since, repo }) =>
				listMergedPullRequests({ owner, since, repo }),
			searchMergedPullRequestsByAuthor: async ({ owner, since, author }) =>
				searchMergedPullRequestsByAuthor({ owner, since, author }),
			getMergedPullRequestFiles: async ({ owner, repo, number }) =>
				getMergedPullRequestFiles({ owner, repo, number }),
			listRepoCommits: async ({ owner, since }) =>
				listRecentCommits({ owner, since }),
			ensureGraphifyGraph: async ({ purl, repoRoot, force }) => {
				if (!resolveGraphifyBin()) {
					const st = getGraphifyStatus();
					return {
						ok: false,
						error: "graphify CLI not found",
						code: "graphify_not_installed",
						installCommand: st.installCommand,
					};
				}
				const key = purl.trim();
				if (graphifyBuildingPurls.has(key)) {
					return { ok: true, status: "building", purl: key };
				}

				graphifyBuildingPurls.add(key);
				broadcastGraphifyChanged({ kind: "repos" });

				const work = ensureGraphifyGraph({
					purl: key,
					repoRoot,
					force,
				});
				const raced = await Promise.race([
					work.then((r) => ({ done: true as const, r })),
					sleepMs(250).then(() => ({ done: false as const })),
				]);

				if (raced.done) {
					graphifyBuildingPurls.delete(key);
					const result = raced.r;
					if (!result.ok) {
						const notInstalled = isGraphifyNotInstalledError(result.error);
						broadcastGraphifyChanged({
							kind: "ensure",
							purl: key,
							ensure: {
								ok: false,
								error: result.error,
								code: notInstalled ? "graphify_not_installed" : "ensure_failed",
								durationMs: result.durationMs,
							},
						});
						return {
							ok: false,
							error: result.error,
							code: notInstalled ? "graphify_not_installed" : "ensure_failed",
							installCommand: notInstalled
								? getGraphifyStatus().installCommand
								: undefined,
							durationMs: result.durationMs,
						};
					}
					broadcastGraphifyChanged({
						kind: "ensure",
						purl: key,
						ensure: {
							ok: true,
							status: result.status,
							nodeCount: result.nodeCount,
							edgeCount: result.edgeCount,
							durationMs: result.durationMs,
						},
					});
					return {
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
					};
				}

				// Extract outlives the RPC window — finish in background.
				void work
					.then((result) => {
						graphifyBuildingPurls.delete(key);
						if (!result.ok) {
							const notInstalled = isGraphifyNotInstalledError(result.error);
							broadcastGraphifyChanged({
								kind: "ensure",
								purl: key,
								ensure: {
									ok: false,
									error: result.error,
									code: notInstalled
										? "graphify_not_installed"
										: "ensure_failed",
									durationMs: result.durationMs,
								},
							});
							return;
						}
						broadcastGraphifyChanged({
							kind: "ensure",
							purl: key,
							ensure: {
								ok: true,
								status: result.status,
								nodeCount: result.nodeCount,
								edgeCount: result.edgeCount,
								durationMs: result.durationMs,
							},
						});
					})
					.catch((err) => {
						graphifyBuildingPurls.delete(key);
						broadcastGraphifyChanged({
							kind: "ensure",
							purl: key,
							ensure: {
								ok: false,
								error: err instanceof Error ? err.message : String(err),
								code: "ensure_failed",
							},
						});
					});

				return { ok: true, status: "building", purl: key };
			},
			installGraphify: async () => startGraphifyCliJob("install"),
			updateGraphify: async () => startGraphifyCliJob("update"),
			uninstallGraphify: async () => startGraphifyCliJob("uninstall"),
			listPackageLayers: async () => {
				const entries = await listPackageLayers();
				return {
					layers: entries.map((e) => ({
						purl: e.purl,
						purlKey: e.purlKey,
						headSha: e.headSha,
						dirtyHash: e.dirtyHash,
						slotKey: e.slotKey,
						repoRoot: e.repoRoot,
						builtAt: e.builtAt,
						packageCount: e.packageCount,
						isMonorepo: e.isMonorepo,
						rootPackageName: e.rootPackageName,
						packagesJsonPath: e.packagesJsonPath,
					})),
				};
			},
			listPackageLayerRepos: async () => ({
				repos: await listPackageLayerRepos(undefined, packageLayersBuildingPurls),
			}),
			ensurePackageLayers: async ({ purl, repoRoot, force }) => {
				const key = purl.trim();
				if (packageLayersBuildingPurls.has(key)) {
					return { ok: true, status: "building", purl: key };
				}

				packageLayersBuildingPurls.add(key);
				broadcastPackageLayersChanged({ kind: "repos" });

				const work = ensurePackageLayers({
					purl: key,
					repoRoot,
					force,
				});
				const raced = await Promise.race([
					work.then((r) => ({ done: true as const, r })),
					sleepMs(250).then(() => ({ done: false as const })),
				]);

				if (raced.done) {
					packageLayersBuildingPurls.delete(key);
					const result = raced.r;
					if (!result.ok) {
						broadcastPackageLayersChanged({
							kind: "ensure",
							purl: key,
							ensure: {
								ok: false,
								error: result.error,
								durationMs: result.durationMs,
							},
						});
						return {
							ok: false,
							error: result.error,
							purl: result.purl,
							durationMs: result.durationMs,
						};
					}
					broadcastPackageLayersChanged({
						kind: "ensure",
						purl: key,
						ensure: {
							ok: true,
							status: result.status,
							packageCount: result.packageCount,
							isMonorepo: result.isMonorepo,
							durationMs: result.durationMs,
						},
					});
					return {
						ok: true,
						status: result.status,
						purl: result.purl,
						headSha: result.headSha,
						dirtyHash: result.dirtyHash,
						slotKey: result.slotKey,
						repoRoot: result.repoRoot,
						packagesJsonPath: result.packagesJsonPath,
						packageCount: result.packageCount,
						isMonorepo: result.isMonorepo,
						durationMs: result.durationMs,
					};
				}

				void work
					.then((result) => {
						packageLayersBuildingPurls.delete(key);
						if (!result.ok) {
							broadcastPackageLayersChanged({
								kind: "ensure",
								purl: key,
								ensure: {
									ok: false,
									error: result.error,
									durationMs: result.durationMs,
								},
							});
							return;
						}
						broadcastPackageLayersChanged({
							kind: "ensure",
							purl: key,
							ensure: {
								ok: true,
								status: result.status,
								packageCount: result.packageCount,
								isMonorepo: result.isMonorepo,
								durationMs: result.durationMs,
							},
						});
					})
					.catch((err) => {
						packageLayersBuildingPurls.delete(key);
						broadcastPackageLayersChanged({
							kind: "ensure",
							purl: key,
							ensure: {
								ok: false,
								error: err instanceof Error ? err.message : String(err),
							},
						});
					});

				return { ok: true, status: "building", purl: key };
			},
			openSessionEventsTab: async ({ sessionId, title, agent }) => {
				const agentName = (agent ?? "").toLowerCase();
				const rawFeedAgents = new Set(["opencode", "cursor"]);
				if (agentName && !rawFeedAgents.has(agentName)) {
					return { ok: false, error: "agent not supported" };
				}
				const tabId = openSessionEventsTab(sessionId, title, agent);
				return { ok: true, tabId };
			},
			openRepoInsightsTab: async ({ owner, repo }) => {
				if (!owner.trim() || !repo.trim()) {
					return { ok: false, error: "Choose a repository." };
				}
				const tabId = openRepoInsightsTab(owner, repo);
				return { ok: true, tabId };
			},
			getRepoCreatedAt: async ({ owner, repo }) =>
				getRepoCreatedAt({ owner, repo }),
			getRepoLastMerge: async ({ owner, repo }) =>
				getRepoLastMerge({ owner, repo }),
			getRepoGitSummary: async ({ owner, repo }) =>
				getRepoGitSummary({ owner, repo }),
			getRepoLineBreakdown: async ({ owner, repo }) =>
				getRepoLineBreakdown({ owner, repo }),
			getGithubApiRateLimit: async () => getGithubApiRateLimit(),
		};

/**
 * Graphify work (extract / uv install) outlives the Electrobun RPC window
 * (host maxRequestTime is 5s). Return quickly,
 * finish in the background, push `graphifyChanged`.
 */
const graphifyBuildingPurls = new Set<string>();
const packageLayersBuildingPurls = new Set<string>();
let graphifyCliBusy: "install" | "update" | "uninstall" | null = null;
let cachedDetailedGraphifyStatus: GraphifyCliStatus | null = null;
let detailedRefreshInflight: Promise<void> | null = null;
let cachedDetailedStudioVersion: StudioVersionStatus | null = null;
let studioVersionRefreshInflight: Promise<void> | null = null;
let opencodeV2CliBusy: "install" | "update" | null = null;
let cachedDetailedOpencodeV2Status: OpencodeV2Status | null = null;
let opencodeV2RefreshInflight: Promise<void> | null = null;

function sleepMs(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function withGraphifyCliBusy(status: GraphifyCliStatus): GraphifyCliStatus {
	return { ...status, cliBusy: graphifyCliBusy };
}

function withOpencodeV2CliBusy(status: OpencodeV2Status): OpencodeV2Status {
	return { ...status, cliBusy: opencodeV2CliBusy };
}

function broadcastGraphifyChanged(
	payload: StudioMessages["graphifyChanged"],
): void {
	constructInventory.invalidate(payload.purl);
	sendToAllWindows("graphifyChanged", payload);
}

function broadcastPackageLayersChanged(
	payload: StudioMessages["packageLayersChanged"],
): void {
	constructInventory.invalidate(payload.purl);
	sendToAllWindows("packageLayersChanged", payload);
}

function broadcastSubsystemModelChanged(
	payload: StudioMessages["subsystemModelChanged"],
): void {
	constructInventory.invalidate();
	sendToAllWindows("subsystemModelChanged", payload);
}

function broadcastC4SketchChanged(
	payload: StudioMessages["c4SketchChanged"],
): void {
	sendToAllWindows("c4SketchChanged", payload);
}

function broadcastPackageGraphChanged(
	payload: StudioMessages["packageGraphChanged"],
): void {
	sendToAllWindows("packageGraphChanged", payload);
}

function broadcastAgentWalkthroughEvent(
	payload: StudioMessages["agentWalkthroughEvent"],
): void {
	sendToAllWindows("agentWalkthroughEvent", payload);
}

function broadcastSubsystemModelProposalsChanged(
	payload: StudioMessages["subsystemModelProposalsChanged"],
): void {
	sendToAllWindows("subsystemModelProposalsChanged", payload);
}

function broadcastSubsystemModelRunsChanged(
	payload: StudioMessages["subsystemModelRunsChanged"],
): void {
	sendToAllWindows("subsystemModelRunsChanged", payload);
}

function broadcastSubsystemModelMaintainChanged(
	payload: StudioMessages["subsystemModelMaintainChanged"],
): void {
	sendToAllWindows("subsystemModelMaintainChanged", payload);
}

function broadcastRegularAuditChanged(
	payload: StudioMessages["regularAuditChanged"],
): void {
	sendToAllWindows("regularAuditChanged", payload);
}

function broadcastRepoMonitorChanged(
	payload: StudioMessages["repoMonitorChanged"],
): void {
	sendToAllWindows("repoMonitorChanged", payload);
}

/** Graphs with an in-flight Maintain agent run. */
const maintainingGraphIds = new Set<string>();

/**
 * Graphs being re-audited after a confirmed proposal. Distinct from
 * `maintainingGraphIds` (agent runs) and from the regular-audit pass; only
 * user-visible re-audits land here so the Maintain panel can show a spinner.
 */
const auditingGraphIds = new Set<string>();



/**
 * One-click fixes an audit found, waiting on the user's confirmation.
 * In-memory and single-slot per model: the preview is a transient offer, and
 * the next audit for that model replaces it. Nothing is written to the model
 * until the user resolves it.
 */
const pendingAuditFixPreviews = new Map<
	string,
	SubsystemModelAuditFixGroup[]
>();

function setPendingAuditFixPreview(
	graphId: string,
	groups: SubsystemModelAuditFixGroup[],
): void {
	pendingAuditFixPreviews.set(graphId, groups);
}

/**
 * Promote accepted span augmentations, then audit, auto-apply the clear span
 * captures, and stage any remaining one-click fixes for confirmation.
 *
 * The promotion + auto-apply is the non-dry-run half of the span pipeline. Two
 * lanes are "clear" and need no human click: an accepted augmentation (already
 * confirmation-cleared, so pinning it is a sync), and the deterministic span
 * fixes the audit derives — a `trivial` tree-sitter capture and a
 * content-preserving re-pin. Both are written here; everything else stays a
 * staged one-click. Promotion runs before the audit so the report reflects the
 * freshly pinned spans; the span fixes are applied, then the model is
 * re-audited so the report and previews describe the post-write state.
 *
 * Every audit funnels through here — the on-demand audit RPC and the
 * regular-audit timer — so this is the choke point that makes it automatic.
 */
async function auditAndStageOneClickFixes(
	graphId: string,
): Promise<
	| { ok: true; report: SubsystemModelAuditReport; fingerprint: string }
	| { ok: false; error: string }
> {
	const promoted = await promoteAcceptedDeclarationSpans(graphId);
	if (promoted > 0) {
		// The write lands on disk: notify every surface so the new spans appear
		// without waiting for the next read.
		broadcastSubsystemModelChanged({ graphId, reason: "updated" });
	}

	const audited = await auditSubsystemModel(graphId);
	if (!audited.ok) return audited;
	let report = audited.report;
	let fingerprint = audited.fingerprint;

	// Auto-apply the deterministic span fixes, then re-audit so the report and
	// the staged previews reflect the writes (a captured span closes its own
	// finding, so it must not linger in the preview).
	const appliedSpans = await applyDeterministicSpanFixes(graphId, report);
	if (appliedSpans > 0) {
		broadcastSubsystemModelChanged({ graphId, reason: "updated" });
		const reaudited = await auditSubsystemModel(graphId);
		if (reaudited.ok) {
			report = reaudited.report;
			fingerprint = reaudited.fingerprint;
		}
	}

	if (viewerSettings.autoApplyAuditFixes) {
		const groups = auditFixGroups(report);
		if (groups.length > 0) setPendingAuditFixPreview(graphId, groups);
	}
	return { ok: true, report, fingerprint };
}

/**
 * Re-run deterministic audit after model mutations so list badges aren't stale.
 *
 * `surface: true` marks the graph as user-visible-auditing so the Maintain
 * surface shows a spinner; the background regular-audit pass leaves it false.
 * Callers that don't need the result should fire-and-forget so a full audit
 * never blocks a user action.
 */
async function reauditSubsystemModelQuietly(
	graphId: string,
	opts?: { surface?: boolean; trigger?: string },
): Promise<void> {
	const surface = opts?.surface === true;
	if (surface) {
		auditingGraphIds.add(graphId);
		// Let the Maintain surface paint the "auditing" state immediately.
		broadcastSubsystemModelChanged({ graphId, reason: "updated" });
	}
	try {
		const audited = await withStudioSpan(
			opts?.trigger === "scheduled"
				? "studio.audit.regular_model"
				: "studio.audit.model",
			{
				kind: SpanKind.INTERNAL,
				attributes: { "audit.trigger": opts?.trigger ?? "model-change" },
			},
			async (span) => {
				const result = await auditAndStageOneClickFixes(graphId);
				span.setAttribute("audit.ok", result.ok);
				if (result.ok) {
					span.setAttribute("audit.finding.count", result.report.findings.length);
					span.setAttribute("audit.check.count", result.report.checks.length);
				} else {
					span.setStatus({ code: SpanStatusCode.ERROR });
				}
				return result;
			},
		);
		if (!audited.ok) {
			console.warn(
				`[principal-studio] re-audit after model change failed for ${graphId}: ${audited.error}`,
			);
		}
	} catch (err) {
		console.warn(
			`[principal-studio] re-audit after model change failed for ${graphId}: ${(err as Error).message}`,
		);
	} finally {
		// Clear the auditing flag *before* broadcasting so the surface paints the
		// finished state (fresh report + spinner off) in one push.
		if (surface) auditingGraphIds.delete(graphId);
		broadcastSubsystemModelChanged({ graphId, reason: "updated" });
	}
}

/** Models in a running caller-driven "Audit all" batch (dedupes double-starts). */
const batchAuditGraphIds = new Set<string>();

/**
 * Dry-run the audit over several models, one at a time, surfacing each via the
 * `auditing` flag so the Maintain rows show progress in place. Fire-and-forget.
 */
function auditSubsystemModelsInBackground(graphIds: string[]): void {
	const pending = graphIds.filter(
		(id) => !batchAuditGraphIds.has(id) && !auditingGraphIds.has(id),
	);
	if (pending.length === 0) return;
	void (async () => {
		for (const graphId of pending) {
			batchAuditGraphIds.add(graphId);
			try {
				await reauditSubsystemModelQuietly(graphId, { surface: true });
			} finally {
				batchAuditGraphIds.delete(graphId);
			}
		}
	})();
}

/**
 * Window RPC surface. Declared before the regular-audit scheduler because the
 * scheduler notifies synchronously on `sync()` (start → scheduleNext → notify
 * → broadcast → sendToAllWindows), which reads `rpc`. Declaring it later put
 * `rpc` in its temporal dead zone and threw
 * `ReferenceError: Cannot access 'rpc' before initialization` at boot.
 */
const rpc = createWindowRpc(() => null);

const regularAuditScheduler = createRegularAuditScheduler({
	listGraphIds: async () => {
		const entries = await listSubsystemModels();
		return entries.map((e) => e.id);
	},
	auditOne: async (graphId) => {
		await reauditSubsystemModelQuietly(graphId, {
			trigger: "scheduled",
		});
	},
	onStatusChange: (status) => {
		broadcastRegularAuditChanged(status);
	},
});
regularAuditScheduler.sync(viewerSettings);

/**
 * Close out run-log entries orphaned by a previous Studio restart. The OpenCode
 * sessions outlive this host process, so a run left `running` in the log is
 * reconciled against the server (finished → done, missing → error). Runs the
 * host is tracking are skipped. Swept once on boot and then periodically.
 */
async function reconcileRunsNow(): Promise<void> {
	try {
		const { closedGraphIds } = await reconcileOrphanedRuns({
			trackedGraphIds: maintainingGraphIds,
		});
		for (const graphId of closedGraphIds) {
			broadcastSubsystemModelRunsChanged({ graphId });
			broadcastSubsystemModelChanged({ graphId, reason: "updated" });
		}
	} catch (err) {
		console.warn(
			`[principal-studio] run reconcile failed: ${(err as Error).message}`,
		);
	}
}
setTimeout(() => void reconcileRunsNow(), 8_000);
setInterval(() => void reconcileRunsNow(), 5 * 60_000);

/**
 * Resolve the Maintain model, remember an explicit pick when asked, and start
 * the sequenced run in the background. Shared by the RPC surface and the HTTP
 * bridge so both paths choose a model and guard against double-runs the same
 * way.
 */
async function startMaintainSubsystemModel(
	graphId: string,
	opts?: { model?: string | null; remember?: boolean },
): Promise<{
	ok: boolean;
	started?: boolean;
	error?: string;
	model?: string;
	alreadyRunning?: boolean;
	maintenanceRunId?: string;
}> {
	const full = await getSubsystemModel(graphId);
	if (!full) return { ok: false, error: `unknown graph: ${graphId}` };
	if (maintainingGraphIds.has(graphId)) {
		return { ok: true, started: false, alreadyRunning: true };
	}
	const directory = full.components
		.map((c) => resolveRepoRootForComponent(c.purl)).find(Boolean);
	let selected: Awaited<ReturnType<typeof resolveSubsystemMaintainerModel>>;
	try {
		selected = await resolveSubsystemMaintainerModel({
			configured:
				opts?.model === null || (opts?.model === undefined && opts?.remember === true)
					? null
					: opts?.model?.trim() || viewerSettings.subsystemMaintainerModel,
			strictConfigured: !!opts?.model?.trim(),
			directory,
		});
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	}
	if (maintainingGraphIds.has(graphId)) {
		return { ok: true, started: false, alreadyRunning: true };
	}
	if (opts?.remember === true) {
		const trimmed = typeof opts.model === "string" ? opts.model.trim() : "";
		viewerSettings = patchViewerSettings(viewerSettings, {
			subsystemMaintainerModel: trimmed.length > 0 ? trimmed : null,
		});
	}
	try {
		const maintenanceRunId = await maintainSubsystemModelInBackground(graphId, {
			model: selected.model,
			title: full.title,
		});
		if (!maintenanceRunId) return { ok: true, started: false, alreadyRunning: true };
		return { ok: true, started: true, model: selected.model, maintenanceRunId };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	}
}

async function maintainSubsystemModelInBackground(
	graphId: string,
	opts?: { model?: string; title?: string },
): Promise<string | undefined> {
	if (maintainingGraphIds.has(graphId)) return;
	maintainingGraphIds.add(graphId);
	let maintenanceRunId: string;
	try {
		const snapshot = await maintenanceRuns.start({ graphId, title: opts?.title ?? graphId });
		maintenanceRunId = snapshot.sequence.id;
	} catch (err) {
		maintainingGraphIds.delete(graphId);
		throw err;
	}
	ensureLiveFeedBroadcast();
	broadcastSubsystemModelMaintainChanged({ graphId, status: "running", model: opts?.model });
	void (async () => {
		try {
			const result = await maintainSubsystemModelSequence(graphId, {
				model: opts?.model,
				maintenanceRunId,
				onSession: () => {
					// Do not auto-open the events tab — the run log now has the
					// sessionId -> graphId pair; the Maintain surface opens the tab
					// on demand (click a run row / the progress card).
					broadcastSubsystemModelRunsChanged({ graphId });
				},
			});
			const pendingCount = result.pendingCount;
			broadcastSubsystemModelProposalsChanged({ graphId, pendingCount });
			if (!result.ok) {
				broadcastSubsystemModelMaintainChanged({
					graphId,
					status: "error",
					error: result.error ?? "maintain failed",
					pendingCount,
					model: result.model,
					outcome: result.outcome,
					stages: result.stages.length,
					blockedAt: result.blockedAt,
				});
				return;
			}
			const lastStage = result.stages[result.stages.length - 1];
			broadcastSubsystemModelMaintainChanged({
				graphId,
				status: "done",
				pendingCount,
				summary: lastStage?.summary,
				model: result.model,
				outcome: result.outcome,
				stages: result.stages.length,
				blockedAt: result.blockedAt,
				skipped: result.outcome === "converged" && result.stages.length === 0,
			});
		} catch (err) {
			broadcastSubsystemModelMaintainChanged({
				graphId,
				status: "error",
				error: err instanceof Error ? err.message : String(err),
			});
		} finally {
			maintainingGraphIds.delete(graphId);
			// The run log's running entry was closed out (or a skipped/error
			// entry appended) — let any open Subsystems row re-read it.
			broadcastSubsystemModelRunsChanged({ graphId });
		}
	})();
	return maintenanceRunId;
}

function broadcastStudioVersionChanged(
	payload: StudioMessages["studioVersionChanged"],
): void {
	sendToAllWindows("studioVersionChanged", payload);
}

function broadcastOpencodeV2Changed(
	payload: StudioMessages["opencodeV2Changed"],
): void {
	sendToAllWindows("opencodeV2Changed", payload);
}

function broadcastOpencodeV2ProbeChanged(
	payload: StudioMessages["opencodeV2ProbeChanged"],
): void {
	sendToAllWindows("opencodeV2ProbeChanged", payload);
}

function broadcastOpencodeLiveFeedChanged(
	payload: StudioMessages["opencodeLiveFeedChanged"],
): void {
	sendToAllWindows("opencodeLiveFeedChanged", payload);
}

function broadcastMaintainLivePanelChanged(
	payload: StudioMessages["maintainLivePanelChanged"],
): void {
	sendToAllWindows("maintainLivePanelChanged", payload);
}

let liveFeedSubscribed = false;
function ensureLiveFeedBroadcast(): void {
	if (liveFeedSubscribed) return;
	liveFeedSubscribed = true;
	subscribeOpencodeLiveFeeds((feed) => {
		broadcastOpencodeLiveFeedChanged({
			sessionId: feed.sessionId,
			status: feed.status,
			events: feed.events,
			total: feed.total,
			error: feed.error,
			title: feed.title,
			agent: feed.agent,
			graphId: feed.graphId,
		});
	});
}

function refreshStudioVersionDetailed(): void {
	if (studioVersionRefreshInflight) return;
	studioVersionRefreshInflight = (async () => {
		try {
			const status = await getStudioVersionStatusDetailed();
			cachedDetailedStudioVersion = status;
			broadcastStudioVersionChanged({ status });
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			console.warn(`[principal-studio] Studio npm version check failed: ${message}`);
			const status = getStudioVersionStatus();
			broadcastStudioVersionChanged({ status, error: message });
		} finally {
			studioVersionRefreshInflight = null;
		}
	})();
}

function refreshGraphifyStatusDetailed(): void {
	if (detailedRefreshInflight) return;
	detailedRefreshInflight = (async () => {
		try {
			const status = withGraphifyCliBusy(await getGraphifyStatusDetailed());
			cachedDetailedGraphifyStatus = status;
			broadcastGraphifyChanged({ kind: "cli", status });
		} catch (err) {
			console.warn(
				`[principal-studio] graphify PyPI check failed: ${(err as Error).message}`,
			);
			// Still push local status so the modal stops spinning.
			const status = withGraphifyCliBusy(getGraphifyStatus());
			broadcastGraphifyChanged({ kind: "cli", status });
		} finally {
			detailedRefreshInflight = null;
		}
	})();
}

async function startGraphifyCliJob(
	action: "install" | "update" | "uninstall",
): Promise<{
	ok: boolean;
	error?: string;
	bin?: string;
	started?: boolean;
	status?: GraphifyCliStatus;
}> {
	if (graphifyCliBusy) {
		return {
			ok: true,
			started: true,
			status: withGraphifyCliBusy(
				cachedDetailedGraphifyStatus ?? getGraphifyStatus(),
			),
		};
	}

	// Already installed: install is a sync no-op.
	if (action === "install" && resolveGraphifyBin()) {
		const status = withGraphifyCliBusy(
			cachedDetailedGraphifyStatus ?? getGraphifyStatus(),
		);
		refreshGraphifyStatusDetailed();
		return { ok: true, bin: status.bin ?? undefined, status };
	}

	graphifyCliBusy = action;
	const busyStatus = withGraphifyCliBusy(getGraphifyStatus());
	broadcastGraphifyChanged({ kind: "cli", status: busyStatus });

	void (async () => {
		try {
			const result =
				action === "install"
					? await installGraphify()
					: action === "update"
						? await updateGraphify()
						: await uninstallGraphify();
			graphifyCliBusy = null;
			const status = withGraphifyCliBusy(
				result.status ?? (await getGraphifyStatusDetailed()),
			);
			cachedDetailedGraphifyStatus = status;
			if (!result.ok) {
				broadcastGraphifyChanged({
					kind: "cli",
					status,
					error: result.error ?? `${action} failed`,
				});
				console.error(
					`[principal-studio] graphify ${action} failed: ${result.error}`,
				);
				return;
			}
			broadcastGraphifyChanged({ kind: "cli", status });
			broadcastGraphifyChanged({ kind: "repos" });
		} catch (err) {
			graphifyCliBusy = null;
			const status = withGraphifyCliBusy(getGraphifyStatus());
			cachedDetailedGraphifyStatus = status;
			broadcastGraphifyChanged({
				kind: "cli",
				status,
				error: err instanceof Error ? err.message : String(err),
			});
			console.error(
				`[principal-studio] graphify ${action} failed: ${(err as Error).message}`,
			);
		}
	})();

	return { ok: true, started: true, status: busyStatus };
}

function refreshOpencodeV2StatusDetailed(): void {
	if (opencodeV2RefreshInflight) return;
	opencodeV2RefreshInflight = (async () => {
		try {
			const status = withOpencodeV2CliBusy(await getOpencodeV2StatusDetailed());
			cachedDetailedOpencodeV2Status = status;
			broadcastOpencodeV2Changed({ status });
		} catch (err) {
			const status = withOpencodeV2CliBusy(getOpencodeV2Status());
			broadcastOpencodeV2Changed({
				status,
				error: err instanceof Error ? err.message : String(err),
			});
		} finally {
			opencodeV2RefreshInflight = null;
		}
	})();
}

async function startOpencodeV2CliJob(
	action: "install" | "update",
): Promise<{
	ok: boolean;
	error?: string;
	bin?: string;
	started?: boolean;
	status?: OpencodeV2Status;
}> {
	if (opencodeV2CliBusy) {
		return {
			ok: true,
			started: true,
			status: withOpencodeV2CliBusy(
				cachedDetailedOpencodeV2Status ?? getOpencodeV2Status(),
			),
		};
	}

	if (action === "install" && resolveOpencode2Bin()) {
		const status = withOpencodeV2CliBusy(
			cachedDetailedOpencodeV2Status ?? getOpencodeV2Status(),
		);
		refreshOpencodeV2StatusDetailed();
		return { ok: true, bin: status.bin ?? undefined, status };
	}

	if (action === "update" && !resolveOpencode2Bin()) {
		return {
			ok: false,
			error: "opencode2 is not installed",
			status: withOpencodeV2CliBusy(getOpencodeV2Status()),
		};
	}

	opencodeV2CliBusy = action;
	const busyStatus = withOpencodeV2CliBusy(getOpencodeV2Status());
	broadcastOpencodeV2Changed({ status: busyStatus });

	void (async () => {
		try {
			const result =
				action === "install" ? await installOpencodeV2() : await updateOpencodeV2();
			opencodeV2CliBusy = null;
			const status = withOpencodeV2CliBusy(
				result.status ?? (await getOpencodeV2StatusDetailed()),
			);
			cachedDetailedOpencodeV2Status = status;
			if (!result.ok) {
				broadcastOpencodeV2Changed({
					status,
					error: result.error ?? `${action} failed`,
				});
				console.error(
					`[principal-studio] opencode2 ${action} failed: ${result.error}`,
				);
				return;
			}
			broadcastOpencodeV2Changed({ status });
		} catch (err) {
			opencodeV2CliBusy = null;
			const status = withOpencodeV2CliBusy(getOpencodeV2Status());
			cachedDetailedOpencodeV2Status = status;
			broadcastOpencodeV2Changed({
				status,
				error: err instanceof Error ? err.message : String(err),
			});
			console.error(
				`[principal-studio] opencode2 ${action} failed: ${(err as Error).message}`,
			);
		}
	})();

	return { ok: true, started: true, status: busyStatus };
}

/**
 * Carry a model's verified pin forward for repos whose anchored files did not
 * move.
 *
 * This is a write on a read path, so it is deliberately narrow: it fires only
 * for a repo whose measured `committed` list came back empty, and only when
 * that list was actually measured. An absent list means "unknown", never
 * "clean", and promoting on unknown would be the exact false claim this whole
 * mechanism exists to avoid.
 *
 * `stampVerifiedCommits` preserves `updatedAt` (it spreads the existing record),
 * which matters: bumping it would invalidate the saved audit fingerprint and
 * make every stored audit read as stale.
 *
 * A failure here must not take down the overview pass — the snapshot the caller
 * already holds stays correct either way, since the pin it reported was the
 * pre-promotion one and the next refresh will show the new one.
 */
async function applyAutoRePin(
	graphId: string,
	snapshot: ModelProvenanceSnapshot,
	full?: {
		components: ReadonlyArray<{ alias: string; file?: string; purl?: string }>;
		trails?: ReadonlyArray<{
			steps?: ReadonlyArray<{
				file?: string;
				purl?: string;
				from?: string;
				to?: string;
			}>;
		}>;
	} | null,
): Promise<void> {
	if (!full) return;
	const plan = await planAutoRePin(
		{
			createdAtCommits: snapshot.createdAtCommits,
			verifiedAtCommits: snapshot.verifiedAtCommits,
			components: full.components,
			trails: full.trails,
		},
		snapshot.anchorChanges,
	);
	const applied: Record<string, string> = {};
	for (const [purl, outcome] of Object.entries(plan)) {
		if (outcome.status === "applied" && outcome.commit) applied[purl] = outcome.commit;
	}
	// Nothing to do is the common case; do not rewrite the record for it.
	if (Object.keys(applied).length === 0) return;
	try {
		await stampVerifiedCommits(graphId, applied);
	} catch {
		/* a stale pin is recoverable; failing the overview pass is not */
	}
}

/** Normalize a purl subpath to a repo-root-relative path, rejecting anything
 *  that escapes the root. The purl spec forbids `.`/`..` segments, so we reject
 *  rather than normalize-and-hope — the result is later joined onto a real
 *  clone dir. Mirrors the electron-app's `resolvePurlLink` guard. */
function safeSubpath(subpath: string): string | null {
	if (subpath.startsWith("/")) return null;
	const parts: string[] = [];
	for (const seg of subpath.split("/")) {
		if (seg === "" || seg === ".") continue;
		if (seg === "..") return null; // traversal — reject
		parts.push(seg);
	}
	return parts.length > 0 ? parts.join("/") : null;
}

/**
 * Request handlers for one window. Detached windows see only their own tabs
 * and stamp `currentRequestWindowId` for the duration of each handler's
 * synchronous prefix, so tab-creating handlers place new tabs in the window
 * that asked (see `placeNewTab`).
 */
function requestsForWindow(getWindowId: () => number | null): RequestHandlers {
	const scoped: RequestHandlers = {
		...requests,
		listTabs: () => listTabsFor(getWindowId()),
		setActiveTab: ({ id }) => setActiveTabFor(getWindowId(), id),
		detachTab: ({ id, dropPoint }) => detachTab(id, getWindowId(), dropPoint),
	};
	const wrapped: Record<string, (params: unknown) => unknown> = {};
	for (const [name, handler] of Object.entries(scoped) as [
		string,
		(params: unknown) => unknown,
	][]) {
		wrapped[name] = (params: unknown) => {
			currentRequestWindowId = getWindowId();
			try {
				return handler(params);
			} finally {
				currentRequestWindowId = null;
			}
		};
	}
	return wrapped as unknown as RequestHandlers;
}

function createWindowRpc(getWindowId: () => number | null) {
	return BrowserView.defineRPC<StudioRPC>({
		maxRequestTime: 5000,
		handlers: {
			requests: requestsForWindow(getWindowId),
			messages: {},
		},
	});
}

/** Send a host→renderer message to the main window and every detached window. */
function sendToAllWindows(message: keyof StudioMessages, payload: unknown): void {
	const targets = [rpc, ...Array.from(detachedWindows.values(), (entry) => entry.rpc)];
	for (const target of targets) {
		try {
			(target.send as unknown as Record<string, (p: unknown) => void>)[message](payload);
		} catch (err) {
			console.warn(
				`[principal-studio] could not notify renderer (${message}): ${(err as Error).message}`,
			);
		}
	}
}

/** Push live last-event updates for the watched opencode sessions to the
 *  renderer's server-session list. The listener comes from server-sessions.ts;
 *  this is the module-scoped sender wired in setServerEventWatch. */
function broadcastServerEvents(sessions: ServerSessionRow[]): void {
	sendToAllWindows("serverEventsChanged", { sessions });
}

function broadcastTabsChanged(focusTabId?: string): void {
	sendToAllWindows("tabsChanged", { focusTabId });
}

// ---------------------------------------------------------------------------
// IPC handoff + server
// ---------------------------------------------------------------------------

function bootMessage(): LoadTourMessage | null {
	const initialMode = resolveMode();
	const initialTourFile = resolveTourFilePath();
	if (!initialTourFile) return null;
	const initialRepoRoot = resolveRepoRoot(initialTourFile);
	const msg: LoadTourMessage = {
		kind: "LOAD_TOUR",
		tourFile: initialTourFile,
		mode: initialMode,
	};
	if (initialRepoRoot) msg.repoRoot = initialRepoRoot;
	const repoOwner = process.env["TOUR_REPO_OWNER"];
	if (repoOwner) msg.repoOwner = repoOwner;
	const repoName = process.env["TOUR_REPO_NAME"];
	if (repoName) msg.repoName = repoName;
	const repoPurl = process.env["TOUR_REPO_PURL"];
	if (repoPurl) msg.repoPurl = repoPurl;
	return msg;
}

const initialMessage = bootMessage();
if (initialMessage) {
	const handed = await handoffToRunning(initialMessage);
	if (handed) {
		console.log("[principal-studio] handed off to running instance");
		process.exit(0);
	}
	// Become server. Seed the first tab from boot args before the window opens
	// so the renderer's first listTabs call sees it.
	addTabFromMessage(initialMessage);
}

// CLI `subsystem-model create/open` cold-start: open a stored model by id.
// Same handoff pattern as TOUR_FILE — if Studio is already up, open there and
// exit; otherwise seed a subsystem-model tab before the window appears.
const bootSubsystemModelId = (process.env["SUBSYSTEM_MODEL_ID"] ?? "").trim();
if (bootSubsystemModelId) {
	const handed = await handoffToRunning({
		kind: "LOAD_SUBSYSTEM_GRAPH",
		graphId: bootSubsystemModelId,
	});
	if (handed) {
		console.log("[principal-studio] handed off subsystem model to running instance");
		process.exit(0);
	}
	await openSubsystemModelTab(bootSubsystemModelId);
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

const browserWindow = new BrowserWindow({
	title: "Principal AI",
	url: "views://mainview/index.html",
	rpc,
	// Initial frame is just the fallback the window briefly opens at before we
	// maximize it below; it's also what `unmaximize` restores to.
	frame: { width: 1200, height: 800, x: 100, y: 100 },
	// Keep activation consistent in dev and release: an inactive Studio window
	// can still appear in front of the editor after a dev-host restart.
	activate: true,
});

// Open filling the screen's work area. We maximize rather than hardcode a size
// so it adapts to whatever display the user is on; `setFullScreen(true)` would
// instead push it into the borderless macOS fullscreen space, which isn't what
// we want for a windowed viewer.
browserWindow.maximize();

function closeTabById(id: string): { ok: boolean; error?: string } {
	if (isPermanentTabId(id)) {
		return { ok: false, error: "permanent tab cannot be closed" };
	}
	if (!tabs.has(id)) return { ok: false, error: `unknown tab: ${id}` };
	const windowId = tabWindows.windowOf(id);
	tabs.delete(id);
	tabWindows.forget(id);
	// If the renderer was on this tab, the renderer picks its own fallback on
	// the next refresh. We only keep the host's resume suggestion valid.
	if (windowId === null) {
		if (suggestedTabId === id) {
			const remaining = mainTabIds();
			suggestedTabId = remaining[remaining.length - 1] ?? LIBRARY_TAB_ID;
		}
	} else {
		closeDetachedWindowIfEmpty(windowId);
	}
	broadcastTabsChanged();
	return { ok: true };
}

// ---------------------------------------------------------------------------
// Detached tab windows
// ---------------------------------------------------------------------------

/** Tabs and resume suggestion for one window (`null` = the main window). */
function listTabsFor(windowId: number | null): StudioRequests["listTabs"]["response"] {
	const visible = Array.from(tabs.values()).filter(
		(tab) => tabWindows.windowOf(tab.id) === windowId,
	);
	return {
		tabs: visible.map(summarize),
		suggestedActiveTabId:
			windowId === null
				? suggestedTabId
				: (tabWindows.suggestion(windowId) ?? visible[0]?.id ?? ""),
		windowRole: windowId === null ? "main" : "detached",
	};
}

function setActiveTabFor(
	windowId: number | null,
	id: string,
): { ok: boolean; error?: string } {
	// The renderer owns the on-screen tab and switches instantly; this just
	// records the switch as the host's resume suggestion (served back through
	// listTabs if the webview reloads) and, for permanent tabs, persists it so
	// the next launch reopens on it. No broadcast — the renderer already
	// applied the change locally.
	if (!tabs.has(id)) return { ok: false, error: `unknown tab: ${id}` };
	if (tabWindows.windowOf(id) !== windowId) {
		return { ok: false, error: `tab ${id} is hosted by another window` };
	}
	if (windowId !== null) {
		tabWindows.suggest(windowId, id);
		return { ok: true };
	}
	suggestedTabId = id;
	// Transient tabs (tours, models) do not survive a restart, so only
	// permanent ones are worth restoring.
	if (isPermanentTabId(id) && viewerSettings.lastActiveTabId !== id) {
		viewerSettings = patchViewerSettings(viewerSettings, {
			lastActiveTabId: id,
		});
	}
	return { ok: true };
}

/** Frame for a new detached window: under the drop point on its display, or
 *  offset from the main window when the request carried no point. */
function detachedWindowFrame(
	dropPoint: { screenX: number; screenY: number } | undefined,
): { x: number; y: number; width: number; height: number } {
	const point =
		dropPoint &&
		Number.isFinite(dropPoint.screenX) &&
		Number.isFinite(dropPoint.screenY)
			? { x: dropPoint.screenX, y: dropPoint.screenY }
			: null;
	const displays = Screen.getAllDisplays();
	const display =
		(point ? displayNearestPoint(displays, point) : null) ??
		displays.find((d) => d.isPrimary) ??
		displays[0] ??
		Screen.getPrimaryDisplay();
	if (point) return placeWindowAtDropPoint(point, DETACHED_WINDOW_SIZE, display.workArea);
	const main = browserWindow.getFrame();
	return placeWindowAtDropPoint(
		{ x: main.x + main.width / 2, y: main.y + 80 },
		DETACHED_WINDOW_SIZE,
		display.workArea,
	);
}

/**
 * Move a transient tab into its own window. The host keeps owning the tab:
 * only its window assignment changes, and every window re-reads its list on
 * the broadcast. If the new webview fails to load nothing is lost — closing
 * the window hands its tabs back to the main window.
 */
function detachTab(
	id: string,
	fromWindowId: number | null,
	dropPoint?: { screenX: number; screenY: number },
): { ok: boolean; windowId?: number; error?: string } {
	if (isPermanentTabId(id)) {
		return { ok: false, error: "permanent tab cannot be detached" };
	}
	const tab = tabs.get(id);
	if (!tab) return { ok: false, error: `unknown tab: ${id}` };
	if (tabWindows.windowOf(id) !== fromWindowId) {
		return { ok: false, error: `tab ${id} is hosted by another window` };
	}

	const handle = { id: null as number | null };
	const windowRpc = createWindowRpc(() => handle.id);
	let window: BrowserWindow;
	try {
		window = new BrowserWindow({
			title: tab.title,
			// No URL fragment: this electrobun's views:// handler maps the whole
			// URL to a file path, so "#detached" would 404. The role rides in
			// via preload instead, so the first paint already omits the header.
			url: "views://mainview/index.html",
			preload: 'window.__studioWindowRole = "detached";',
			rpc: windowRpc,
			frame: detachedWindowFrame(dropPoint),
			activate: true,
		});
	} catch (err) {
		return { ok: false, error: `could not open window: ${(err as Error).message}` };
	}
	handle.id = window.id;
	detachedWindows.set(window.id, { window, rpc: windowRpc });
	tabWindows.assign(id, window.id);
	tabWindows.suggest(window.id, id);
	if (fromWindowId === null) {
		if (suggestedTabId === id) {
			const remaining = mainTabIds();
			suggestedTabId = remaining[remaining.length - 1] ?? LIBRARY_TAB_ID;
		}
	} else {
		closeDetachedWindowIfEmpty(fromWindowId);
	}

	window.on("close", () => {
		if (!detachedWindows.has(window.id)) return;
		detachedWindows.delete(window.id);
		// Whatever the window still hosted comes back to the main window.
		const returned = tabWindows.closeWindow(window.id);
		const focus = returned[0];
		if (focus !== undefined) suggestedTabId = focus;
		broadcastTabsChanged(focus);
	});

	console.log(`[principal-studio] tab ${id} detached into window ${window.id}`);
	broadcastTabsChanged(id);
	return { ok: true, windowId: window.id };
}

/** Move a detached tab back into the main window. */
function attachTab(id: string): { ok: boolean; error?: string } {
	if (!tabs.has(id)) return { ok: false, error: `unknown tab: ${id}` };
	const fromWindowId = tabWindows.windowOf(id);
	if (fromWindowId === null) return { ok: true };
	tabWindows.release(id);
	suggestedTabId = id;
	closeDetachedWindowIfEmpty(fromWindowId);
	broadcastTabsChanged(id);
	try {
		browserWindow.focus();
	} catch (err) {
		console.warn(`[principal-studio] could not focus window: ${(err as Error).message}`);
	}
	return { ok: true };
}

/** A detached window with no tabs left has nothing to show; close it. */
function closeDetachedWindowIfEmpty(windowId: number): void {
	if (tabWindows.tabsIn(windowId).length > 0) return;
	const entry = detachedWindows.get(windowId);
	if (!entry) return;
	detachedWindows.delete(windowId);
	tabWindows.closeWindow(windowId);
	try {
		entry.window.close();
	} catch (err) {
		console.warn(`[principal-studio] could not close window ${windowId}: ${(err as Error).message}`);
	}
}

/** Bring forward whichever window hosts `tabId`. */
function focusWindowForTab(tabId: string): void {
	const windowId = tabWindows.windowOf(tabId);
	const target =
		(windowId === null ? null : detachedWindows.get(windowId)?.window) ?? browserWindow;
	try {
		target.focus();
	} catch (err) {
		console.warn(`[principal-studio] could not focus window: ${(err as Error).message}`);
	}
}

// Application menu — without one macOS has no Cmd+Q binding and no way to
// surface Cmd+W to close the active tab. We keep the viewer chrome lean; the
// Edit menu's native roles are what wire Cmd+C/V into the webviews' clipboard.
ApplicationMenu.setApplicationMenu([
	{
		submenu: [
			{ role: "about", label: "About Subsystems Studio" },
			{ type: "separator" },
			{ role: "hide" },
			{ role: "hideOthers" },
			{ role: "showAll" },
			{ type: "separator" },
			{ role: "quit", accelerator: "CommandOrControl+Q" },
		],
	},
	{
		label: "Edit",
		submenu: [
			{ role: "undo" },
			{ role: "redo" },
			{ type: "separator" },
			{ role: "cut" },
			{ role: "copy" },
			{ role: "paste" },
			{ role: "selectAll" },
		],
	},
	{
		label: "File",
		submenu: [
			{
				label: "Close Tab",
				action: "closeActiveTab",
				accelerator: "CommandOrControl+W",
			},
			{ role: "close", label: "Close Window", accelerator: "Shift+CommandOrControl+W" },
		],
	},
]);

ApplicationMenu.on("application-menu-clicked", (event) => {
	// Electrobun wraps the payload — `{ data: { action, id?, data? } }`.
	const action = (event as { data?: { action?: string } }).data?.action;
	if (action === "closeActiveTab") closeTabById(suggestedTabId);
});

console.log("[principal-studio] window opened");

startIpcServer(async (msg) => {
	try {
		if (msg.kind === "FOCUS") {
			// Bare bring-to-front (e.g. `principal-ai open-studio`) — no tab change.
			try {
				browserWindow.focus();
			} catch (err) {
				console.warn(`[principal-studio] could not focus window: ${(err as Error).message}`);
			}
			return { ok: true };
		}
		if (msg.kind === "ACTIVATE_TAB") {
			// Bring a running viewer to a permanent tab (e.g. the CLI's
			// `principal-ai agent-sessions`). The host suggests the focus; the
			// renderer applies it to its own active-tab state. CLI activation
			// forces the tab into the strip even if settings currently hide it.
			if (!isPermanentTabId(msg.tabId)) {
				return { ok: false, error: `unknown permanent tab: ${msg.tabId}` };
			}
			ensurePermanentTab(msg.tabId);
			suggestedTabId = msg.tabId;
			broadcastTabsChanged(msg.tabId);
			try {
				browserWindow.focus();
			} catch (err) {
				console.warn(`[principal-studio] could not focus window: ${(err as Error).message}`);
			}
			return { ok: true };
		}
		if (msg.kind === "LOAD_SUBSYSTEM_GRAPH") {
			const tabId = await openSubsystemModelTab(msg.graphId);
			if (!tabId) return { ok: false, error: `unknown graph: ${msg.graphId}` };
			focusWindowForTab(tabId);
			return { ok: true };
		}
		const tabId = addTabFromMessage(msg);
		broadcastTabsChanged(tabId);
		try {
			browserWindow.focus();
		} catch (err) {
			console.warn(`[principal-studio] could not focus window: ${(err as Error).message}`);
		}
		return { ok: true };
	} catch (err) {
		return { ok: false, error: (err as Error).message };
	}
});

// HTTP server for agent communication (subsystem graphs, etc.)
const maintenanceOutcomeSender = createMaintenanceOutcomeSender({
	store: maintenanceRuns,
	onError: () => console.warn("[principal-studio] Maintenance outcome delivery is unavailable; inspect maintenance status."),
});
maintenanceOutcomeSender.start();
setSubsystemModelChangeListener(broadcastSubsystemModelChanged);
setC4SketchChangeListener(broadcastC4SketchChanged);
setPackageGraphChangeListener(broadcastPackageGraphChanged);
onRepoMonitorChanged(broadcastRepoMonitorChanged);
process.on("exit", () => void shutdownRepoMonitor());
void startSubsystemModelDirWatcher().then(() => {
	console.log("[principal-studio] watching ~/.principal/subsystem-models for changes");
});
void startC4SketchDirWatcher().then(() => {
	console.log("[principal-studio] watching ~/.principal/c4-sketches for changes");
});
void startPackageGraphDirWatcher().then(() => {
	console.log("[principal-studio] watching ~/.principal/package-graphs for changes");
});
setAgentWalkthroughEventHandler((graphId, event) => {
	// `open-model` opens the tab. The view replays the buffered events on mount,
	// so a push that lands before it subscribes is not lost.
	if (event.kind === "open-model") void openAgentWalkthroughTab(graphId);
	broadcastAgentWalkthroughEvent({ graphId, event });
});
startHttpServer(
	async (graphId) => {
		const tabId = await openSubsystemModelTab(graphId);
		if (!tabId) return { ok: false, error: `unknown graph: ${graphId}` };
		focusWindowForTab(tabId);
		return { ok: true, tabId };
	},
	async (graphId) => deleteGraphAndCloseTabs(graphId),
	async (opts) => {
		const tabId = await openSubsystemShowcaseTab(opts);
		if (!tabId) return { ok: false, error: "no known models in the given ids" };
		try {
			browserWindow.focus();
		} catch (err) {
			console.warn(`[principal-studio] could not focus window: ${(err as Error).message}`);
		}
		return { ok: true, tabId };
	},
	(graphId, pendingCount) => {
		broadcastSubsystemModelProposalsChanged({ graphId, pendingCount });
	},
	{
		plan: (graphId) => planMaintainForModel(graphId),
		start: (graphId, opts) =>
			startMaintainSubsystemModel(graphId, { model: opts.model }),
		isRunning: (graphId) => maintainingGraphIds.has(graphId),
	},
	async (graphId, source) => {
		const tabId = await openSubsystemC4Tab(graphId, source);
		if (!tabId) return { ok: false, error: `unknown graph: ${graphId}` };
		focusWindowForTab(tabId);
		return { ok: true, tabId };
	},
	async (sketchId) => {
		const tabId = await openC4SketchTab(sketchId);
		if (!tabId) return { ok: false, error: `unknown sketch: ${sketchId}` };
		focusWindowForTab(tabId);
		return { ok: true, tabId };
	},
	async (sketchId) => deleteC4SketchAndCloseTabs(sketchId),
	openRemoteModelsTab,
	settingsHandlers,
	{
		open: async (packageGraphId) => {
			const tabId = await openPackageGraphTab(packageGraphId);
			if (!tabId) return { ok: false, error: `unknown package graph: ${packageGraphId}` };
			focusWindowForTab(tabId);
			return { ok: true, tabId };
		},
		delete: deletePackageGraphAndCloseTabs,
	},
);

/**
 * Persist a settings patch and re-sync everything that reads settings
 * (permanent tabs, the regular-audit scheduler). Shared by the renderer IPC
 * and the loopback HTTP API so both paths behave identically.
 */
function applySettingsPatch(patch: PartialViewerSettings): ViewerSettings {
	const activeThemeBefore = JSON.stringify({
		name: viewerSettings.selectedTheme,
		overrides: viewerSettings.themeOverrides[viewerSettings.selectedTheme] ?? {},
	});
	viewerSettings = patchViewerSettings(viewerSettings, patch);
	const activeThemeAfter = JSON.stringify({
		name: viewerSettings.selectedTheme,
		overrides: viewerSettings.themeOverrides[viewerSettings.selectedTheme] ?? {},
	});
	if (activeThemeAfter !== activeThemeBefore) broadcastThemeChanged();
	const prevSuggested = suggestedTabId;
	syncPermanentTabs(viewerSettings);
	regularAuditScheduler.sync(viewerSettings);
	broadcastTabsChanged(
		suggestedTabId !== prevSuggested ? suggestedTabId : undefined,
	);
	return viewerSettings;
}

function broadcastThemeChanged(): void {
	sendToAllWindows("themeChanged", {
		themeName: viewerSettings.selectedTheme,
		theme: resolveStudioTheme(
			viewerSettings.selectedTheme,
			viewerSettings.themeOverrides[viewerSettings.selectedTheme],
		),
	});
}
