/**
 * Storybook stand-in for `src/mainview/rpc.ts`.
 *
 * The real module constructs `new Electrobun.Electroview(...)` at import time
 * (rpc.ts:165), which requires the electrobun host bridge. The Storybook config
 * (`.storybook/main.ts`) redirects every relative `../rpc` / `./rpc` import to
 * this file, so components render against canned RPC responses instead.
 *
 * Stories seed the in-memory store with `mockProposals(...)`; accept / reject /
 * score mutate it so the modal behaves like the real one (it closes once the
 * last pending proposal resolves). Subscriber sets and helpers mirror the real
 * module's exports so any component that imports them still resolves.
 */
import type {
	OllamaConfigureOutcome,
	PartialViewerSettings,
	RepoMonitorDiagnostics,
	SubsystemComponent,
	SubsystemModelProposal,
	ViewerSettings,
  ConstructInventoryRepo,
  MergedPullRequest,
  MergedPullRequestRepo,
  PullRequestModelLink,
  RepoCommit,
} from "../../src/shared/contract";
import type { AgentWalkthroughEvent } from "../../src/shared/agentWalkthroughEvents";
import type { ConstructTimelineMeta, ConstructTimelineSummary, ConstructTimelineFileSnapshot, ConstructTimelineCommit } from "../../src/shared/construct-timeline";

type RpcRequest = Record<string, (params?: unknown) => Promise<unknown>>;
export const constructLoadCalls = { graphInventory: 0, graphify: 0, packages: 0, timelineExtensions: 0 };

/** Minimal model components so a construct proposal can render its node. */
const MODEL_COMPONENTS: SubsystemComponent[] = [
	{
		alias: "tab-registry",
		name: "tabs",
		construct: "store",
		file: "packages/subsystems-studio/src/bun/index.ts",
		symbol: "tabs",
		purl: "pkg:github/principal-ai/subsystem-modeling",
		purpose: "Holds open tab states keyed by id.",
	},
	{
		alias: "open-stamp",
		name: "touchSubsystemModelOpened",
		construct: "function",
		file: "packages/subsystems-studio/src/bun/subsystem-model-store.ts",
		symbol: "touchSubsystemModelOpened",
		purl: "pkg:github/principal-ai/subsystem-modeling",
	},
	{
		alias: "store-read",
		name: "getSubsystemModel",
		construct: "function",
		file: "packages/subsystems-studio/src/bun/subsystem-model-store.ts",
		symbol: "getSubsystemModel",
		purl: "pkg:github/principal-ai/subsystem-modeling",
	},
];

export const reloadSubscribers = new Set<(focusTabId?: string) => void>();
export const sessionRefreshers = new Set<(sessionIds: string[]) => void>();
export const libraryRefreshers = new Set<() => void>();
export const serverEventSubscribers = new Set<unknown>();
export const graphifyChangeSubscribers = new Set<unknown>();
export const packageLayersChangeSubscribers = new Set<unknown>();
export const studioVersionChangeSubscribers = new Set<unknown>();
export const opencodeV2ChangeSubscribers = new Set<unknown>();
export const opencodeV2ProbeChangeSubscribers = new Set<unknown>();
export const opencodeLiveFeedSubscribers = new Set<unknown>();
export const maintainLivePanelSubscribers = new Set<unknown>();
export const subsystemModelChangeSubscribers = new Set<unknown>();
export const subsystemModelProposalsChangeSubscribers = new Set<unknown>();
export const agentWalkthroughEventSubscribers = new Set<
  (payload: { graphId: string; event: AgentWalkthroughEvent }) => void
>();
export const subsystemModelMaintainChangeSubscribers = new Set<unknown>();
export const subsystemModelRunsChangeSubscribers = new Set<unknown>();
export const regularAuditChangeSubscribers = new Set<unknown>();
export const repoMonitorChangeSubscribers = new Set<unknown>();

/** The Subsystems map and merged-PRs map react immediately when this flag changes. */
export const showFailedRepoCityCardsSubscribers = new Set<(enabled: boolean) => void>();

export function refreshLibrary(): void {}

let store: SubsystemModelProposal[] = [];
let mergedPullRequestRepos: MergedPullRequestRepo[] = [];
let mergedPullRequests: MergedPullRequest[] = [];
let pullRequestModelLinks: PullRequestModelLink[] = [];
let repoCommits: RepoCommit[] = [];

function pending(): SubsystemModelProposal[] {
  return store.filter((p) => p.status === "pending");
}

function proposalId(params: unknown): string {
  return (params as { proposalId?: string } | undefined)?.proposalId ?? "";
}

let viewerSettings: ViewerSettings = {
  selectedTheme: "slateNeon",
  themeOverrides: {},
  defaultTabs: {
    sessions: true,
    maintenanceSessions: true,
    tours: true,
    graphify: false,
    packageLayers: false,
    subsystems: true,
    sharedSubsystems: true,
    constructs: false,
    maintenance: false,
    opencodeV2: false,
    mergedPullRequests: false,
    recentCommits: false,
  },
  showFailedRepoCityCards: false,
  autoAcceptSubsystemModelProposals: false,
  autoAcceptSubsystemModelConfidenceThreshold: 0.9,
  subsystemMaintainerModel: "opencode-go/deepseek-v4-flash",
  regularAuditEnabled: true,
  regularAuditIntervalMinutes: 5,
  autoApplyAuditFixes: true,
  typesafeApiKey: null,
  secondOpinionProvider: "typesafe",
  ollamaBaseUrl: null,
  ollamaJudgeModel: null,
  maintenanceRepoKey: "principal-ai/subsystem-modeling",
  lastActiveTabId: null,
};

/** Models returned by `getSubsystemModel` for a given graph id (see `mockSubsystemModels`). */
const seededModels = new Map<string, unknown>();
/** The host's per-model walkthrough event buffer (see `mockAgentWalkthroughBuffer`). */
const walkthroughBuffers = new Map<string, AgentWalkthroughEvent[]>();

const request: RpcRequest = {
  getRepoFileTree: async (params) => {
    const purl = (params as { purl?: string }).purl ?? "";
    const failure = [...repoFileTreeFailures.entries()].find(([key]) => purl.includes(key));
    if (failure) return { files: [], error: failure[1] };
    const files = purl.includes("file-city")
      ? ["packages/file-city-react/src/camera.ts", "packages/file-city-react/src/city.tsx", "packages/file-city-react/src/layout.ts"]
      : purl.includes("/docs")
        ? ["README.md", "docs/setup.md", "docs/contributing.md"]
        : ["packages/subsystems-studio/src/bun/merged-pull-requests.ts", "packages/subsystems-studio/src/mainview/views/MergedPullRequestsView.tsx", "packages/subsystems-studio/src/mainview/views/SubsystemModelsView.tsx", "packages/subsystems-studio/src/mainview/components/TabStrip.tsx"];
    return { files: files.map((path) => ({ path, size: 256 })) };
  },
  listMergedPullRequestRepos: async () => ({ repos: mergedPullRequestRepos }),
  listRepoCommits: async (params) => {
    const { owner, since } = params as { owner: string; since?: string };
    return {
      ok: true,
      commits: repoCommits.filter((commit) =>
        commit.owner.toLowerCase() === owner.toLowerCase() &&
        (!since || commit.committedAt.slice(0, 10) >= since),
      ),
      errors: [],
      truncatedRepos: [],
    };
  },
  listMergedPullRequests: async (params) => {
    const { owner, since, repo } = params as { owner: string; since?: string; repo?: string };
      return {
      ok: true,
      pullRequests: mergedPullRequests.filter((pr) =>
        pr.owner.toLowerCase() === owner.toLowerCase() &&
        (!repo || pr.repo.toLowerCase() === repo.toLowerCase()) &&
        (!since || pr.mergedAt.slice(0, 10) >= since),
      ),
      errors: [],
      truncatedRepos: [],
    };
  },
  listPullRequestModelLinks: async () => ({ links: pullRequestModelLinks }),
  linkSubsystemModelPullRequests: async () => ({ ok: true }),
  getUserIdentity: async () => ({ source: "gh", login: "octocat" }),
  searchMergedPullRequestsByAuthor: async (params) => {
    const { owner, since, author } = params as { owner: string; since: string; author: string };
    return {
      ok: true,
      pullRequests: mergedPullRequests.filter((pr) =>
        pr.owner.toLowerCase() === owner.toLowerCase() &&
        pr.author?.toLowerCase() === author.toLowerCase() &&
        pr.mergedAt.slice(0, 10) >= since,
      ),
      truncated: false,
    };
  },
  getMergedPullRequestFiles: async (params) => {
    const { owner, repo, number } = params as { owner: string; repo: string; number: number };
    const pullRequest = mergedPullRequests.find(
      (pr) => pr.owner === owner && pr.repo === repo && pr.number === number,
    );
    return pullRequest
      ? { ok: true, files: pullRequest.files ?? [], changes: pullRequest.changes }
      : { ok: false, error: "Pull request fixture not found." };
  },
  fastForwardRepo: async () => ({
    ok: true,
    branch: "main",
    upstream: "origin/main",
    before: "abc1234",
    after: "abc1234",
    moved: false,
    fetched: true,
  }),
  searchConstructRepositories: async (params) => {
    const query = (params as { query: string }).query.trim().toLowerCase();
    return { ok: true, repos: query && inventoryRepo &&
      `${inventoryRepo.repoKey}`.toLowerCase().includes(query) ? [inventoryRepo] : [] };
  },
  listVerifiedConstructs: async () => ({ ok: true, repos: [] }),
  listConstructInventory: async () => ({ ok: true, repos: inventoryRepo ? [inventoryRepo] : [] }),
  getConstructInventory: async () => (constructLoadCalls.graphInventory++, inventoryLoadingResponses-- > 0
    ? { ok: true, loading: true }
    : { ok: true, loading: false, repo: inventoryRepo }),
  ensureGraphifyGraph: async () => (constructLoadCalls.graphify++, { ok: false, error: "Graphify extraction is not run by this Storybook fixture." }),
  ensurePackageLayers: async () => (constructLoadCalls.packages++, { ok: true }),
  readSubsystemSpan: async () => ({ ok: true, text: "export function calculate() {\n  return 2;\n}", verified: true }),
  getConstructRepositoryInfo: async () => ({ ok: true, commits: 128, firstCommitAt: "2026-02-01T00:00:00Z", ageDays: 258 }),
  getConstructTimeline: async () => ({ ok: true, meta: timelineMeta, summary: timelineSummary }),
  getConstructTimelineHistory: async () => ({ ok: true, commits: timelineHistory ?? [...timelineFileSnapshots.keys()].map((sha, index) => ({
    sha, committedAt: `2026-10-${String(21 - index).padStart(2, "0")}T12:00:00Z`, subject: `Fixture commit ${index + 1}`,
  })) }),
  getConstructTimelineFiles: async (params) => ({
    ok: true, snapshot: timelineFileSnapshots.get((params as { sha: string }).sha) ?? { sha: (params as { sha: string }).sha, analyzed: false, coverageAvailable: false,
      files: [{ path: "src/calculate.ts", size: 200, kind: "file", status: "uncovered" }] },
  }),
  extendConstructTimeline: async (params) => {
    constructLoadCalls.timelineExtensions++;
    const { purl } = params as { purl: string };
    timelineMeta = {
      ...timelineMeta,
      version: 1, analyzerVersion: "construct-timeline-v1", purl,
      status: "running", updatedAt: new Date().toISOString(),
      events: timelineMeta?.events ?? 0, constructs: timelineMeta?.constructs ?? 0,
      elapsedMs: timelineMeta?.elapsedMs ?? 0, retainedBytes: timelineMeta?.retainedBytes ?? 0,
    };
    return { ok: true, meta: timelineMeta };
  },
  cancelConstructTimeline: async () => {
    if (timelineMeta) timelineMeta = { ...timelineMeta, status: "interrupted" };
    return { ok: true };
  },
  resetConstructTimeline: async () => {
    timelineMeta = undefined;
    timelineSummary = undefined;
    timelineFileSnapshots.clear();
    timelineHistory = undefined;
    return { ok: true };
  },
  assessConstructComplexity: async (params) => {
    const input = params as { file: string; contentHash: string };
    await new Promise((resolve) => setTimeout(resolve, 750));
    if (input.file === "error.ts") {
      return { ok: false, error: "Missing Jev API key — add your TypeSafe AI key in Settings → Second opinion." };
    }
    return {
      ok: true,
      result: {
        score: input.file === "complex.ts" ? 0.9 : input.file === "moderate.ts" ? 0.5 : 0.1,
        confidence: 0.85,
        model: "jev-latest",
        contentHash: input.contentHash,
        checkedAt: new Date().toISOString(),
      },
    };
  },
  listSubsystemModelProposals: async () => ({
    ok: true,
    proposals: pending(),
    pendingCount: pending().length,
  }),
  acceptSubsystemModelProposal: async (params) => {
    const id = proposalId(params);
    store = store.map((p) =>
      p.id === id ? { ...p, status: "accepted" as const } : p,
    );
    return { ok: true, proposal: store.find((p) => p.id === id) };
  },
  rejectSubsystemModelProposal: async (params) => {
    const id = proposalId(params);
    store = store.map((p) =>
      p.id === id ? { ...p, status: "rejected" as const } : p,
    );
    return { ok: true, proposal: store.find((p) => p.id === id) };
  },
  scoreSubsystemModelProposal: async (params) => {
    const id = proposalId(params);
    const target = store.find((p) => p.id === id);
    return { ok: true, proposal: target };
  },
  getSubsystemModel: async (params) => {
    const graphId = (params as { graphId?: string } | undefined)?.graphId;
    const seeded = graphId ? seededModels.get(graphId) : undefined;
    if (seeded) return { ok: true, graph: seeded };
    return { ok: true, graph: { components: MODEL_COMPONENTS } };
  },
  getAgentWalkthroughEvents: async (params) => {
    const graphId = (params as { graphId?: string } | undefined)?.graphId ?? "";
    return { ok: true, events: [...(walkthroughBuffers.get(graphId) ?? [])] };
  },
  // Settings — ViewerSettings shape the modal reads.
  getSettings: async () => viewerSettings,
  setSettings: async (params) => {
    const patch = (params as { settings?: PartialViewerSettings } | undefined)
      ?.settings;
    if (patch) {
      viewerSettings = {
        ...viewerSettings,
        ...patch,
        defaultTabs: {
          ...viewerSettings.defaultTabs,
          ...(patch.defaultTabs ?? {}),
        },
      };
    }
    return { ok: true, settings: viewerSettings };
  },
  openPromptTab: async () => ({ ok: true }),
  // Maintainer model picker.
  getSubsystemMaintainerModels: async () => ({
    ok: true,
    resolved: viewerSettings.subsystemMaintainerModel ?? "opencode/zen-free",
    source: viewerSettings.subsystemMaintainerModel ? "settings" : "free",
    configured: viewerSettings.subsystemMaintainerModel,
    models: [
      {
        ref: "opencode-go/deepseek-v4-flash",
        id: "deepseek-v4-flash",
        providerID: "opencode-go",
        name: "DeepSeek v4 Flash",
      },
      { ref: "opencode/zen-free", id: "zen-free", providerID: "opencode", name: "Zen Free" },
      { ref: "anthropic/claude-sonnet-4", id: "claude-sonnet-4", providerID: "anthropic", name: "Claude Sonnet 4" },
      ...opencodeOllamaModels.map((id) => ({ ref: `ollama/${id}`, id, providerID: "ollama", name: id })),
    ],
    credentialedModels: [
      {
        ref: "opencode-go/deepseek-v4-flash",
        id: "deepseek-v4-flash",
        providerID: "opencode-go",
        name: "DeepSeek v4 Flash",
      },
    ],
    freeModels: [
      { ref: "opencode/zen-free", id: "zen-free", providerID: "opencode", name: "Zen Free" },
    ],
    goModels: [
      {
        ref: "opencode-go/deepseek-v4-flash",
        id: "deepseek-v4-flash",
        providerID: "opencode-go",
        name: "DeepSeek v4 Flash",
      },
    ],
  }),
  // Ollama integration (Settings → Second opinion / Maintainer).
  getOllamaStatus: async () => ({ ok: true, status: ollamaStatus() }),
  configureOllama: async (params) => {
    const input = (params as {
      baseUrl?: string;
      agentModel?: string;
      judgeModel?: string | null;
      secondOpinionProvider?: "typesafe" | "ollama";
    } | undefined) ?? {};
    await new Promise((resolve) => setTimeout(resolve, 600));
    const applied: OllamaConfigureOutcome["applied"] = {};
    if (input.baseUrl) {
      viewerSettings = { ...viewerSettings, ollamaBaseUrl: input.baseUrl };
      applied.baseUrl = input.baseUrl;
    }
    if (input.judgeModel !== undefined) {
      viewerSettings = {
        ...viewerSettings,
        ollamaJudgeModel: input.judgeModel,
        secondOpinionProvider: input.secondOpinionProvider ?? "ollama",
      };
      applied.judgeModel = input.judgeModel;
      applied.secondOpinionProvider = viewerSettings.secondOpinionProvider;
    }
    if (input.agentModel) {
      viewerSettings = { ...viewerSettings, subsystemMaintainerModel: `ollama/${input.agentModel}` };
      opencodeOllamaModels = [...new Set([...opencodeOllamaModels, input.agentModel])];
      applied.agentModel = input.agentModel;
      applied.maintainerModel = `ollama/${input.agentModel}`;
      applied.opencodeConfig = { path: OPENCODE_CONFIG_PATH, changed: true };
      applied.opencodeRestarted = true;
      applied.opencodeCatalogHasModel = true;
    }
    return { ok: true, outcome: { applied, warnings: [], status: ollamaStatus() } };
  },
  probeJudge: async () => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    const ollama = viewerSettings.secondOpinionProvider === "ollama";
    return {
      ok: true,
      provider: viewerSettings.secondOpinionProvider,
      source: ollama ? `ollama/${viewerSettings.ollamaJudgeModel ?? "?"}` : "jev-latest",
      elapsedMs: ollama ? 14_200 : 1_800,
      verdict: "accurate",
      confidence: 0.96,
      risk: "Safe",
    };
  },  // Integration / CLI status pills.
  getGraphifyStatus: async () => ({ installed: true, serving: true }),
  getOpencodeV2Status: async () => ({
    installed: true,
    bin: "/Users/me/.opencode/bin/opencode2",
    conventionalBin: "/Users/me/.opencode/bin/opencode2",
    installCommand: "curl -fsSL https://opencode.ai/install | bash",
    installedVersion: "1.2.3",
    latestVersion: "1.2.3",
    updateAvailable: false,
    cliBusy: null,
  }),
  getOpencodeServerStatus: async () => ({
    running: true,
    url: "http://127.0.0.1:4096",
    version: "0.6.0",
  }),
  getGraphifyCli: async () => ({
    installed: true,
    bin: "/usr/local/bin/graphify",
    conventionalBin: "/usr/local/bin/graphify",
    installCommand: "npm i -g graphify",
    installedVersion: "0.5.0",
    latestVersion: "0.5.0",
    updateAvailable: false,
    cliBusy: null,
  }),
  installGraphify: async () => ({ ok: true }),
  updateGraphify: async () => ({ ok: true }),
  uninstallGraphify: async () => ({ ok: true }),
  installOpencodeV2: async () => ({ ok: true, status: await request["getOpencodeV2Status"]!() }),
  updateOpencodeV2: async () => ({ ok: true }),
  openExternal: async () => ({ ok: true }),
  updateStudio: async () => ({ ok: true }),
  analyzeSession: async () => ({ ok: true }),
  deleteAnalysis: async () => ({ ok: true }),
  auditSubsystemModel: async () => ({ ok: true }),
  getPendingAuditFixes: async () => ({ ok: true, groups: [] }),
  resolvePendingAuditFixes: async () => ({ ok: true, applied: 0 }),
  readFile: async () => ({ ok: true, content: "" }),
  // MaintenancePanel: aggregate overview + persisted runs.
  getMaintenanceOverview: async () => ({ ok: true, overview: mockOverview }),
  listSubsystemModelRuns: async () => ({ ok: true, runs: mockRuns }),
  getSubsystemModelBrief: async () => ({ ok: true, brief: "# Brief\n\nMock brief." }),
  openMaintainLive: async () => ({ ok: true }),
  openSubsystemModel: async () => ({ ok: true }),
  deleteSubsystemModelProposals: async () => ({ ok: true }),
  deleteAllSubsystemModelProposals: async () => ({ ok: true }),
  maintainSubsystemModel: async () => ({ ok: true, started: true }),
  auditSubsystemModels: async () => ({ ok: true }),
  getRegularAuditStatus: async () => ({
    enabled: true,
    running: false,
    intervalMinutes: 15,
    nextAuditAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  }),
  writeClipboard: async () => ({ ok: true }),
  // Settings → Repository monitor.
  getRepoMonitorStatus: async () => repoMonitorStatus,
  startRepoMonitor: async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    repoMonitorStatus = runningRepoMonitor();
    return { ok: true, status: repoMonitorStatus };
  },
  restartRepoMonitor: async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const fresh = runningRepoMonitor();
    if (fresh.state === "running") {
      fresh.startedAt = Date.now();
      fresh.pid = 48213;
    }
    repoMonitorStatus = fresh;
    return { ok: true, status: repoMonitorStatus };
  },
  rebuildRepoMonitorRepo: async () => ({ ok: true }),
};

function runningRepoMonitor(): RepoMonitorDiagnostics {
  const now = Date.now();
  return {
    state: "running",
    socketPath: "/Users/me/.principal/repo-monitor.sock",
    pid: 48201,
    version: "4.0.3",
    bundledVersion: "4.0.3",
    updateAvailable: false,
    protocolVersion: 1,
    nodeVersion: "v24.13.0",
    startedAt: now - 47 * 60_000,
    owner: "studio",
    clients: 2,
    watcherImpl: "parcel",
    watcherFallbackReason: null,
    memoryBytes: 182 * 1024 * 1024,
    cpuMs: 12_400,
    repos: [
      {
        path: "/Users/me/Developer/principal-ai/subsystem-modeling",
        isWatching: true,
        watchingMode: "minimal",
        watchReferenceCount: 2,
        fsMonitorEnabled: true,
        slices: {
          fileTree: { updatedAt: now - 3_000, version: 4, sha: "d1c016f86cbf", count: 1842, building: false },
          packages: { updatedAt: now - 180_000, version: 1, count: 5, building: false },
          gitStatus: { updatedAt: now - 3_000, version: 9, sha: "d1c016f86cbf", building: false },
          gitRemote: { updatedAt: now - 140 * 60_000, version: 1, building: false },
        },
      },
    ],
  };
}

let repoMonitorStatus: RepoMonitorDiagnostics = runningRepoMonitor();

/** Shape the Settings → Repository monitor pane for a story. */
export function mockRepoMonitorStatus(status: RepoMonitorDiagnostics): void {
  repoMonitorStatus = status;
}

export function mockMergedPullRequestData(
  repos: MergedPullRequestRepo[],
  pullRequests: MergedPullRequest[],
): void {
  mergedPullRequestRepos = repos;
  mergedPullRequests = pullRequests;
}

/** Seed PR → subsystem-model associations for the merge-tab badge/group stories. */
export function mockPullRequestModelLinks(links: PullRequestModelLink[]): void {
  pullRequestModelLinks = structuredClone(links);
}

export function mockRecentCommitData(
  repos: MergedPullRequestRepo[],
  commits: RepoCommit[],
): void {
  mergedPullRequestRepos = repos;
  repoCommits = commits;
}

/**
 * Make `getRepoFileTree` fail for purls containing each key, so stories can
 * show the failed-city cards (enable them first via the
 * `showFailedRepoCityCards` viewer setting).
 */
let repoFileTreeFailures = new Map<string, string>();
export function mockRepoFileTreeFailures(entries: ReadonlyMap<string, string>): void {
  repoFileTreeFailures = new Map(entries);
}

/** Flip the failed-city visibility flag the maps read from settings. */
export function mockShowFailedRepoCityCards(enabled: boolean): void {
  viewerSettings = { ...viewerSettings, showFailedRepoCityCards: enabled };
  for (const subscriber of showFailedRepoCityCardsSubscribers) subscriber(enabled);
}

let mockOverview: unknown = null;
const OPENCODE_CONFIG_PATH = "/Users/me/.config/opencode/opencode.json";
let opencodeOllamaModels: string[] = [];
const OLLAMA_MODELS = [
  { name: "qwen3.6:27b", capabilities: ["completion", "tools", "thinking"], toolcall: true, family: "qwen3", parameterSize: "27B", contextLength: 262_144 },
  { name: "qwen2.5-coder:7b", capabilities: ["completion", "tools"], toolcall: true, family: "qwen2", parameterSize: "7.6B", contextLength: 32_768 },
  { name: "llama3.2:latest", capabilities: ["completion", "tools"], toolcall: true, family: "llama", parameterSize: "3.2B", contextLength: 131_072 },
  { name: "nomic-embed-text:latest", capabilities: ["embedding"], toolcall: false, family: "nomic-bert", parameterSize: "137M" },
];

/** Reachable-server snapshot derived from the current mock settings. */
function ollamaStatus() {
  const judgeModel = viewerSettings.ollamaJudgeModel;
  const judgeOllama = viewerSettings.secondOpinionProvider === "ollama";
  return {
    baseUrl: viewerSettings.ollamaBaseUrl ?? "http://localhost:11434",
    reachable: true,
    models: OLLAMA_MODELS,
    judge: {
      provider: viewerSettings.secondOpinionProvider,
      model: judgeModel,
      ready: judgeOllama ? Boolean(judgeModel && OLLAMA_MODELS.some((m) => m.name === judgeModel)) : Boolean(viewerSettings.typesafeApiKey),
    },
    agent: {
      maintainerModel: viewerSettings.subsystemMaintainerModel,
      opencode: {
        configPath: OPENCODE_CONFIG_PATH,
        provider: opencodeOllamaModels.length ? { baseUrl: "http://localhost:11434/v1", models: opencodeOllamaModels } : null,
        defaultModel: opencodeOllamaModels.length ? `ollama/${opencodeOllamaModels[0]}` : null,
      },
    },
  };
}
let mockRuns: unknown[] = [];
let inventoryRepo: ConstructInventoryRepo | undefined;
let inventoryLoadingResponses = 0;

let timelineMeta: ConstructTimelineMeta | undefined;
let timelineSummary: ConstructTimelineSummary | undefined;
let timelineFileSnapshots = new Map<string, ConstructTimelineFileSnapshot>();
let timelineHistory: ConstructTimelineCommit[] | undefined;

export function mockConstructTimelineHistory(commits: ConstructTimelineCommit[]): void {
  timelineHistory = structuredClone(commits);
}

export function mockConstructTimelineFiles(snapshots: ConstructTimelineFileSnapshot[]): void {
  timelineHistory = undefined;
  timelineFileSnapshots = new Map(snapshots.map((snapshot) => [snapshot.sha, structuredClone(snapshot)]));
}

export function mockConstructTimeline(meta?: ConstructTimelineMeta, summary?: ConstructTimelineSummary): void {
  timelineMeta = meta ? structuredClone(meta) : undefined;
  timelineSummary = summary ? structuredClone(summary) : undefined;
}
export function mockConstructInventory(repo: ConstructInventoryRepo, loadingResponses = 0): void {
  inventoryRepo = structuredClone(repo);
  inventoryLoadingResponses = loadingResponses;
}

/** Seed the MaintenancePanel overview + run history for whole-tab stories. */
export function mockMaintenanceOverview(
  overview: unknown,
  runs: unknown[] = [],
): void {
  mockOverview = overview;
  mockRuns = runs;
}

export const electrobun = { rpc: { request } };

/** Make `getSubsystemModel({ graphId })` return these models, keyed by id. */
export function mockSubsystemModels(models: Record<string, unknown>): void {
  seededModels.clear();
  for (const [id, model] of Object.entries(models)) seededModels.set(id, model);
}

/** Replace the host's buffered walkthrough events for a model (what a tab opened mid-run replays). */
export function mockAgentWalkthroughBuffer(
  graphId: string,
  events: AgentWalkthroughEvent[],
): void {
  walkthroughBuffers.set(graphId, [...events]);
}

/**
 * Behave like the host: buffer the event, then push it to every subscribed
 * view (the real daemon does this for `POST .../walkthrough-events`).
 */
export function pushAgentWalkthroughEvent(
  graphId: string,
  event: AgentWalkthroughEvent,
): void {
  const buffer = walkthroughBuffers.get(graphId) ?? [];
  buffer.push(event);
  walkthroughBuffers.set(graphId, buffer);
  for (const fn of agentWalkthroughEventSubscribers) fn({ graphId, event });
}

/** Seed the story RPC store with a fresh copy of `list`. */
export function mockProposals(list: SubsystemModelProposal[]): void {
  store = list.map((p) => ({ ...p }));
}

export function callReadFile(): Promise<string> {
  return Promise.resolve("");
}
