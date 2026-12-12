/**
 * The cross-process RPC contract for Principal Studio.
 *
 * Single source of truth for the electrobun RPC schema and every payload type
 * that crosses the bun-host / webview boundary. Both `src/bun/index.ts` (host,
 * wrapped in `RPCSchema<…>` from electrobun/bun) and `src/mainview/…`
 * (renderer, passed to `Electroview.defineRPC`) import from here instead of
 * re-declaring the same interfaces — everything here is a compile-time type, so
 * the two processes share it with zero runtime coupling.
 *
 * Only the wire-facing types live here. Host-internal state (tab lifecycle,
 * caches) and renderer-only state machines (`TabState`) stay on their side.
 */

import type { AgentSessionEvent } from "@principal-ai/agent-monitoring";
import type { AgentWalkthroughEvent } from "./agentWalkthroughEvents";
// Type-only: the composed-graph sidecar crosses the host/renderer boundary,
// so the contract names it here. Erased at compile — no runtime coupling to
// bun-side modules.
import type { MergeSidecar } from "../bun/merge-submodel-models";
import type {
	SpanFreshness,
	SubsystemComponent,
	SubsystemComponentEdge,
	SubsystemEdgeMechanism,
	SubsystemModelDocument,
	SubsystemSourceSpan,
	SubsystemTrail,
	SubsystemTrailMechanism,
	SubsystemTrailStep,
	SubsystemSiteConstruct,
	SubsystemTargetConstruct,
	SymbolInspection,
} from "@principal-ai/subsystems-react";
import type { SubsystemComponentRemoval } from "@principal-ai/subsystems-core";
import type {
	SubsystemModelAuditFixGroup,
	SubsystemModelAuditReport,
} from "../../../subsystems-core/src/audit/report";
import type {
	SubsystemModelVerification,
	SubsystemVerificationLane,
	VerificationLaneStatus,
} from "../../../subsystems-core/src/audit/report";
// Type-only: the shared repository monitoring daemon's diagnostics snapshot
// (Settings → Repository monitor). The host talks to the daemon; the renderer
// only sees this shape.
import type { RepoMonitorDiagnostics } from "@principal-ai/repository-monitoring-server/client";
export type { RepoMonitorDiagnostics };
import type { RemoteModel, RemoteModelPage, RemoteModelSource, RemoteModelSourceInput } from "./remote-models";
import type {
	ConstructTimelineMeta,
	ConstructTimelineOptions,
	ConstructTimelineSummary,
	ConstructTimelineFileSnapshot,
	ConstructTimelineCommit,
} from "./construct-timeline";

/** Canonical subsystem-model types, re-shared with both processes. */
export type { MergeSidecar } from "../bun/merge-submodel-models";
export type {
	SubsystemComponent,
	SubsystemComponentEdge,
	SubsystemModelDocument,
	SubsystemEdgeMechanism,
	SubsystemTrail,
	SubsystemTrailMechanism,
	SubsystemTrailStep,
	SubsystemSiteConstruct,
	SubsystemTargetConstruct,
};

export type ViewerMode = "local" | "remote";

/**
 * Which permanent tabs appear in the strip by default. Toggled from the
 * header Settings modal; persisted host-side under
 * `~/.principal/principal-studio-settings.json`. Subsystems starts on; the
 * other tabs are opt-in (Shared Subsystems is also gated on a configured source).
 */
export interface DefaultTabFlags {
	/** Agent Sessions overview tab. */
	sessions: boolean;
	/** Historical Maintain sessions overview tab. */
	maintenanceSessions: boolean;
	/** Tours library tab. */
	tours: boolean;
	/** Graphify repos tab. */
	graphify: boolean;
	/** Package layers (codebase-composition) repos tab. */
	packageLayers: boolean;
	/** Subsystems list tab. */
	subsystems: boolean;
	/** Read-only subsystem models from configured S3 or R2 sources. */
	sharedSubsystems: boolean;
	/** Verified constructs tab (source spans confirmed by the last audit). */
	constructs: boolean;
	/** Maintain overview tab (verification progress + proposals). */
	maintenance: boolean;
	/** OpenCode V2 debug / runtime tab. */
	opencodeV2: boolean;
	/** Recently merged GitHub pull requests across locally cloned repos. */
	mergedPullRequests: boolean;
	/** Recent local-branch commits across locally cloned repos. */
	recentCommits: boolean;
}

/** Tabs present on a fresh install and after Reset defaults. */
export const DEFAULT_TAB_FLAGS: DefaultTabFlags = {
	sessions: false,
	maintenanceSessions: false,
	tours: false,
	graphify: false,
	packageLayers: false,
	subsystems: true,
	sharedSubsystems: true,
	constructs: false,
	maintenance: false,
	opencodeV2: false,
	mergedPullRequests: false,
	recentCommits: false,
};

/** Backend that answers Jev-type questions. */
export type SecondOpinionProvider = "typesafe" | "ollama";

/** One model pulled on an Ollama server, as `/api/tags` lists it. */
export interface OllamaModel {
	/** Tag, e.g. `qwen3.6:27b`. Also the OpenCode model id under the `ollama` provider. */
	name: string;
	/** Capabilities Ollama reports (`completion`, `tools`, `thinking`, `vision`, `embedding`). */
	capabilities: string[];
	/** True when the server reports tool calling (needed to run Maintain agents). */
	toolcall: boolean;
	family?: string;
	parameterSize?: string;
	contextLength?: number;
}

/** Everything the Settings UI and `GET /api/ollama` show about the Ollama integration. */
export interface OllamaIntegrationStatus {
	baseUrl: string;
	reachable: boolean;
	error?: string;
	models: OllamaModel[];
	judge: { provider: SecondOpinionProvider; model: string | null; ready: boolean };
	agent: {
		/** Studio's maintainer model setting (`provider/id`). */
		maintainerModel: string | null;
		opencode: {
			configPath: string;
			/** `ollama` provider block OpenCode currently has, if any. */
			provider: { baseUrl: string; models: string[] } | null;
			defaultModel: string | null;
		};
	};
}

/** Body of `PUT /api/ollama` and params of `configureOllama`. */
export interface OllamaConfigureInput {
	/** Ollama origin; omitted keeps the current one. */
	baseUrl?: string;
	/** Tool-capable Ollama model to run Maintain agents on (written into OpenCode's config). */
	agentModel?: string;
	/** Ollama model that answers judge questions; `null` clears it. */
	judgeModel?: string | null;
	/** Defaults to `ollama` when a judge model is chosen. */
	secondOpinionProvider?: SecondOpinionProvider;
	/** Default true. False writes OpenCode's config without restarting the service. */
	restartOpencode?: boolean;
}

export interface OllamaConfigureOutcome {
	applied: {
		baseUrl?: string;
		judgeModel?: string | null;
		secondOpinionProvider?: SecondOpinionProvider;
		agentModel?: string;
		maintainerModel?: string;
		opencodeConfig?: { path: string; changed: boolean };
		opencodeRestarted?: boolean;
		/** Whether the OpenCode catalog lists the agent model after the change. */
		opencodeCatalogHasModel?: boolean;
	};
	warnings: string[];
	status: OllamaIntegrationStatus;
}

/** Result of asking the configured judge one canned question, to show latency and readiness. */
export interface JudgeProbeResult {
	ok: boolean;
	error?: string;
	/** Judge label (`jev-latest`, `ollama/<model>`). */
	source: string;
	provider: SecondOpinionProvider;
	elapsedMs: number;
	verdict?: SubsystemModelSecondOpinion["verdict"];
	confidence?: number;
	risk?: string;
}

export interface ViewerSettings {
	/** Theme used by all Studio windows. */
	selectedTheme: string;
	/** Per-theme dotted-property overrides, persisted by the theme bridge. */
	themeOverrides: Record<string, Record<string, unknown>>;
	defaultTabs: DefaultTabFlags;
	/** Keep failed Subsystems repo cities visible with their error and retry action. */
	showFailedRepoCityCards: boolean;
	/**
	 * When true, agent-proposed subsystem model corrections are applied
	 * immediately. Default false — user confirms each proposal first.
	 */
	autoAcceptSubsystemModelProposals: boolean;
	/**
	 * Minimum Jev second-opinion confidence (0-1) required to auto-accept a
	 * proposal. Only consulted when `autoAcceptSubsystemModelProposals` is on;
	 * proposals scoring below the bar stay pending. A proposal with no Jev
	 * opinion (or a scoring error) never auto-accepts. Default 0.85.
	 */
	autoAcceptSubsystemModelConfidenceThreshold: number;
	/**
	 * OpenCode model for Maintain agents (`provider/id`).
	 * `null` = auto-pick a free-tier model from `opencode models`.
	 */
	subsystemMaintainerModel: string | null;
	/**
	 * When true, the host periodically dry-runs audit across all stored
	 * subsystem models while Studio is open. Default true.
	 */
	regularAuditEnabled: boolean;
	/**
	 * Minutes between regular audit passes. Clamped on load (min 5).
	 * Default 5.
	 */
	regularAuditIntervalMinutes: number;
	/**
	 * When true, an audit pass that finds deterministic one-click fixes
	 * (declaration re-pins, adoptable signature fills, unique Graphify file
	 * relocates) surfaces them as a confirmation preview instead of leaving
	 * them buried in collapsed issue categories. Defaults to true; the human
	 * still approves the batch before anything is written to the model.
	 */
	autoApplyAuditFixes: boolean;
	/**
	 * Jev API key for TypeSafe AI (`api.typesafe.ai`), used for proposal
	 * second opinions. `null` = fall back to the `TYPESAFE_API_KEY` env var.
	 */
	typesafeApiKey: string | null;
	/**
	 * Which judge answers Jev-type questions (proposal second opinions, the
	 * auto-accept gate, construct complexity). `typesafe` is the hosted Jev
	 * SystemOne endpoint; `ollama` runs a local model through the Ollama server
	 * at `ollamaBaseUrl`. Default `typesafe`.
	 */
	secondOpinionProvider: SecondOpinionProvider;
	/**
	 * Ollama server origin shared by the local judge and the OpenCode
	 * `ollama` provider Studio writes. `null` = `http://localhost:11434`.
	 */
	ollamaBaseUrl: string | null;
	/**
	 * Ollama model (as listed by `/api/tags`, e.g. `qwen3.6:27b`) that answers
	 * judge questions when `secondOpinionProvider` is `ollama`. `null` = not
	 * chosen yet; Ollama-backed opinions fail with setup instructions.
	 */
	ollamaJudgeModel: string | null;
	/**
	 * Last repo (owner/name, lowercased) selected in the Maintainer tab's repo
	 * filter, restored on the next mount. `null` = fall back to the first repo.
	 */
	maintenanceRepoKey: string | null;
	/**
	 * Permanent tab that was active when Studio last closed, restored on the
	 * next launch. `null` = use the default start tab. Transient tabs (tours,
	 * models) are not persisted — they don't survive a restart.
	 */
	lastActiveTabId: string | null;
}

/** Live status of the host regular-audit scheduler (for countdown UI). */
export interface RegularAuditStatus {
	enabled: boolean;
	intervalMinutes: number;
	/** True while a pass is auditing models. */
	running: boolean;
	/**
	 * ISO timestamp of the next scheduled pass when enabled and idle.
	 * `null` when disabled or currently running.
	 */
	nextAuditAt: string | null;
}

/** Partial update accepted by `setSettings` — nested objects are merged. */
export interface PartialViewerSettings {
	selectedTheme?: string;
	themeOverrides?: Record<string, Record<string, unknown>>;
	defaultTabs?: Partial<DefaultTabFlags>;
	showFailedRepoCityCards?: boolean;
	autoAcceptSubsystemModelProposals?: boolean;
	/** Minimum Jev confidence (0-1) required to auto-accept. Clamped on write. */
	autoAcceptSubsystemModelConfidenceThreshold?: number;
	/** Pass `null` to clear a manual pick and return to auto free-tier. */
	subsystemMaintainerModel?: string | null;
	regularAuditEnabled?: boolean;
	regularAuditIntervalMinutes?: number;
	/** Surface a confirmation preview of one-click fixes found by an audit. */
	autoApplyAuditFixes?: boolean;
	/** Pass `null` to clear the stored Jev API key. */
	typesafeApiKey?: string | null;
	secondOpinionProvider?: SecondOpinionProvider;
	/** Pass `null` to return to the default local Ollama origin. */
	ollamaBaseUrl?: string | null;
	/** Pass `null` to clear the Ollama judge model. */
	ollamaJudgeModel?: string | null;
	/** Pass `null` to fall back to the first repo on the next mount. */
	maintenanceRepoKey?: string | null;
	/** Pass `null` to forget the restored start tab. */
	lastActiveTabId?: string | null;
}

export interface RepoInfo {
	root: string;
	fileCount: number;
	owner: string | null;
	name: string | null;
	editing: boolean;
}

export interface SessionSummary {
	id: string;
	title: string;
	slug: string;
	createdAt: string;
	lastEventAt?: string;
	durationMs: number;
	eventCount: number;
	isFinished: boolean;
	repoRoot?: string;
	repos?: RepoInfo[];
	agent?: string;
	/** Distinct model ids the session used, in first-use order. */
	models?: string[];
}

export interface SessionGroup {
	parent: SessionSummary;
	children: SessionSummary[];
}

export interface SessionEventRow {
	seq: number;
	type: string;
	raw: unknown;
	normalized: Record<string, unknown>;
	accumulated: AgentSessionEvent | null;
}

/**
 * A per-purl pinned commit. Host-binding provenance — the commit a referenced
 * purl's repo was at when the model was authored / last fully verified. Keyed
 * by `purlRepoKey` (fragment stripped). A bare commit sha, not an object and
 * not a dirty fingerprint: a dirty tree has no reproducible name, so it is
 * never recorded as evidence.
 */
export type PurlCommit = string;

/** One row of per-purl commit freshness for a stored model. */
export interface SubsystemModelPurlFreshness {
	/** Repo key (`purlRepoKey`, fragment stripped). */
	purl: string;
	/** The pinned commit (verifiedAtCommits, falling back to createdAtCommits). */
	pinned?: string;
	/** Current HEAD of the resolved checkout, when one is registered locally. */
	live?: string;
	/** `match` | `moved` | `unresolved` (no pinned commit, or no local checkout). */
	status: "match" | "moved" | "unresolved";
}

/**
 * One commit in a pin→head range, flagged where it touched an anchored file.
 *
 * The net diff answers "did anything anchored change"; this answers *when*. A
 * model 22 commits stale reads identically whether the damage is spread across
 * the range or three commits old, and those call for opposite urgency.
 */
export interface CommitDot {
	/** Full commit sha. */
	sha: string;
	/** True when this commit changed a file the model anchors to. */
	touched: boolean;
}

/**
 * Anchor-scoped contact between a pin and the current checkout, per purl.
 *
 * `committed` and `dirty` are separate because they are separate facts with
 * separate consequences: a committed change to an anchored file owes a re-audit,
 * while an uncommitted one does not — there is no commit to be behind of. `[]`
 * means "measured, nothing found"; `undefined` means "not measured", which is a
 * different claim and must never be read as clean.
 */
export interface AnchorChanges {
	/** Anchored files that differ between the pin and head — committed. */
	committed?: string[];
	/** Anchored files with uncommitted edits — not yet a reproducible state. */
	dirty?: string[];
	/** Commits on the checkout the pin does not contain. */
	commitsSincePin?: number;
	/** Commits in the pin the checkout lacks. Non-zero means a rollback. */
	pinOnlyCommits?: number;
	/**
	 * The pin is not an ancestor of head, so the counts above are measured from
	 * a merge-base and overstate the real distance. Set instead of reporting a
	 * number we cannot stand behind; the anchor diff still holds across a
	 * rewrite, which is why this suppresses only the distance.
	 */
	historyRewritten?: boolean;
	/**
	 * Per-commit flags for the dot strip. Deliberately absent from the cheap
	 * snapshot — this is a whole-log read per purl, so it is fetched separately
	 * and only when a row is expanded.
	 */
	commits?: CommitDot[];
	/**
	 * Index into `commits` of the commit the remote ref points at. Commits after
	 * it are unpushed. Requires a remote-ref lookup, which `git rev-parse HEAD`
	 * cannot do.
	 */
	remoteIndex?: number;
	/** Commits the remote has that this checkout lacks. */
	remoteAhead?: number;
}

/**
 * Everything a provenance surface needs about one model, in the cheap tier.
 *
 * Cost matters here: this rides along with a list or overview pass, so it may
 * only contain probes that are a couple of `git` calls per referenced repo.
 * Anything unbounded (the per-commit walk) belongs in
 * {@link ModelProvenanceDetail} and is fetched on demand.
 */
export interface ModelProvenanceSnapshot {
	/** Per-purl commit at create, immutable. */
	createdAtCommits?: Record<string, PurlCommit>;
	/** Per-purl commit the last fully-verified audit earned. */
	verifiedAtCommits?: Record<string, PurlCommit>;
	/** Per-purl pin vs local HEAD. */
	purlFreshness?: SubsystemModelPurlFreshness[];
	/** Per-purl anchor contact. */
	anchorChanges?: Record<string, AnchorChanges>;
	/**
	 * How much of the model's grounded surface the drift reaches, model-wide.
	 *
	 * `referenced` counts components that have a repo `file` in a repo we could
	 * actually compare; `affected` counts those whose file changed between the
	 * pin and head. This is the severity input — a proportion is comparable
	 * across models of different sizes where a raw file count is not.
	 *
	 * Absent when no repo could be measured: a percentage over an unmeasured
	 * set would be a claim we cannot stand behind.
	 */
	componentContact?: { referenced: number; affected: number };
	/**
	 * The saved audit's verdict for this model. Provenance answers "did the
	 * code move since the verified pin"; this answers "does the current audit
	 * still support the pin's claim". A pin is never re-evaluated on its own —
	 * when the latest verdict is anything other than `fully_verified`
	 * (including a report from before newer verification dimensions existed),
	 * the badge must not read as verified. Absent when no audit has been
	 * saved, in which case the badge keeps its commit-based reading.
	 */
	auditVerdict?: "fully_verified" | "partially_verified" | "issues";
}

/**
 * The expensive tier: the per-commit walk and remote position, fetched only when
 * a provenance strip is actually expanded.
 */
export interface ModelProvenanceDetail {
	id: string;
	anchorChanges?: Record<string, AnchorChanges>;
	/** Per-purl auto re-pin outcome, when the host could decide one. */
	autoRePin?: Record<string, AutoRePinOutcome>;
}

/**
 * Whether a model's verified pin can be carried forward, and why not when it
 * cannot.
 *
 * When nothing anchored moved the promotion is a *proof* rather than a shortcut:
 * git is content-addressed, so identical anchored files mean an audit at the
 * old pin would return the same verdict. The refusals are conditions on *now*,
 * not on whether the model is sound — the trust-shaped guards are already
 * implied by `verifiedAtCommits` existing, since a stale `file` cannot reach
 * `fully_verified` and a file-less component is `external` by design.
 */
export interface AutoRePinOutcome {
	/** `applied` — pin advanced. `blocked` — a guard stopped it. */
	status: "applied" | "blocked";
	/** Why it was refused. Absent when `applied`. */
	blockedBy?: "dirty-tree" | "history-rewritten";
	/** The commit the pin now points at, when applied. */
	commit?: string;
}

/** On-disk record for a persisted subsystem graph. */
export interface StoredSubsystemModel {
	id: string;
	title: string;
	/** Short sidebar blurb, capped by the host at 200 characters. */
	description?: string;
	/** Extended Markdown notes, opened from the description's `Show more`. */
	notes?: string;
	components: SubsystemComponent[];
	/** Ordered runtime trails (one per flow). */
	trails?: SubsystemTrail[];
	createdAt: string;
	updatedAt: string;
	/** Host-local: when a viewer last opened this graph (machine-specific). */
	lastOpenedAt?: string;
	/**
	 * Host-only GitHub gist link. Not portable — used so Share as gist can
	 * PATCH an existing gist instead of minting a duplicate.
	 */
	gist?: { id: string; fileName?: string };
	/**
	 * Pull requests this model was authored for. Host metadata — it never
	 * travels in the portable document. The merge tab reads these through the
	 * index to badge and group merged PRs.
	 */
	pullRequests?: SubsystemModelPullRequestRef[];
	/**
	 * Host-binding provenance: the commit each referenced purl's repo was at
	 * when the model was first created. Immutable — later updates never rewrite
	 * it. Absent on records authored before this field existed.
	 */
	createdAtCommits?: Record<string, PurlCommit>;
	/**
	 * Host-binding provenance: the commit each referenced purl's repo was at
	 * when the full audit last passed `fully_verified`, stamped only against a
	 * clean referenced state. Absent until an audit earns it.
	 */
	verifiedAtCommits?: Record<string, PurlCommit>;
}

/**
 * Whether a subsystem's component purls have a graphify graph for the
 * **current** HEAD(+dirty) checkout — same bar as Alexandria "Up to date".
 */
export type SubsystemGraphifyAggregateStatus =
	| "possible"
	| "partial"
	| "not_ready"
	| "running"
	| "unavailable";

export type SubsystemGraphifyPurlStatus =
	| "ready"
	| "missing"
	| "building"
	| "unavailable";

export interface SubsystemGraphifyPurlReadiness {
	purl: string;
	status: SubsystemGraphifyPurlStatus;
	repoRoot?: string;
}

export interface SubsystemGraphifyReadiness {
	status: SubsystemGraphifyAggregateStatus;
	purls: SubsystemGraphifyPurlReadiness[];
}

/** Component file anchor for the Subsystems tab file panel (no symbols). */
export interface SubsystemModelFileRef {
	/** Repo-root-relative source path. */
	file: string;
	/** PURL for repo grouping. Multi-repo graphs draw one tree per repo key. */
	purl?: string;
	/** Components declared in this file (powers the no-trail fallback). */
	components?: Array<{
		alias: string;
		name: string;
		construct: string;
		/** 1-based declaration start line, when the model carries a declarationSpan. */
		startLine?: number;
	}>;
	/**
	 * 1-based step lines sited in this file (trail entries only;
	 * sorted, deduped). Powers line focus in the file preview.
	 */
	lines?: number[];
}

/**
 * A GitHub pull request a stored subsystem model was authored for.
 *
 * Stored on the model record (and mirrored in the index) instead of a
 * separate association table: deleting the model deletes its links, so the
 * merge tab can never show a badge pointing at a model that no longer exists.
 * One model may list several PRs, and one PR may be covered by several models.
 */
export interface SubsystemModelPullRequestRef {
	owner: string;
	repo: string;
	number: number;
	/** GitHub web URL, when the author had it. Display-only. */
	url?: string;
	/** PR title at association time. Display-only. */
	title?: string;
	/** When this association was recorded (ISO 8601). */
	associatedAt?: string;
}

/** One PR → model association flattened for the merge tab. */
export interface PullRequestModelLink {
	pullRequest: SubsystemModelPullRequestRef;
	modelId: string;
	modelTitle: string;
	modelUpdatedAt: string;
}

/** Lightweight listing row for the Subsystems tab (no components/edges). */
export interface SubsystemModelSummary {
	id: string;
	title: string;
	/** Short sidebar blurb, capped by the host at 200 characters. */
	description?: string;
	/** Extended Markdown notes, opened from the description's `Show more`. */
	notes?: string;
	componentCount: number;
	edgeCount: number;
	createdAt: string;
	updatedAt: string;
	/** Host-local: when a viewer last opened this graph (never opened = absent). */
	lastOpenedAt?: string;
	/**
	 * Repos this model references, derived from its components' purls (GitHub
	 * only). Not stored on the record — repo identity travels on the purls.
	 */
	repos?: Array<{ owner: string; name: string }>;
	/** Absolute path to the persisted JSON (`~/.principal/subsystem-models/<id>.json`). */
	path: string;
	/** Host-only gist link when this model has been shared. */
	gist?: { id: string; fileName?: string };
	/** Pull requests this model was authored for (merge-tab badges + grouping). */
	pullRequests?: SubsystemModelPullRequestRef[];
	/** Graphify cache readiness for this graph's component purls. */
	graphify?: SubsystemGraphifyReadiness;
	/**
	 * Last persisted dry-run audit for this model (host-only).
	 * `stale` means inputs changed since `checkedAt` — re-audit recommended.
	 */
	lastAudit?: {
		checkedAt: string;
		needsUpdate: boolean;
		issueCount: number;
		/** fully_verified | partially_verified (gaps only) | issues (verification failed). */
		verdict: "fully_verified" | "partially_verified" | "issues";
		stale: boolean;
		/** Claim-based progress ledger — see SubsystemModelVerification. */
		verification?: SubsystemModelVerification;
	};
	/** Pending agent correction proposals awaiting confirm. */
	pendingProposalCount?: number;
	/** Host-binding commit provenance mirrored from the record (see PurlCommit). */
	createdAtCommits?: Record<string, PurlCommit>;
	/** Commit pinned when the audit last passed fully_verified, per purl. */
	verifiedAtCommits?: Record<string, PurlCommit>;
	/**
	 * Per-purl comparison of the pinned commit against the current checkout.
	 * Coarse "the repo moved" signal — anchor-level freshness (did a referenced
	 * construct change?) stays with the per-declaration `contentHash`.
	 */
	purlFreshness?: SubsystemModelPurlFreshness[];
	/**
	 * Deduped component file anchors, derived from the full model the host
	 * already loads per listing. Powers the list file panel without extra
	 * detail fetches.
	 */
	files?: SubsystemModelFileRef[];
	/**
	 * Per-trail step sites, derived from the full model the host
	 * already loads per listing. Powers file → trail expansion
	 * without extra detail fetches. Step `file`s are in component-`file`
	 * form; `purl` is the step endpoint's repo (from ?? to).
	 */
	trails?: Array<{
		id: string;
		title: string;
		stepCount: number;
		files: SubsystemModelFileRef[];
		/** Ordered step sites (file + line) for the step-bar strip. */
		steps: Array<{ file: string; purl?: string; line?: number }>;
	}>;
}

/** C4 projection and sketch types live in the React package. */
import type {
	SubsystemC4Source,
	SubsystemC4Projection,
	C4Sketch,
	C4SketchSummary,
	C4DeploymentObservation,
} from "@principal-ai/subsystems-react";
export type {
	SubsystemC4Source,
	SubsystemC4Projection,
	C4Sketch,
	C4SketchSummary,
} from "@principal-ai/subsystems-react";

/** The package graph model and its view live in the React package. */
import type { PackageGraphModel } from "@principal-ai/subsystems-react";
export type { PackageGraphModel } from "@principal-ai/subsystems-react";

/**
 * A stored package graph: one repo's packages and dependencies as last read
 * from its manifests. Derived, never authored — `scannedAt` says how old the
 * reading is, and `repoPath` says what to read again.
 */
export interface StoredPackageGraph {
	id: string;
	title: string;
	/** `pkg:github/owner/name` of the repo that was scanned. */
	repoKey?: string;
	/** Absolute path of the working tree that was scanned. */
	repoPath?: string;
	model: PackageGraphModel;
	/** ISO timestamp of when the manifests were read. */
	scannedAt: string;
	createdAt: string;
	updatedAt: string;
}

/** Lightweight row for listing package graphs without their models. */
export interface PackageGraphSummary {
	id: string;
	title: string;
	repoKey?: string;
	repoPath?: string;
	scannedAt: string;
	createdAt: string;
	updatedAt: string;
	counts: {
		/** Packages declared by a manifest in the repo. */
		packages: number;
		externals: number;
		dependencies: number;
		/** Ranges that do not accept the sibling's version on disk. */
		drifted: number;
	};
}

/** Result of verifying one subsystem component (declaration-panel Verify). */
export interface SubsystemComponentVerificationResult {
	ok: boolean;
	error?: string;
	/** Stable code for agents (`construct_mismatch` | `construct_unconfirmed` | `signature_mismatch`). */
	code?: "construct_mismatch" | "construct_unconfirmed" | "construct_unknown" | "signature_mismatch" | string;
	componentAlias?: string;
	/** Filesystem check against the local checkout. */
	file?: {
		exists: boolean;
		symbolDeclared?: boolean | null;
		repoRoot?: string;
	};
	/**
	 * When the claimed file is missing but Graphify has exactly one definition
	 * for the claimed symbol at another path that exists on disk.
	 */
	fileSuggest?: {
		file: string;
		nodeId?: string;
		label?: string;
	};
	/**
	 * When the claimed file is missing and Graphify has the symbol in multiple
	 * files — agent judgment required (no deterministic fix).
	 */
	fileCandidates?: Array<{
		file: string;
		nodeId?: string;
		label?: string;
	}>;
	/** Graphify cache status for the component's purl. */
	cache?: {
		status: "ready" | "missing" | "unavailable";
		purl: string;
		repoRoot?: string;
	};
	/** Anchor into graph.json when cache is ready. */
	anchor?: {
		resolution: "exact" | "file-only" | "ambiguous" | "missing";
		nodeId?: string;
		label?: string;
		source_file?: string;
		source_location?: string;
		candidates?: Array<{
			nodeId: string;
			label: string;
			source_file?: string;
			source_location?: string;
		}>;
	};
	/**
	 * Construct check after an exact anchor (skipped for `external` / non-exact).
	 * Hard-fail (`ok: false`) only on inferred ≠ claimed with no accepted
	 * augmentation confirming the claim. `match: null` means inferred was
	 * `unknown` — unconfirmed, for agent follow-up.
	 */
	construct?: {
		claimed: string;
		inferred: "class" | "function" | "method" | "type" | "module" | "unknown";
		/** true = match, false = known mismatch, null = unconfirmed (inferred unknown). */
		match: boolean | null;
		evidence?: string[];
		/**
		 * Agent-confirmed construct that cleared a `construct_unconfirmed` gap or
		 * a `construct_mismatch` when Graphify was silent or disagreed. Present
		 * only on the augmented path — not a Graphify-verified match.
		 */
		augmented?: string;
	};
	/**
	 * Signature / params check for function|method after kind ok.
	 * Compares named type bags from authored declaration vs graphify
	 * `parameter_type` / `return_type` edges. Skipped when graphify has no
	 * signature edges (common for many TS functions today).
	 */
	signature?: {
		match: boolean;
		skipped: boolean;
		reason?: string;
		/** Granular skip classification (no_claimed_types | generic_arg_only | partially_generic_arg | unresolved_claimed_types). */
		skipCode?: string;
		claimed: { parameterTypes: string[]; returnTypes: string[] };
		inferred: {
			parameterTypes: string[];
			returnTypes: string[];
			/** Graphify `inline_parameter` marker count (anonymous eager args). */
			inlineParameters?: number;
		};
		/**
		 * Agent-extracted, human-confirmed signature that cleared a
		 * `signature_unconfirmed` gap when Graphify was silent. Present only on
		 * the augmented path — not a Graphify-verified match.
		 */
		augmented?: SubsystemSignatureClaim;
	};
	/** Declaration span anchor + freshness (exact anchor + readable file). */
	declaration?: {
		freshness: SpanFreshness;
		span?: SubsystemSourceSpan;
		/** Hash of the live content across the span's range, when readable. */
		liveContentHash?: string;
		/**
		 * Candidate re-pin: the stored span shifted to Graphify's current
		 * `source_location`, length preserved. Present only when the shifted
		 * range re-hashes to the stored `contentHash` (a content-preserving
		 * move). A changed hash is not a move — it routes to the agent lane.
		 */
		repin?: SubsystemSourceSpan;
		/**
		 * Tree-sitter span derivation (graphify start + parse). `class` is the
		 * decidability verdict; `span` is the derived range + hash, present only
		 * when `class === "trivial"` (all structural gates pass).
		 */
		derivation?: {
			class: "deterministic" | "trivial" | "ambiguous" | "unknown" | "skipped";
			endLine?: number;
			span?: SubsystemSourceSpan;
			failedGates?: string[];
			evidence?: string[];
		};
	};
	/**
	 * An in-memory store that declares no type — no `valueType` and no named
	 * state members. A completeness gap (never a hard failure): the agent reads
	 * the declaration and authors `declaration.valueType`.
	 */
	storeTypeUndeclared?: boolean;
}

export type {
	SubsystemModelAuditFindingKind,
	SubsystemModelAuditSeverity,
	SubsystemModelAuditFix,
	SubsystemModelAuditFixGroup,
	SubsystemModelAuditFinding,
	SubsystemModelAuditCheck,
	SubsystemModelAuditBoundaryCheck,
	SubsystemModelAuditReport,
} from "../../../subsystems-core/src/audit/report";

export type {
	VerificationLaneStatus,
	SubsystemModelVerificationLayer,
	SubsystemModelVerification,
	SubsystemVerificationLane,
} from "../../../subsystems-core/src/audit/report";

/** Per-model row for the ambient Maintain agent surface. */
export interface MaintenanceOverviewModel {
	graphId: string;
	title: string;
	/** `unknown` = no audit persisted yet. */
	verdict: "fully_verified" | "partially_verified" | "issues" | "unknown";
	verified: number;
	open: number;
	blocking: number;
	blocked: number;
	na: number;
	coverage: number;
	pendingProposalCount: number;
	/**
	 * One-click deterministic fixes the saved audit offers, grouped by kind
	 * (declaration re-pins, signature fills, file relocates). Absent when the
	 * model has none, so cards render exactly as before for clean models.
	 */
	fixGroups?: SubsystemModelAuditFixGroup[];
	/**
	 * ISO timestamp of that model's most recent Maintain run (host-side rows
	 * only — the renderer's repo-filtered re-sort reuses the value carried on
	 * the row). Models with a newer run sort higher.
	 */
	recentRunAt?: string;
	stale: boolean;
	checkedAt?: string;
	/** Per-lane verification status (construct / static / runtime / trail). */
	lanes: Record<SubsystemVerificationLane, VerificationLaneStatus>;
	/**
	 * GitHub repos this model references (owner/name), derived from its
	 * component purls. Drives the Maintain tab's repo filter.
	 */
	repos?: Array<{ owner: string; name: string }>;
	/**
	 * Commit provenance — when this model was verified, and what has changed
	 * since. Absent until the host measures it, in which case the card renders
	 * exactly as it did before.
	 */
	provenance?: ModelProvenanceSnapshot;
	/**
	 * The next stage a Maintain run would execute, in routing order — or `null`
	 * when nothing is queued (fully verified). Drives the fix-cycle position.
	 */
	nextRoute?: {
		agent:
			| "construct-verifier"
			| "package-module-verifier"
			| "runtime-topology-verifier"
			| "container-verifier"
			| "trail-verifier"
			| "construct-fixer"
			| "package-module-fixer";
		layer: "construct" | "static-topology" | "dynamic-topology" | "trail";
		mode: "issues" | "verify";
	} | null;
}

/**
 * One persisted Maintain run for a subsystem model.
 *
 * The OpenCode `sessionId` comes back from the session-create POST (host-side)
 * while the `graphId` is known before the run starts; this record is the
 * durable form of that pairing, so run history can be scoped back to a model.
 * Absent `sessionId` = the audit was fully verified (skipped) or the run failed
 * before OpenCode handed back a session.
 */
export interface SubsystemModelRun {
	/** Run-local id (stable row key across the running → finished transition). */
	id: string;
	/** Parent maintenance attempt, when this run belongs to a recorded sequence. */
	maintenanceRunId?: string;
	graphId: string;
	graphTitle: string;
	/** OpenCode session id — the durable join key back to opencode.db. */
	sessionId?: string;
	/** Maintain agent that ran (or was selected). */
	agent?: string;
	layer?: "construct" | "static-topology" | "dynamic-topology" | "trail";
	mode?: "issues" | "verify";
	/** OpenCode model ref used for the run. */
	model?: string;
	/**
	 * Per-purl HEAD commit(s) captured when the run started — the code state the
	 * agent actually read, keyed by `purlRepoKey` (the same keying the model's
	 * own `createdAtCommits` / `verifiedAtCommits` use). This is the run's
	 * coordinate: it lets a run row answer "which commit was the agent looking
	 * at", which the session/timing fields cannot.
	 *
	 * Absent on runs recorded before this was captured, and for referenced purls
	 * with no resolvable local checkout (omitted rather than fabricated). An
	 * empty object therefore means "captured, nothing resolvable", not "not
	 * captured" — the same measured-vs-unmeasured distinction provenance keeps.
	 */
	commitsAtStart?: Record<string, PurlCommit>;
	status: "running" | "done" | "error" | "skipped";
	startedAt: string;
	endedAt?: string;
	ok?: boolean;
	error?: string;
	summary?: string;
	pendingCount?: number;
	verdict?: "fully_verified" | "partially_verified" | "issues" | "unknown";
}

export type SubsystemMaintenanceOutcome =
	| "converged"
	| "needs_unblock"
	| "stalled"
	| "cap"
	| "error";

export interface SubsystemMaintenanceCounts {
	proposalsCreated: number | null;
	proposalsApplied: number | null;
	proposalsPending: number | null;
}

export interface SubsystemMaintenanceStage {
	runId: string;
	sessionId: string | null;
	agent: string;
	layer: SubsystemVerificationLane;
	startedAt: string;
	endedAt: string | null;
	status: "running" | "done" | "error" | "skipped";
	commitsAtStart: Record<string, PurlCommit> | null;
	counts: SubsystemMaintenanceCounts;
	summary: string | null;
	error: string | null;
}

/** Whole-attempt identity is independent of both agent ids and source commits. */
export type SubsystemMaintenanceSequence = {
	id: string;
	startedAt: string;
} & (
	| {
			status: "running" | "unknown";
			outcome: null;
			endedAt: null;
	  }
	| {
			status: "finished";
			outcome: SubsystemMaintenanceOutcome;
			endedAt: string;
	  }
);

/** Read snapshot, not a grant to start maintenance or resolve proposals. */
export interface SubsystemMaintenanceSnapshot {
	schemaVersion: 1;
	model: { id: string; title: string };
	sequence: SubsystemMaintenanceSequence;
	/** Semantic changes within this attempt, never incremented just for a read. */
	revision: number;
	updatedAt: string;
	observedAt: string;
	stages: SubsystemMaintenanceStage[];
	counts: SubsystemMaintenanceCounts & { stagesFinished: number };
	commitsAtStart: Record<string, PurlCommit> | null;
	/** Model's verified baseline, not inferred from this attempt's outcome. */
	verifiedAtCommits: Record<string, PurlCommit> | null;
	verification: {
		checkedAt: string;
		stale: boolean;
		lanes: Record<SubsystemVerificationLane, VerificationLaneStatus>;
	} | null;
	summary: string | null;
	blocker: string | null;
}

/** A pending proposal tagged with the model it belongs to. */
export interface MaintenanceOverviewProposal {
	graphId: string;
	title: string;
	proposal: SubsystemModelProposal;
}

/**
 * Aggregate Maintain overview backing the ambient header chip + panel:
 * per-model verification progress, pending proposals across models, and which
 * runs are in flight.
 */
export interface MaintenanceOverview {
	/** Model ids with a Maintain run in flight. */
	running: string[];
	/** Model ids being re-audited after a confirmed proposal. */
	auditing: string[];
	/** Models that still have open (or blocking) claims. */
	needsWork: number;
	/** Models whose verdict is fully_verified. */
	verified: number;
	/** Summed ledger across all models. */
	totals: {
		verified: number;
		open: number;
		blocking: number;
		blocked: number;
		na: number;
		coverage: number;
	};
	/** Sorted farthest-from-verified first. */
	models: MaintenanceOverviewModel[];
	/** Pending proposals across every model. */
	pendingProposals: MaintenanceOverviewProposal[];
}

/** One declared parameter in an agent-extracted signature. */
export interface SubsystemSignatureParameter {
	/** Parameter name when the language declares one. */
	name?: string;
	/** Declared type as written in source (empty string when untyped). */
	type: string;
	/** True for optional parameters (`?`, defaulted, keyword-only, …). */
	optional?: boolean;
}

/**
 * Language-agnostic declared signature extracted by an agent from source.
 * Used to confirm a function/method when Graphify has no usable type edges.
 * Not a named-type bag: positional params (with names/optionality) and the
 * declared return type are preserved so the claim can be reviewed and checked.
 */
export interface SubsystemSignatureClaim {
	parameters: SubsystemSignatureParameter[];
	returnType?: string;
}

/**
 * 1-based inclusive line span of the declaration an augmentation was read from.
 * Supplied by the agent (which already read the file) so the host can hand the
 * exact slice to the Jev second opinion without language-specific parsing.
 */
export interface SubsystemDeclarationSpan {
	start: number;
	end: number;
}

/** One field-level correction an agent proposes for user confirmation. */
export type SubsystemModelProposalChange =
	| {
			target: "component";
			componentAlias: string;
			field: "file" | "symbol" | "construct" | "name" | "purl" | "process" | "module";
			/** `null` clears an optional field (e.g. symbol). */
			value: string | null;
	  }
	| {
			target: "component";
			componentAlias: string;
			field: "declarationSpan";
			value: SubsystemSourceSpan | null;
	  }
	| {
			/**
			 * Lifecycle correction: the claim's source is gone. The agent reads
			 * source and git history and decides absence means removal, not a
			 * rename or relocate. Accept sets `component.deprecated`; verification
			 * then skips source checks.
			 *
			 * Deprecation is a transitional marker, not a resting state — a
			 * separate pass later removes the node and repairs the trails that
			 * referenced it.
			 */
			target: "component";
			componentAlias: string;
			field: "deprecated";
			value: boolean;
	  }
	| {
			/**
			 * Provenance for a deprecation: the commit that removed the source and
			 * its subject, captured so the model explains itself without a git
			 * call. Propose alongside `deprecated: true`.
			 */
			target: "component";
			componentAlias: string;
			field: "removedIn";
			value: SubsystemComponentRemoval | null;
	  }
	| {
			/**
			 * Propose a C4 container for a process boundary — the umbrella the
			 * model's `process` fields organize under. The proposing agent works
			 * from the subsystem diagrams, queries the existing containers, and
			 * reasons; this change carries its answer. Accept upserts the
			 * ELEMENT STORE (accepted-only, `~/.principal/c4-elements/`) — the
			 * boundary then reads `verified`. Not a model edit: the element set
			 * is the umbrella, not the model.
			 */
			target: "c4-container";
			/** Repo key the element set lands in — one element, one repo. */
			purl: string;
			/**
			 * The container as proposed. `state` is forced to `accepted` at
			 * accept — the store holds accepts only, the caller never chooses.
			 */
			container: {
				id: string;
				label: string;
				containerKind: "application" | "data-store";
				technology: string;
				/** The model `process` key this container verifies, exact match. */
				process: string;
				/**
				 * What the unit is — required, not optional: the reviewer's
				 * decision needs it, and the C4 card flags its absence
				 * (`nodeMissing`). Distinct from the proposal's `rationale`
				 * (the agent's argument); this is element content that lives
				 * in the store and reads in every C4 view.
				 */
				description: string;
			};
	  }
	| {
			/**
			 * Consolidate two+ `process` keys that are one deployable unit under
			 * different spellings (e.g. `subsystems-studio/host` and
			 * `principal-studio/host`) — a model discrepancy, fixed where it
			 * lives. Accept REWRITES the model document's components' `process`
			 * fields to `canonicalKey`; the read side never folds, so this is
			 * the only way two names become one. Pair with a `c4-container`
			 * proposal for the surviving key.
			 */
			target: "consolidation";
			/** Every spelling seen for the unit — all rewritten to `canonicalKey`. */
			processKeys: string[];
			/** The spelling that survives. Must be one of `processKeys`. */
			canonicalKey: string;
	  }
	| {
			target: "trail-step";
			trailId: string;
			stepIndex: number;
			field: "file" | "symbol" | "from" | "to" | "mechanism" | "annotation";
			value: string | null;
	  }
	| {
			/**
			 * Confirm a sparse fact about a codebase symbol when graphify left it
			 * thin (e.g. construct unclassified). Accept writes the augmentation
			 * store — it does not change the model JSON.
			 */
			target: "augmentation";
			componentAlias: string;
			field: "construct";
			value: string;
			/** 1-based inclusive span of the declaration read from source. */
			lines: SubsystemDeclarationSpan;
			/** Defaults from the component when omitted. */
			file?: string;
			symbol?: string;
			purl?: string;
	  }
	| {
			/**
			 * Confirm a function/method signature when Graphify has no usable type
			 * edges. The agent reads source and records the real signature.
			 * Accept writes the augmentation store.
			 */
			target: "augmentation";
			componentAlias: string;
			field: "signature";
			value: SubsystemSignatureClaim;
			/** 1-based inclusive span of the declaration read from source. */
			lines: SubsystemDeclarationSpan;
			file?: string;
			symbol?: string;
			purl?: string;
	  }
	| {
			/**
			 * Confirm an intentional module≠file grouping. Accept writes the
			 * augmentation store — does not change model JSON.
			 */
			target: "augmentation";
			componentAlias: string;
			field: "module";
			/** Claimed module frame key (defaults from component.module). */
			value: string;
			/** 1-based inclusive span of the declaration read from source. */
			lines: SubsystemDeclarationSpan;
			file?: string;
			symbol?: string;
			purl?: string;
	  }
	| {
			/**
			 * Capture the construct's source span when the model carries none
			 * (a `construct_span_unconfirmed` gap). Graphify supplies only the
			 * start line, so the agent reads the declaration and reports its
			 * exact start/end; the host computes the content hash at accept
			 * time (like a call site). Accept writes the augmentation store and
			 * pins the span onto the component.
			 */
			target: "augmentation";
			componentAlias: string;
			field: "span";
			/** 1-based inclusive range of the declaration read from source. */
			lines: SubsystemDeclarationSpan;
			file?: string;
			symbol?: string;
			purl?: string;
	  }
	| {
			/**
			 * Author a field of a component's structured `declaration` after
			 * reading the declaration in source — e.g. a store's `valueType` or
			 * `storage`. Accept edits the model JSON (provenance becomes
			 * `authored`); it is not an augmentation, because it fills a gap
			 * rather than confirming a graph-derived fact.
			 */
			target: "declaration";
			componentAlias: string;
			field: "valueType" | "storage";
			/** `null` clears the optional field. */
			value: string | null;
			/** 1-based inclusive span of the declaration read from source. */
			lines: SubsystemDeclarationSpan;
	  }
	| {
			/**
			 * Confirm a trail step's call site: the agent verifies that `from`
			 * calls/uses/feeds `to` at the specified location. Accept writes
			 * the augmentation store with a content hash for staleness detection.
			 */
			target: "augmentation";
			field: "callSite";
			trailId: string;
			stepIndex: number;
			/** The call site claim with line range, content hash, target, and mechanism. */
			value: {
				lines: SubsystemDeclarationSpan;
				contentHash: string;
				target: { file: string; symbol: string };
				mechanism: SubsystemTrailMechanism;
			};
			/** Site file (from step). */
			file: string;
			/** Site symbol (from step — the caller). */
			symbol: string;
			/** Site purl (from step). */
			purl: string;
	  };

export type SubsystemModelProposalStatus = "pending" | "accepted" | "rejected";

/** Before/after row captured at propose time for the confirm UI. */
export interface SubsystemModelProposalPreviewRow {
	label: string;
	before: unknown;
	after: unknown;
}

/**
 * Jev second opinion attached to a proposal. Display-only in Phase 1;
 * Phase 2 may gate auto-accept on verbatim thresholds. Optional so older
 * proposal files without a score read as "not yet scored".
 */
export interface SubsystemModelSecondOpinion {
	/** Judge that produced the opinion: a Jev model id (`jev-latest`) or `ollama/<model>`. */
	source: string;
	checkedAt: string;
	/**
	 * How well the evidence supports the proposed value — an accuracy
	 * judgment, not an accept-safety one (that is `risk`).
	 */
	verdict: "accurate" | "uncertain" | "inaccurate";
	/** Calibrated Jev confidence 0-1 (the accuracy noul). */
	confidence: number;
	changeKind?: string;
	risk?: string;
	error?: string;
	/**
	 * The exact payload sent to Jev for this opinion: the composed `state`
	 * (rationale + finding + preview + source-context block) and the three
	 * questions. Persisted so a score can be explained after the fact; absent
	 * on opinions written before this field existed, and on transport errors
	 * that never reached the endpoint.
	 */
	request?: SubsystemModelSecondOpinionRequest;
}

/** The Jev SystemOne request body an opinion was produced from. */
export interface SubsystemModelSecondOpinionRequest {
	/** Jev model id the request was addressed to (the body's `model`). */
	model: string;
	/** The composed `state` string — everything Jev was shown. */
	state: string;
	/** The `questions` map exactly as sent (accurate / change_kind / risk). */
	questions: unknown;
}

/**
 * Agent-authored correction awaiting (or after) human confirmation.
 * Persisted under ~/.principal/subsystem-model-proposals/<graphId>.json
 */
export interface SubsystemModelProposal {
	id: string;
	graphId: string;
	/** Maintain run this proposal was produced by (stamped from the brief's runId). Absent for proposals created outside a run. */
	runId?: string;
	status: SubsystemModelProposalStatus;
	createdAt: string;
	resolvedAt?: string;
	/** Which verification layer this proposal belongs to. */
	lane: SubsystemVerificationLane;
	/** Why the agent wants this change. */
	rationale: string;
	/** Optional link back to a deterministic audit finding. */
	finding?: {
		kind?: string;
		severity?: string;
		componentAlias?: string;
		componentName?: string;
		/** Process boundary key — container-first findings target the frame. */
		processKey?: string;
		/** Module frame key when the finding is about boundary membership. */
		moduleKey?: string;
		trailId?: string;
		step?: number;
		message?: string;
	};
	changes: SubsystemModelProposalChange[];
	preview: SubsystemModelProposalPreviewRow[];
	/** Free-form author tag (e.g. agent name). */
	author?: string;
	/** Jev second opinion — absent means not yet scored. */
	secondOpinion?: SubsystemModelSecondOpinion;
}

/** Cached graphify knowledge-graph slot under ~/.principal/graphify-graphs. */
export interface GraphifyGraphSummary {
	purl: string;
	purlKey: string;
	headSha: string;
	dirtyHash: string | null;
	slotKey: string;
	repoRoot: string;
	builtAt: string;
	nodeCount: number;
	edgeCount: number;
	graphJsonPath: string;
}

/** Cached package-layer slot under ~/.principal/package-layers. */
export interface PackageLayerSummary {
	purl: string;
	purlKey: string;
	headSha: string;
	dirtyHash: string | null;
	slotKey: string;
	repoRoot: string;
	builtAt: string;
	packageCount: number;
	isMonorepo: boolean;
	rootPackageName?: string;
	packagesJsonPath: string;
}

export interface GraphifyCliStatus {
	installed: boolean;
	bin: string | null;
	conventionalBin: string;
	installCommand: string;
	installedVersion: string | null;
	latestVersion: string | null;
	updateAvailable: boolean | null;
	/** Host is running install/update/uninstall in the background. */
	cliBusy?: "install" | "update" | "uninstall" | null;
}

/** OpenCode V2 (`opencode2`) CLI status for the debug / Maintain runtime tab. */
export interface OpencodeV2Status {
	installed: boolean;
	bin: string | null;
	conventionalBin: string;
	installCommand: string;
	installedVersion: string | null;
	latestVersion: string | null;
	updateAvailable: boolean | null;
	/** Host is running install/update in the background. */
	cliBusy?: "install" | "update" | null;
}

/** One SSE event captured during an OpenCode V2 debug probe. */
export interface OpencodeV2ProbeEvent {
	at: number;
	type: string;
	sessionId?: string;
	summary: string;
}

/** Live state for the OpenCode V2 debug probe session + event feed. */
export interface OpencodeV2ProbeState {
	status: "idle" | "starting" | "running" | "done" | "error";
	sessionId: string | null;
	events: OpencodeV2ProbeEvent[];
	error: string | null;
}

/** Installed Subsystems Studio vs latest on npm (for the header Update button). */
export interface StudioVersionStatus {
	installedVersion: string | null;
	latestVersion: string | null;
	updateAvailable: boolean | null;
	/** `npm` = published install; `source` = repo checkout (in-app update disabled). */
	channel: "npm" | "source" | "unknown";
	busy?: boolean;
}

/** Alexandria repo crossed with graphify cache status for the Graphify tab. */
export interface GraphifyRepoEntry {
	path: string;
	owner: string;
	name: string;
	purl: string;
	headSha: string;
	dirtyHash: string | null;
	slotKey: string;
	/** ready = cache matches HEAD(+dirty); building = ensure in flight; missing = needs a run. */
	status: "ready" | "missing" | "building";
	cached: {
		slotKey: string;
		nodeCount: number;
		edgeCount: number;
		builtAt: string;
		graphJsonPath: string;
		matchesCurrent: boolean;
	} | null;
}

/** Alexandria repo crossed with package-layer cache status for the Package Layers tab. */
export interface PackageLayerRepoEntry {
	path: string;
	owner: string;
	name: string;
	purl: string;
	headSha: string;
	dirtyHash: string | null;
	slotKey: string;
	/** ready = cache matches HEAD(+dirty); building = ensure in flight; missing = needs a run. */
	status: "ready" | "missing" | "building";
	cached: {
		slotKey: string;
		packageCount: number;
		isMonorepo: boolean;
		rootPackageName?: string;
		builtAt: string;
		packagesJsonPath: string;
		matchesCurrent: boolean;
	} | null;
}

/** Locally cloned GitHub repository listed in the Merged PRs tab. */
export interface MergedPullRequestRepo {
	owner: string;
	name: string;
	path: string;
	url: string;
}

/** Overview stats for a locally cloned repository shown beside its File City. */
export interface RepoInsights {
	description?: string;
	createdAt?: string;
	lastMergeAt?: string;
	lastCommit?: {
		sha: string;
		message: string;
		committedAt: string;
	};
	lineCount?: number;
	fileCount?: number;
	contributorCount?: number;
	contributors: Array<{
		id: string;
		name: string;
		lines: number;
		files: string[];
		avatarUrl?: string;
	}>;
	warnings?: string[];
}

export interface GithubApiRateLimit {
	limit: number;
	remaining: number;
	resetAt: string;
}

/** How a file changed in a commit or pull request. */
export type FileChangeStatus =
	| "added"
	| "modified"
	| "deleted"
	| "renamed"
	| "copied";

/** One changed path with its change kind and line counts. */
export interface FileChange {
	/** Repo-relative path after the change. */
	path: string;
	status: FileChangeStatus;
	/** Original path for renames and copies. */
	previousPath?: string;
	/** Lines added in this file, when known. */
	additions?: number;
	/** Lines deleted in this file, when known. */
	deletions?: number;
}

/** A merged pull request returned by GitHub's search API. */
export interface MergedPullRequest {
	owner: string;
	repo: string;
	number: number;
	title: string;
	url: string;
	author?: string;
	authorAvatarUrl?: string;
	mergedAt: string;
	/** Changed repo-relative paths, fetched on demand when the PR is expanded. */
	files?: string[];
	/** Preloaded change statuses, used by fixtures or warm caches. */
	changes?: FileChange[];
}

/** A commit on a locally cloned repo's current branch, from `git log`. */
export interface RepoCommit {
	owner: string;
	repo: string;
	sha: string;
	/** First line of the commit message. */
	message: string;
	/** Local branch the commit was read from, when known. */
	branch?: string;
	/** Author display: GitHub login when the email is a noreply address, else the git author name. */
	author?: string;
	authorEmail?: string;
	authorAvatarUrl?: string;
	/** Author date (ISO 8601 with offset), from `git log %aI`. */
	committedAt: string;
	/** Changed repo-relative paths, inline from the local log. Merge commits
	 *  report their diff against the first parent. */
	files?: string[];
	/** Same paths with added / modified / deleted / renamed status. */
	changes?: FileChange[];
	/** Total lines added across this commit, when available. */
	additions?: number;
	/** Total lines deleted across this commit, when available. */
	deletions?: number;
	/** True when the commit has more than one parent. */
	merge?: boolean;
}

/** Source-bound experimental Jev complexity estimate. */
export interface ConstructComplexity {
	/** Jev estimate from 0 (simple) to 1 (complex), not a static-analysis metric. */
	score: number;
	confidence?: number;
	model: string;
	contentHash: string;
	checkedAt: string;
}

/** One fully verified construct — a construct whose last audit check passed. */
export interface VerifiedConstruct {
	/** Owning model. */
	modelId: string;
	modelTitle: string;
	/** Model-local component alias (stable across file moves). */
	alias: string;
	name: string;
	construct: string;
	symbol?: string;
	/** Repo-root-relative file the declaration lives in. */
	file: string;
	purl: string;
	/** Repo key (`pkg:github/owner/name`) the construct is grouped under. */
	repoKey: string;
	/** 1-based inclusive declaration span. */
	startLine: number;
	endLine: number;
	/** Content hash of the span, recomputed on read to confirm freshness. */
	contentHash: string;
	/** ISO time of the audit that verified this construct. */
	auditedAt: string;
	/**
	 * Path shown in the list — relative to the owning package root when the
	 * repo has package info, else the full repo-relative path. `file` always
	 * stays repo-relative (it is what the span read resolves against).
	 */
	packageRelativeFile: string;
}

/** One package's verified constructs, as a divider group in the Constructs tab. */
export interface VerifiedConstructPackage {
	/** Repo-relative package root; "" for the repo root / ungrouped bucket. */
	path: string;
	/** Package name (`@scope/name`); "" when no package info is available. */
	name: string;
	version?: string;
	packageManager?: string;
	/** The repo's root package in a monorepo. */
	isMonorepoRoot?: boolean;
	description?: string;
	/** Repo-relative path to the manifest (package.json / Cargo.toml / …). */
	manifestPath?: string;
	constructs: VerifiedConstruct[];
}

/** Verified constructs for one repo, grouped by package. */
export interface VerifiedConstructRepo {
	repoKey: string;
	owner: string;
	name: string;
	/** True when the cached package slice produced the grouping. */
	hasPackageInfo: boolean;
	/** True when package discovery found a monorepo. */
	isMonorepo: boolean;
	/** Divider groups (repo root first). One group when no package info. */
	packages: VerifiedConstructPackage[];
}

/** Graph discovery is not a subsystem-model audit. */
export interface SourceConstruct {
	id: string;
	name: string;
	symbol: string;
	construct: string;
	file: string;
	purl: string;
	repoKey: string;
	packageRelativeFile: string;
	graphNodeIds: string[];
	graphStartLine?: number;
	verification: {
		status: "verified" | "unresolved" | "unsupported" | "error";
		evidence: string;
		checkedAt: string;
	};
	span?: { startLine: number; endLine: number; contentHash: string };
	models: Array<{ modelId: string; modelTitle: string; alias: string }>;
}

export interface ConstructInventoryPackage extends Omit<VerifiedConstructPackage, "constructs"> {
	constructs: SourceConstruct[];
}

export interface ConstructInventoryRepo extends Omit<VerifiedConstructRepo, "packages"> {
	packages: ConstructInventoryPackage[];
	graphStatus: "unknown" | "ready" | "missing" | "building";
	/** Directory hint only; does not assert freshness or verification. */
	hasCachedGraph?: boolean;
	modelCount?: number;
	inventorySource?: "model-audits";
	/** Counts candidates, not graph nodes or all declarations in the source tree. */
	coverage: Record<SourceConstruct["verification"]["status"], number>;
	error?: string;
}

export interface TabSummary {
	id: string;
	kind: "library" | "tour" | "agent-sessions" | "maintenance-sessions" | "session-events" | "repo-insights" | "subsystem-model" | "agent-walkthrough" | "subsystem-c4" | "c4-sketch" | "package-graph" | "deployment-prs" | "subsystem-showcase" | "subsystems" | "shared-subsystems" | "remote-subsystem-model" | "constructs" | "maintenance" | "graphify" | "package-layers" | "opencode-v2" | "merged-pull-requests" | "recent-commits";
	title: string;
	mode?: ViewerMode;
	/** For `subsystem-model` tabs — absolute path to the persisted JSON. */
	path?: string;
}

export interface TabFullState {
	ok: boolean;
	error?: string;
	id: string;
	kind: TabSummary["kind"];
	sourceId?: string;
	modelKey?: string;
	title: string;
	mode?: ViewerMode;
	repoRoot?: string;
	tourFilePath?: string;
	sessionId?: string;
	/** For `repo-insights` tabs — the repository identity the view renders. */
	repoOwner?: string;
	repoName?: string;
	/** For `session-events` tabs — agent label when known. */
	agent?: string;
	/** For `subsystem-model` tabs — the graph id the tab renders. */
	graphId?: string;
	/** For `subsystem-c4` tabs — which C4 source to request. */
	c4Source?: SubsystemC4Source;
	/** For `c4-sketch` and `deployment-prs` tabs — the sketch the tab renders/scopes to. */
	sketchId?: string;
	/** For `package-graph` tabs — the stored graph the tab renders. */
	packageGraphId?: string;
	/** For `subsystem-model` tabs opened from a trail row — the
	 *  trail to select when the view mounts. */
	focusTrailId?: string;
	/** For `subsystem-model` tabs opened with the issues view — whether the
	 *  sidebar starts on the issues list, and which layer it focuses. */
	showIssues?: boolean;
	focusIssueCategory?: string;
	/** For `subsystem-model` tabs — the live Maintain session whose collapsible
	 *  event panel is mounted over the graph (opened from the live strip). */
	liveSessionId?: string;
	liveTitle?: string;
	liveAgent?: string;
	/** For `subsystem-showcase` tabs — the ordered model ids to display. */
	showcaseIds?: string[];
	payload?: unknown;
	/** Repo identity resolved host-side (git origin / explicit remote).
	 *  `owner === "local"` means no GitHub origin was found; any other owner is a
	 *  GitHub identity the header can link to. Mirrors the library rows. */
	owner?: string;
	repo?: string;
}

export interface LibraryEntry {
	/** Absolute path to the cached tour JSON. */
	file: string;
	id: string;
	title: string;
	anchor: string; // "<ns>/<name>" or "by-id"
	owner?: string;
	repo?: string;
	mtimeMs: number;
}

/** Local `git config user.name` / `user.email`. */
export interface GitConfigIdentity {
	name?: string;
	email?: string;
}

/** Identity of the person using the viewer, resolved host-side from
 *  gh CLI → git config. */
export interface UserIdentity {
	login?: string;
	name?: string;
	avatarUrl?: string;
	htmlUrl?: string;
	source: "gh" | "git" | "none";
	/** Local git config, always read even when signed in to GitHub. */
	git?: GitConfigIdentity;
}

/** Status of the opencode v2 server, probed host-side the same way opencode's
 *  own daemon does it: read the registration (`service.json` / `server.json` in
 *  the opencode state dir) for the URL, read the `password` file for Basic
 *  auth, then GET `/api/info` (v2's liveness endpoint, which reports the
 *  version too; `/api/health` is the fallback for older servers).
 *  `running: false` also covers "no registration on disk" (the server was
 *  never started / has exited). */
export interface OpencodeServerStatus {
	running: boolean;
	/** The server's URL when running, e.g. `http://127.0.0.1:4096`. */
	url?: string;
	/** opencode version from the registration file, when running. */
	version?: string;
}

/** One session in the header's server-session list — active now, or active
 *  within the recent window. `lastEvent` is the most recent event the host's
 *  `/api/event` subscription has seen for the session (type + wall-clock time);
 *  it keeps moving while the session works, even between list polls. */
export interface ServerSessionRow {
	sessionId: string;
	/** Session title from the server's list response. */
	title?: string;
	/** Live state from `/api/session/status` or `session.status` events.
	 *  Absent means idle (the server's status map deletes idle entries). */
	status?: "busy" | "retry" | "idle";
	/** The provider error on a `retry` status, when reported. */
	retryMessage?: string;
	/** Epoch ms of the session's last update (from the list response or an
	 *  observed event). */
	updatedAt?: number;
	lastEvent?: { type: string; at: number };
}

/** The renderer → host request surface. Keyed by RPC name. Defined as a `type`
 *  (not `interface`) so it satisfies electrobun's index-signature schema
 *  constraint (`{ [key: string]: { params; response } }`) on both sides. */
export type StudioRequests = {
	listTabs: {
		params: Record<string, never>;
		response: {
			tabs: TabSummary[];
			/** Which tab the host suggests showing: the boot start tab, a tour
			 *  seeded by LOAD_TOUR, or the last tab the renderer reported via
			 *  setActiveTab. The renderer owns the active tab; it applies this
			 *  only as its initial/resume value (until the user clicks). */
			suggestedActiveTabId: string;
			/** Whether this webview is the main window or a detached tab window.
			 *  Each window only sees the tabs it hosts. */
			windowRole: "main" | "detached";
		};
	};
	getTab: {
		params: { id: string };
		response: TabFullState;
	};
	setActiveTab: {
		params: { id: string };
		response: { ok: boolean; error?: string };
	};
	closeTab: {
		params: { id: string };
		response: { ok: boolean; error?: string };
	};
	/** Move a transient tab into its own window. `dropPoint` (screen
	 *  coordinates of a drag release) places the window under the cursor;
	 *  without it the host picks a default frame. The host rebroadcasts
	 *  tabsChanged to every window, so the tab leaves this strip and appears in
	 *  the new one. */
	detachTab: {
		params: { id: string; dropPoint?: { screenX: number; screenY: number } };
		response: { ok: boolean; windowId?: number; error?: string };
	};
	/** Move a detached tab back into the main window; its window closes once it
	 *  hosts no tabs. */
	attachTab: {
		params: { id: string };
		response: { ok: boolean; error?: string };
	};
	readFile: {
		params: { tabId: string; path: string; repo?: string };
		response: { ok: boolean; content?: string; error?: string };
	};
	/**
	 * Read a subsystem component file by purl + repo-relative path (for the
	 * Subsystems tab file preview, which has no single repo root).
	 * Sandboxed to the purl's local checkout, like the subsystem-model read.
	 */
	readSubsystemFile: {
		params: { purl?: string; file: string };
		response: { ok: boolean; content?: string; error?: string };
	};
	/**
	 * Read one pinned declaration span (Constructs tab) and confirm it against
	 * its stored content hash. `verified` reports whether the span still hashes
	 * to `contentHash`; the text is returned either way so the caller can show
	 * drift, but a `verified: false` span must not render as verified.
	 */
	readSubsystemSpan: {
		params: {
			purl: string;
			file: string;
			startLine: number;
			endLine: number;
			contentHash: string;
		};
		response: { ok: boolean; text?: string; verified?: boolean; error?: string };
	};
	/** Explicit, source-backed Jev complexity experiment for the Constructs tab. */
	assessConstructComplexity: {
		params: {
			purl: string;
			file: string;
			startLine: number;
			endLine: number;
			contentHash: string;
		};
		response: { ok: boolean; result?: ConstructComplexity; error?: string };
	};
	getFileTree: {
		params: { tabId: string; path?: string };
		response: { files: Array<{ path: string; size: number }> };
	};
	/**
	 * File tree of a repo resolved from one of its purls (via the Alexandria
	 * registry). Powers the Subsystems map: each repo in a subsystem model gets
	 * a full-file city built from its own checkout. Empty `files` + `error`
	 * when no local checkout is registered for the purl.
	 */
	getRepoFileTree: {
		params: { purl: string };
		response: {
			files: Array<{ path: string; size: number }>;
			repoRoot?: string;
			error?: string;
		};
	};
	listTours: {
		params: Record<string, never>;
		response: { entries: LibraryEntry[] };
	};
	listSessions: {
		/** How many days back to list (opencode applies it as the SQL cutoff;
		 *  cline/pi/grok return their full lists and the renderer window-filters).
		 *  Defaults to 7 when omitted. */
		params: { days?: number };
		response: {
			groups: SessionGroup[];
			standalone: SessionSummary[];
			/** True when opencode has at least one session older than the requested
			 *  window — the signal for the renderer's "Load more" affordance. */
			hasMore?: boolean;
		};
	};
	/** Historical Maintain sessions only (from opencode.db). Not live SSE. */
	listMaintainSessions: {
		params: { days?: number; limit?: number };
		response: {
			sessions: SessionSummary[];
			hasMore?: boolean;
		};
	};
	/**
	 * Persisted Maintain run log — the durable sessionId -> graphId association
	 * per subsystem model. Omit `graphId` for every model's runs (newest first).
	 */
	listSubsystemModelRuns: {
		params: { graphId?: string; days?: number; limit?: number };
		response: {
			ok: boolean;
			error?: string;
			runs: SubsystemModelRun[];
		};
	};
	getSessionEvents: {
		params: {
			sessionId: string;
			/** Include the full raw event payloads. Off by default because raw
			 *  payloads reach hundreds of MB per session; the session-events tab
			 *  (the raw → normalized → accumulated feed) requests them. */
			includeRaw?: boolean;
			/** Page window over the built event set (by seq). The session-events
			 *  tab pages so each RPC message stays bounded instead of shipping
			 *  the whole session's raw payloads at once. */
			offset?: number;
			limit?: number;
			/** Serve the processed timeline from the on-disk session cache.
			 *  Defaults to true. Live refreshes (the 30s poll of working
			 *  sessions) pass false so a growing session is always re-processed
			 *  from raw rather than served stale. */
			useCache?: boolean;
		};
		response: {
			ok: boolean;
			error?: string;
			events?: SessionEventRow[];
			/** Total rows in the built set, for pagination. */
			total?: number;
			/** True when more rows exist beyond this page. */
			hasMore?: boolean;
			repoRoot?: string;
			repos?: RepoInfo[];
			session?: { slug: string; title: string; agent?: string };
		};
	};
	getAgentSessionsOverview: {
		/** How many days back the overview covers (defaults to 7). */
		params: {
			days?: number;
			/** `maintain` = historical Maintain runs only. Default `agents`. */
			scope?: "agents" | "maintain";
		};
		response: {
			ok: boolean;
			error?: string;
			groups: SessionGroup[];
			standalone: SessionSummary[];
			/** True when opencode has at least one session older than the
			 *  requested window — the signal for the renderer's "Load more"
			 *  affordance. */
			hasMore?: boolean;
			/** Every processed session in the window, with its full (trimmed)
			 *  event timeline, so the renderer can assemble the Agent Sessions
			 *  view from a single call instead of N getSessionEvents
			 *  round-trips. Served from the host's resident store / disk cache. */
			processed: Array<{
				id: string;
				agent: string;
				session: { slug: string; title: string; agent?: string };
				repoRoot?: string;
				repos: RepoInfo[];
				events: SessionEventRow[];
			}>;
		};
	};
	openSessionEventsTab: {
		params: { sessionId: string; title?: string; agent?: string };
		response: { ok: boolean; error?: string; tabId?: string };
	};
	openRepoInsightsTab: {
		params: { owner: string; repo: string };
		response: { ok: boolean; error?: string; tabId?: string };
	};
	/** Open a merged-PR feed scoped to the repos declared by a C4 sketch. */
	openDeploymentPullRequestsTab: {
		params: { sketchId: string };
		response: { ok: boolean; error?: string; tabId?: string };
	};
	getSubsystemModel: {
		params: { graphId: string };
		response: { ok: boolean; error?: string; graph?: StoredSubsystemModel };
	};
	getSubsystemModelPath: {
		params: { graphId: string };
		response: { ok: boolean; error?: string; path?: string };
	};
	listRemoteModelSources: {
		params: Record<string, never>;
		response: { ok: boolean; sources?: RemoteModelSource[]; error?: string };
	};
	configureRemoteModelSource: {
		params: { input: RemoteModelSourceInput };
		response: { ok: boolean; source?: RemoteModelSource; preview?: RemoteModelPage; error?: string };
	};
	listRemoteModels: {
		params: { sourceId: string; cursor?: string };
		response: { ok: boolean; page?: RemoteModelPage; error?: string };
	};
	getRemoteModel: {
		params: { sourceId: string; key: string };
		response: { ok: boolean; model?: RemoteModel; error?: string };
	};
	openRemoteModel: {
		params: { sourceId: string; key: string };
		response: { ok: boolean; tabId?: string; error?: string };
	};
	/**
	 * Apply a partial patch to a stored model from the renderer — e.g. the
	 * flows panel's drag-reorder writing the reordered `trails`. Only the
	 * keys present are applied; the host merges, re-verifies, writes, and
	 * broadcasts the change (so every surface reloads).
	 */
	updateSubsystemModel: {
		params: {
			graphId: string;
			patch: {
				title?: string;
				description?: string;
				notes?: string;
				trails?: SubsystemTrail[];
			};
		};
		response: { ok: boolean; error?: string; graph?: StoredSubsystemModel };
	};
	listSubsystemModels: {
		params: Record<string, never>;
		response: { graphs: SubsystemModelSummary[] };
	};
	/**
	 * Lightweight PR → model index for the merged-PRs tab. Reads the store
	 * index only (no per-model graphify/audit work), so polling it while the
	 * tab is open is cheap. Links disappear with their model.
	 */
	listPullRequestModelLinks: {
		params: Record<string, never>;
		response: { links: PullRequestModelLink[] };
	};
	/**
	 * Attach or detach pull requests on an existing model. The create/update
	 * paths accept `pullRequests` too; this is the small bot-facing mutation
	 * that does not require resending the whole model.
	 */
	linkSubsystemModelPullRequests: {
		params: {
			graphId: string;
			pullRequests: SubsystemModelPullRequestRef[];
			mode?: "add" | "replace" | "remove";
		};
		response: { ok: boolean; graph?: StoredSubsystemModel; error?: string };
	};
	/**
	 * Every fully verified construct across all stored models, grouped by repo.
	 * Derived from *persisted* audits (no audit is run) — a construct appears
	 * when its saved check is `verified` (exact graphify anchor, construct
	 * classified, signature confirmed, declaration span fresh). Retained for
	 * legacy model-audit consumers; the Constructs tab uses listConstructInventory.
	 */
	listVerifiedConstructs: {
		params: Record<string, never>;
		response: { ok: boolean; error?: string; repos: VerifiedConstructRepo[] };
	};
	/** Search Alexandria repository metadata without starting analysis. */
	searchConstructRepositories: {
		params: { query: string };
		response: { ok: boolean; error?: string; repos: ConstructInventoryRepo[] };
	};
	listConstructInventory: {
		params: Record<string, never>;
		response: { ok: boolean; error?: string; repos: ConstructInventoryRepo[] };
	};
	getConstructInventory: {
		params: { purl: string };
		response: { ok: boolean; loading: boolean; error?: string; repo?: ConstructInventoryRepo };
	};
	/**
	 * Whole-repo history bounds for a registered checkout: total commits and the
	 * root commit's age. Read-only; never starts an analysis. Backs the
	 * repository-age line in the Constructs tab.
	 */
	getConstructRepositoryInfo: {
		params: { purl: string };
		response: { ok: boolean; error?: string; commits?: number; firstCommitAt?: string; ageDays?: number };
	};
	/**
	 * Cumulative, repo-level construct timeline: a forward walk from an epoch
	 * with a durable cursor. `extend` processes the oldest not-yet-analyzed
	 * commits after the cursor and appends compact events; `get` reads the
	 * checkpoint (meta + summary) without starting work. Extending a
	 * long history is resumable — each call is capped by commits and minutes.
	 */
	getConstructTimeline: {
		params: { purl: string };
		response: { ok: boolean; error?: string; meta?: ConstructTimelineMeta; summary?: ConstructTimelineSummary };
	};
	getConstructTimelineFiles: {
		params: { purl: string; sha: string };
		response: { ok: boolean; error?: string; snapshot?: ConstructTimelineFileSnapshot };
	};
	getConstructTimelineHistory: {
		params: { purl: string };
		response: { ok: boolean; error?: string; commits?: ConstructTimelineCommit[] };
	};
	extendConstructTimeline: {
		params: { purl: string; options?: ConstructTimelineOptions };
		response: { ok: boolean; error?: string; meta?: ConstructTimelineMeta };
	};
	cancelConstructTimeline: {
		params: { purl: string };
		response: { ok: boolean; error?: string };
	};
	/** Deletes only the selected repository's managed timeline cache; requires idle analysis. */
	resetConstructTimeline: {
		params: { purl: string };
		response: { ok: boolean; error?: string };
	};
	/**
	 * Aggregate Maintain overview: per-model verification progress, pending
	 * proposals across models, and in-flight Maintain runs. Backs the ambient
	 * header chip + maintenance panel.
	 */
	getMaintenanceOverview: {
		params: Record<string, never>;
		response: { ok: boolean; error?: string; overview?: MaintenanceOverview };
	};
	/**
	 * Compose every stored model touching one repo-key into a single graph.
	 * The merge runs host-side over full documents; edges are rebased to
	 * canonical aliases so the returned document renders as-is. Read-only —
	 * corrections go to source models via proposals.
	 *
	 * `modelIds` scopes the merge to a subset (a showcase tab's set): only
	 * those models are considered. Omitted = every model touching the repo.
	 */
	getComposedSubsystemModel: {
		params: { repoKey: string; modelIds?: string[] };
		response: {
			ok: boolean;
			error?: string;
			document?: {
				title: string;
				description?: string;
				components: SubsystemComponent[];
				trails?: SubsystemTrail[];
			};
			sidecar?: MergeSidecar;
			modelIds?: string[];
		};
	};
	openSubsystemModel: {
		params: {
			graphId: string;
			trailId?: string;
			/** Force the sidebar's issues view open when the tab mounts. */
			showIssues?: boolean;
			/** With `showIssues`, land focused on this verification layer. */
			focusIssueCategory?: string;
		};
		response: { ok: boolean; error?: string; tabId?: string };
	};
	/**
	 * Read a drawable C4 projection for one model. `auto` prefers accepted
	 * containers when one claims a process key this model uses, else drafts
	 * containers from `process` keys. Read-only — nothing is written.
	 */
	getSubsystemC4Model: {
		params: { graphId: string; source?: SubsystemC4Source };
		response: { ok: boolean; error?: string; projection?: SubsystemC4Projection };
	};
	/** Open (or focus) a model's C4 tab. */
	openSubsystemC4Model: {
		params: { graphId: string; source?: SubsystemC4Source };
		response: { ok: boolean; error?: string; tabId?: string };
	};
	/** List C4 sketches, optionally filtered to one repo key. */
	listC4Sketches: {
		params: { repoKey?: string };
		response: { ok: boolean; error?: string; sketches?: C4SketchSummary[] };
	};
	/** Read one sketch by id. */
	getC4Sketch: {
		params: { sketchId: string };
		response: {
			ok: boolean;
			error?: string;
			sketch?: C4Sketch;
			/** Absolute path of the sketch's JSON file on disk, for copy-location flows. */
			path?: string;
		};
	};
	/** Open (or focus) a sketch tab. */
	openC4Sketch: {
		params: { sketchId: string };
		response: { ok: boolean; error?: string; tabId?: string };
	};
	/** Delete a sketch and close any tab rendering it. */
	deleteC4Sketch: {
		params: { sketchId: string };
		response: { ok: boolean; error?: string };
	};
	/** List stored package graphs, optionally for one repo key. */
	listPackageGraphs: {
		params: { repoKey?: string };
		response: { ok: boolean; error?: string; packageGraphs?: PackageGraphSummary[] };
	};
	/** Read one package graph by id. */
	getPackageGraph: {
		params: { packageGraphId: string };
		response: {
			ok: boolean;
			error?: string;
			packageGraph?: StoredPackageGraph;
			/** Absolute path of the graph's JSON file on disk, for copy-location flows. */
			path?: string;
		};
	};
	/** Open (or focus) a package graph tab. */
	openPackageGraph: {
		params: { packageGraphId: string };
		response: { ok: boolean; error?: string; tabId?: string };
	};
	/** Delete a package graph and close any tab rendering it. */
	deletePackageGraph: {
		params: { packageGraphId: string };
		response: { ok: boolean; error?: string };
	};
	/**
	 * Live-deployment observations for the given resource keys — what the
	 * container cards join to their `deployment` anchors. Keys with no stored
	 * observation are simply absent from the result.
	 */
	getDeploymentObservations: {
		params: { resourceKeys: string[] };
		response: { ok: boolean; observations: C4DeploymentObservation[] };
	};
	/** Providers the host can check live, and whether each is connected. */
	getDeploymentProviders: {
		params: Record<string, never>;
		response: { ok: boolean; providers: DeploymentProviderStatus[] };
	};
	/**
	 * Verify a provider token and store it in the OS keychain. The token is
	 * never sent back. `accounts` comes back when one must be chosen.
	 */
	connectDeploymentProvider: {
		params: { provider: string; token: string; accountId?: string };
		response: {
			ok: boolean;
			error?: string;
			provider?: DeploymentProviderStatus;
			accounts?: Array<{ id: string; name: string }>;
		};
	};
	disconnectDeploymentProvider: {
		params: { provider: string };
		response: { ok: boolean; error?: string };
	};
	/** Look at the named resources now; the result lands in the observation store. */
	checkDeployments: {
		params: { resourceKeys: string[] };
		response: { ok: boolean; error?: string; checked: number };
	};
	deleteSubsystemModel: {
		params: { graphId: string };
		response: { ok: boolean; error?: string };
	};
	/**
	 * Publish the portable document for a stored model as a public GitHub
	 * gist. Creates on first share; PATCHes the linked gist when `gist` is
	 * already stamped on the record. Requires a local GitHub token
	 * (`gh auth token` or the git credential helper).
	 */
	shareSubsystemModelAsGist: {
		params: { graphId: string };
		response: {
			ok: boolean;
			error?: string;
			gistId?: string;
			gistUrl?: string;
			viewUrl?: string;
			fileName?: string;
			created?: boolean;
		};
	};
	/**
	 * Verify one subsystem component against filesystem + graphify cache
	 * (anchor resolve). Does not run extract — cache must already be ready.
	 */
	verifySubsystemComponent: {
		params: { graphId: string; componentAlias: string };
		response: SubsystemComponentVerificationResult;
	};
	/**
	 * Resolve one symbol referenced by a declaration against the cached graphify
	 * graph for its repo, returning what graphify knows (declaration / source /
	 * candidates). Does not run extract — cache must already be ready.
	 */
	inspectSubsystemSymbol: {
		params: {
			purl: string;
			file?: string;
			symbol: string;
			nodeId?: string;
		};
		response: SymbolInspection;
	};
	/**
	 * Dry-run deterministic audit of a whole subsystem model (files, symbols,
	 * declarations, graphify anchors). Does not mutate the stored graph.
	 * Persists the report under ~/.principal/subsystem-model-audits for reuse.
	 * Trail affinity is not included — reserved for a later agent pass.
	 */
	auditSubsystemModel: {
		params: { graphId: string };
		response: {
			ok: boolean;
			error?: string;
			report?: SubsystemModelAuditReport;
			/** Fingerprint saved with the report (for stale detection). */
			fingerprint?: string;
		};
	};
	/**
	 * Dry-run the deterministic audit over several models, one at a time. Each
	 * model is marked auditing (surfaced via `getMaintenanceOverview.auditing`)
	 * and broadcast as it finishes, so the Maintain rows show progress in place.
	 * Fire-and-forget: returns immediately; results land via broadcasts.
	 */
	auditSubsystemModels: {
		params: { graphIds: string[] };
		response: { ok: boolean; started?: boolean };
	};
	/**
	 * Apply a deterministic audit fix (e.g. adopt graphify signature bags when
	 * the model has no named types). Re-audits and returns the fresh report.
	 */
	applySubsystemModelAuditFix: {
		params: {
			graphId: string;
			fixId:
				| "adopt_graphify_signature"
				| "adopt_graphify_file"
				| "adopt_graphify_declaration_ref"
				| "adopt_tree_sitter_span";
			/** One component, or omit to apply every adoptable instance of this fix. */
			componentAlias?: string;
		};
		response: {
			ok: boolean;
			error?: string;
			applied?: number;
			report?: SubsystemModelAuditReport;
			fingerprint?: string;
		};
	};
	/**
	 * One-click fixes staged by the last audit, grouped by kind, awaiting the
	 * user's confirmation. `null` when the setting is off or nothing was found.
	 */
	getPendingAuditFixes: {
		params: { graphId: string };
		response: {
			ok: boolean;
			error?: string;
			groups: SubsystemModelAuditFixGroup[];
		};
	};
	/** Apply (or dismiss) a staged batch of one-click fixes for one model. */
	resolvePendingAuditFixes: {
		params: { graphId: string; apply: boolean };
		response: {
			ok: boolean;
			error?: string;
			applied?: number;
			report?: SubsystemModelAuditReport;
			fingerprint?: string;
		};
	};
	/**
	 * Load the last persisted audit report for a model.
	 * `stale: true` when model/graphify inputs changed since the report was saved.
	 */
	/**
	 * The expensive provenance tier — the per-commit walk and the remote's
	 * position on it.
	 *
	 * Split from the cheap snapshot because it is a whole-log read per
	 * referenced repo: unbounded in range size, and multiplied by every model on
	 * a list pass if it were not lazy. Call it when a provenance strip is
	 * actually expanded, and cache the result per model.
	 */
	getModelProvenanceDetail: {
		params: { id: string };
		response: ModelProvenanceDetail;
	};
	getSubsystemModelAudit: {
		params: { graphId: string };
		response: {
			ok: boolean;
			error?: string;
			report?: SubsystemModelAuditReport;
			stale?: boolean;
			fingerprint?: string;
			checkedAt?: string;
			/** Per-lane statuses (same derivation the maintainer shows) so the
			 * issues list can tell "verified clean" from "nothing to verify". */
			lanes?: Record<SubsystemVerificationLane, VerificationLaneStatus>;
		};
	};
	/**
	 * The next Maintain stage the router would run for a model, from its
	 * persisted audit — or null when nothing is queued. Drives the graph
	 * sidebar's Agents tab.
	 */
	getSubsystemModelNextRoute: {
		params: { graphId: string };
		response: {
			ok: boolean;
			error?: string;
			next?: {
				agent: string;
				layer: "construct" | "static-topology" | "dynamic-topology" | "trail";
				mode: "issues" | "verify";
			} | null;
		};
	};
	/**
	 * Build a route-agnostic markdown brief of a model's verification state,
	 * for copying to an agent as context (ask questions about what is / isn't
	 * verified). Not filtered to a Maintain agent/lane/mode.
	 */
	getSubsystemModelBrief: {
		params: { graphId: string };
		response: {
			ok: boolean;
			error?: string;
			brief?: string;
			checkedAt?: string;
			stale?: boolean;
		};
	};
	/** Pending (and optionally resolved) agent correction proposals for a model. */
	listSubsystemModelProposals: {
		params: { graphId: string; includeResolved?: boolean };
		response: {
			ok: boolean;
			error?: string;
			proposals?: SubsystemModelProposal[];
			pendingCount?: number;
		};
	};
	/**
	 * Record an agent correction proposal. Does not mutate the model unless
	 * `autoAcceptSubsystemModelProposals` is enabled in viewer settings.
	 */
	proposeSubsystemModelCorrection: {
		params: {
			graphId: string;
			rationale: string;
			changes: SubsystemModelProposalChange[];
			finding?: SubsystemModelProposal["finding"];
			author?: string;
			/** Maintain run that produced this proposal (from the brief). Optional so older curls keep working. */
			runId?: string;
		};
		response: {
			ok: boolean;
			error?: string;
			proposal?: SubsystemModelProposal;
			/** True when settings auto-accepted and the model was updated. */
			autoAccepted?: boolean;
		};
	};
	acceptSubsystemModelProposal: {
		params: { graphId: string; proposalId: string };
		response: {
			ok: boolean;
			error?: string;
			proposal?: SubsystemModelProposal;
		};
	};
	rejectSubsystemModelProposal: {
		params: { graphId: string; proposalId: string };
		response: {
			ok: boolean;
			error?: string;
			proposal?: SubsystemModelProposal;
		};
	};
	/**
	 * Delete every pending correction proposal across all stored models.
	 * Resolved (accepted/rejected) proposals are kept; model files are not
	 * mutated. Emits `subsystemModelProposalsChanged` for each affected graph.
	 */
	deleteAllSubsystemModelProposals: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			error?: string;
			deleted?: number;
		};
	};
	/**
	 * Delete every pending correction proposal for one stored model. Resolved
	 * proposals are kept; the model file is not mutated. Emits
	 * `subsystemModelProposalsChanged` for the graph.
	 */
	deleteSubsystemModelProposals: {
		params: { graphId: string };
		response: { ok: boolean; error?: string };
	};
	/**
	 * Score a pending proposal with the Jev second-opinion gate and persist
	 * the result on the proposal. Idempotent unless `force` — returns the
	 * cached opinion when one already exists. Fail-open: Jev errors are
	 * surfaced on `proposal.secondOpinion.error`, never as RPC failure
	 * unless the proposal itself is missing.
	 */
	scoreSubsystemModelProposal: {
		params: { graphId: string; proposalId: string; force?: boolean };
		response: {
			ok: boolean;
			error?: string;
			proposal?: SubsystemModelProposal;
			cached?: boolean;
		};
	};
	/**
	 * Start a background Maintain OpenCode run for this model.
	 * Host re-audits and routes: construct issues → construct-fixer,
	 * package/module containment issues → package-module-fixer; unconfirmed
	 * claims → construct-verifier, package-module-verifier, or
	 * runtime-topology-verifier; fully_verified → no-op.
	 * Progress via `subsystemModelMaintainChanged`. Does not auto-accept
	 * proposals.
	 */
	maintainSubsystemModel: {
		params: {
			graphId: string;
			/** Available OpenCode `provider/id`; null selects Auto, omitted uses settings. */
			model?: string | null;
			/** Persist `model` (or clear when null) as subsystemMaintainerModel. */
			remember?: boolean;
		};
		response: {
			ok: boolean;
			started?: boolean;
			error?: string;
			/** Catalog-resolved model selected for this run. */
			model?: string;
			/** True when a run is already in flight for this graph. */
			alreadyRunning?: boolean;
		};
	};
	/**
	 * Open (or focus) the live Maintain events panel over a model's graph tab
	 * for a run's OpenCode session. Used to open the panel on demand instead of
	 * when a run starts.
	 */
	openMaintainLive: {
		params: {
			sessionId: string;
			graphId: string;
			title?: string;
			agent?: string;
		};
		response: { ok: boolean; tabId?: string; error?: string };
	};
	/**
	 * Available tool-capable models from the executing V2 server catalog.
	 * `configured` is the persisted picker override. Scope discovery to the
	 * model's repository when graphId is provided.
	 */
	getSubsystemMaintainerModels: {
		params: { refresh?: boolean; graphId?: string };
		response: {
			ok: boolean;
			error?: string;
			/** Model that will be used on the next Maintain run. */
			resolved?: string;
			source?: "settings" | "env" | "auto";
			/** Persisted override, or null when auto. */
			configured?: string | null;
			/** Available free tool-capable models from the server catalog. */
			freeModels?: Array<{
				ref: string;
				id: string;
				providerID: string;
				name?: string;
			}>;
			/** All available tool-capable maintainer models. */
			models?: Array<{
				ref: string;
				id: string;
				providerID: string;
				name?: string;
			}>;
			/** Available Zen Go (`opencode-go/*`) tool-capable models. */
			goModels?: Array<{
				ref: string;
				id: string;
				providerID: string;
				name?: string;
			}>;
			/** Optional hint when a saved model is no longer available. */
			note?: string;
		};
	};
	/** Ollama reachability, pulled models, and how the judge / agents use it. */
	getOllamaStatus: {
		params: Record<string, never>;
		response: { ok: boolean; error?: string; status?: OllamaIntegrationStatus };
	};
	/**
	 * Point the judge and/or Maintain agents at Ollama. Validates models
	 * against the live catalog, writes OpenCode's `ollama` provider, and
	 * restarts the OpenCode service when the agent model changes.
	 */
	configureOllama: {
		params: OllamaConfigureInput;
		response: { ok: boolean; error?: string; outcome?: OllamaConfigureOutcome };
	};
	/** Ask the configured judge one canned question and time it. */
	probeJudge: {
		params: Record<string, never>;
		response: JudgeProbeResult;
	};
	getGraphifyStatus: {
		params: { detailed?: boolean };
		response: GraphifyCliStatus;
	};
	getOpencodeV2Status: {
		params: { detailed?: boolean };
		response: OpencodeV2Status;
	};
	/**
	 * Download the latest OpenCode V2 binary to `~/.opencode/bin/opencode2`
	 * when `opencode2` is missing. Returns immediately with `started` while
	 * work continues; listen for `opencodeV2Changed`.
	 */
	installOpencodeV2: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			error?: string;
			started?: boolean;
			status?: OpencodeV2Status;
		};
	};
	/** Re-download the latest OpenCode V2 binary over an existing `opencode2`. */
	updateOpencodeV2: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			error?: string;
			started?: boolean;
			status?: OpencodeV2Status;
		};
	};
	/** Snapshot of the OpenCode V2 debug probe (session + event feed). */
	getOpencodeV2ProbeState: {
		params: Record<string, never>;
		response: OpencodeV2ProbeState;
	};
	/**
	 * Ensure the V2 service, open `/api/event`, create a short session, and
	 * prompt it. Events stream via `opencodeV2ProbeChanged`.
	 */
	startOpencodeV2Probe: {
		params: { message?: string; directory?: string };
		response: {
			ok: boolean;
			error?: string;
			started?: boolean;
			sessionId?: string;
		};
	};
	stopOpencodeV2Probe: {
		params: Record<string, never>;
		response: { ok: boolean };
	};
	/** Buffered agent walkthrough events for a model, so a tab opened after the first event can replay them. */
	getAgentWalkthroughEvents: {
		params: { graphId: string };
		response: { ok: boolean; events: AgentWalkthroughEvent[] };
	};
	/** Snapshot of a live OpenCode V2 session event feed (Maintain tab). */
	getOpencodeLiveFeed: {
		params: { sessionId: string };
		response: {
			ok: boolean;
			sessionId?: string;
			status?: "starting" | "running" | "done" | "error";
			events?: OpencodeV2ProbeEvent[];
			/** Every event ever seen; `events` is only the rolling tail. */
			total?: number;
			error?: string | null;
			title?: string;
			agent?: string;
			graphId?: string;
		};
	};
	/**
	 * Whether a Maintain agent run is in flight for a model (and its live
	 * session). Used by the graph view's Agents tab to restore run state when
	 * the tab remounts.
	 */
	getMaintainRunState: {
		params: { graphId: string };
		response: {
			ok: boolean;
			running: boolean;
			sessionId?: string;
			title?: string;
			agent?: string;
			status?: "starting" | "running" | "done" | "error";
		};
	};
	/**
	 * Current Studio package version vs npm latest. When `detailed` is true the
	 * host also hits the registry (may return cached local status first while a
	 * background refresh is in flight — see `studioVersionChanged`).
	 */
	getStudioVersionStatus: {
		params: { detailed?: boolean };
		response: StudioVersionStatus;
	};
	/**
	 * Quit and relaunch via `npx @principal-ai/subsystems-studio@latest`.
	 * `started: true` means this process is about to exit.
	 */
	updateStudio: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			error?: string;
			started?: boolean;
			status?: StudioVersionStatus;
		};
	};
	listGraphifyGraphs: {
		params: Record<string, never>;
		response: { graphs: GraphifyGraphSummary[] };
	};
	listGraphifyRepos: {
		params: Record<string, never>;
		response: { repos: GraphifyRepoEntry[]; graphify: GraphifyCliStatus };
	};
	listMergedPullRequestRepos: {
		params: Record<string, never>;
		response: { repos: MergedPullRequestRepo[] };
	};
	listMergedPullRequests: {
		params: { owner: string; since: string; repo?: string };
		response: {
			ok: boolean;
			pullRequests: MergedPullRequest[];
			error?: string;
			errors?: string[];
			truncatedRepos?: string[];
		};
	};
	searchMergedPullRequestsByAuthor: {
		params: { owner: string; since: string; author: string };
		response: {
			ok: boolean;
			pullRequests: MergedPullRequest[];
			truncated?: boolean;
			error?: string;
		};
	};
	getMergedPullRequestFiles: {
		params: { owner: string; repo: string; number: number };
		response: {
			ok: boolean;
			files?: string[];
			changes?: FileChange[];
			error?: string;
			truncated?: boolean;
		};
	};
	getRepoCreatedAt: {
		params: { owner: string; repo: string };
		response: { ok: boolean; createdAt?: string; description?: string; error?: string };
	};
	getRepoLastMerge: {
		params: { owner: string; repo: string };
		response: { ok: boolean; lastMergeAt?: string; error?: string };
	};
	getRepoGitSummary: {
		params: { owner: string; repo: string };
		response: {
			ok: boolean;
			lastCommit?: RepoInsights["lastCommit"];
			contributorCount?: number;
			error?: string;
		};
	};
	getRepoLineBreakdown: {
		params: { owner: string; repo: string };
		response: {
			ok: boolean;
			lineCount?: number;
			fileCount?: number;
			contributors?: Array<{ id: string; name: string; lines: number; files: string[]; avatarUrl?: string }>;
			warnings?: string[];
			error?: string;
		};
	};
	getGithubApiRateLimit: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			authenticated?: boolean;
			core?: GithubApiRateLimit;
			search?: GithubApiRateLimit;
			error?: string;
		};
	};
	listRepoCommits: {
		params: { owner: string; since: string };
		response: {
			ok: boolean;
			commits: RepoCommit[];
			error?: string;
			errors?: string[];
			truncatedRepos?: string[];
		};
	};
	/**
	 * Ensure a graphify graph for a repo. Cache hits may return immediately;
	 * extracts run in the background and return `status: "building"`. Completion
	 * is pushed via `graphifyChanged` (host RPC is capped at a few seconds).
	 */
	ensureGraphifyGraph: {
		params: {
			purl: string;
			repoRoot?: string;
			force?: boolean;
		};
		response: {
			ok: boolean;
			error?: string;
			code?: string;
			installCommand?: string;
			status?: "hit" | "built" | "building";
			purl?: string;
			headSha?: string;
			dirtyHash?: string | null;
			slotKey?: string;
			repoRoot?: string;
			graphJsonPath?: string;
			nodeCount?: number;
			edgeCount?: number;
			durationMs?: number;
		};
	};
	listPackageLayers: {
		params: Record<string, never>;
		response: { layers: PackageLayerSummary[] };
	};
	listPackageLayerRepos: {
		params: Record<string, never>;
		response: { repos: PackageLayerRepoEntry[] };
	};
	/**
	 * Ensure codebase-composition package layers for a repo at the current
	 * HEAD(+dirty). Cache hits return immediately; long discovers may return
	 * `status: "building"` and finish via `packageLayersChanged`.
	 */
	ensurePackageLayers: {
		params: {
			purl: string;
			repoRoot?: string;
			force?: boolean;
		};
		response: {
			ok: boolean;
			error?: string;
			status?: "hit" | "built" | "building";
			purl?: string;
			headSha?: string;
			dirtyHash?: string | null;
			slotKey?: string;
			repoRoot?: string;
			packagesJsonPath?: string;
			packageCount?: number;
			isMonorepo?: boolean;
			durationMs?: number;
		};
	};
	/**
	 * Install / update / uninstall start in the background when they would
	 * exceed the RPC window. `started: true` means listen for `graphifyChanged`.
	 */
	installGraphify: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			error?: string;
			bin?: string;
			started?: boolean;
			status?: GraphifyCliStatus;
		};
	};
	updateGraphify: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			error?: string;
			bin?: string;
			started?: boolean;
			status?: GraphifyCliStatus;
		};
	};
	uninstallGraphify: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			error?: string;
			bin?: string;
			started?: boolean;
			status?: GraphifyCliStatus;
		};
	};
	openTourFromCache: {
		params: { file: string; repoRoot?: string };
		response: { ok: boolean; error?: string; tabId?: string };
	};
	openExternal: {
		params: { url: string };
		response: { ok: boolean };
	};
	/**
	 * Write text to the system clipboard from the host. Unlike the webview's
	 * `navigator.clipboard`, this needs no transient user activation, so it works
	 * after an async RPC fetch (e.g. building a brief before copying it).
	 */
	writeClipboard: {
		params: { text: string };
		response: { ok: boolean; error?: string };
	};
	openFile: {
		params: { purl: string };
		response: { ok: boolean; error?: string };
	};
	getUserIdentity: {
		params: Record<string, never>;
		response: UserIdentity;
	};
	/** Read the persisted viewer settings (default-tab visibility flags, etc.). */
	getSettings: {
		params: Record<string, never>;
		response: ViewerSettings;
	};
	/** Merge-patch viewer settings, persist, and re-sync permanent tabs. */
	setSettings: {
		params: { settings: PartialViewerSettings };
		response: { ok: boolean; settings: ViewerSettings; error?: string };
	};
	/** Live regular-audit scheduler status (countdown / running). */
	getRegularAuditStatus: {
		params: Record<string, never>;
		response: RegularAuditStatus;
	};
	getOpencodeServerStatus: {
		params: Record<string, never>;
		response: OpencodeServerStatus;
	};
	getServerSessions: {
		params: Record<string, never>;
		response: {
			ok: boolean;
			/** False when no opencode server registration is on disk. */
			running: boolean;
			error?: string;
			sessions: ServerSessionRow[];
		};
	};
	/** Start/stop the host's live `/api/event` subscription. While active, the
	 *  host broadcasts `serverEventsChanged` with each session's latest event
	 *  so the header's session list stays live without polling. */
	setServerEventWatch: {
		params: { active: boolean };
		response: { ok: boolean };
	};
	/** Snapshot of the shared repository monitoring daemon (Settings → Repository monitor). */
	getRepoMonitorStatus: {
		params: Record<string, never>;
		response: RepoMonitorDiagnostics;
	};
	/** Connect to the daemon, spawning one when none is running. */
	startRepoMonitor: {
		params: Record<string, never>;
		response: { ok: boolean; error?: string; status: RepoMonitorDiagnostics };
	};
	/** Ask the daemon to exit and spawn a fresh one. Other clients reconnect on their own. */
	restartRepoMonitor: {
		params: Record<string, never>;
		response: { ok: boolean; error?: string; status: RepoMonitorDiagnostics };
	};
	/** Drop and rebuild every cache slice the daemon holds for one repo. */
	rebuildRepoMonitorRepo: {
		params: { path: string };
		response: { ok: boolean; error?: string };
	};
	/**
	 * Fast-forward the checked-out branch of the repo behind `purl` toward
	 * its upstream. Refusals (dirty tree, detached HEAD, no upstream,
	 * diverged) come back as `{ ok: false, error }`; the daemon never touches
	 * the repo except by fast-forward.
	 */
	fastForwardRepo: {
		params: { purl: string };
		response: {
			ok: boolean;
			branch?: string;
			upstream?: string;
			before?: string | null;
			after?: string | null;
			moved?: boolean;
			fetched?: boolean;
			repoRoot?: string;
			error?: string;
		};
	};
}

/** Host → renderer notifications. Keyed by message name. */
export type StudioMessages = {
	/** Active theme changed in the host or through the local HTTP bridge. */
	themeChanged: {
		themeName: string;
		theme: import("@principal-ade/industry-theme").Theme;
	};
	/** Fired when the tab list changes (LOAD_TRAIL, close, host-initiated
	 *  opens). The renderer refreshes its registry from listTabs. `focusTabId`
	 *  is present when the host wants a specific tab on screen (a tab it just
	 *  created, or an external activation) — the renderer applies it to its own
	 *  active-tab state; when absent the renderer keeps its current selection. */
	tabsChanged: {
		focusTabId?: string;
	};
	/** The warm-up worker re-processed these sessions (a live-refresh request)
	 *  and their disk cache is now fresh. The renderer should re-fetch them. */
	sessionsUpdated: {
		sessionIds: string[];
	};
	/** Live "last event" updates for the sessions the host is watching via its
	 *  single `/api/event` subscription. Each row carries at least `sessionId`
	 *  plus `lastEvent` (and `status` when the last event was a status change).
	 *  The renderer merges these by `sessionId` into its list snapshot. */
	serverEventsChanged: {
		sessions: ServerSessionRow[];
	};
	/**
	 * Graphify background work finished or CLI status refreshed (PyPI check,
	 * install/update/uninstall, ensure extract). Renderer should refresh the
	 * Graphify tab / CLI modal from this instead of awaiting long RPCs.
	 */
	graphifyChanged: {
		kind: "cli" | "ensure" | "repos";
		status?: GraphifyCliStatus;
		/** Set when a background CLI action or ensure failed. */
		error?: string;
		purl?: string;
		ensure?: {
			ok: boolean;
			error?: string;
			code?: string;
			status?: "hit" | "built" | "building";
			nodeCount?: number;
			edgeCount?: number;
			durationMs?: number;
		};
	};
	/**
	 * Package-layer ensure finished. Renderer should refresh the Package Layers
	 * tab from this instead of awaiting long RPCs.
	 */
	packageLayersChanged: {
		kind: "ensure" | "repos";
		error?: string;
		purl?: string;
		ensure?: {
			ok: boolean;
			error?: string;
			status?: "hit" | "built" | "building";
			packageCount?: number;
			isMonorepo?: boolean;
			durationMs?: number;
		};
	};
	/** A C4 sketch was written through the store or changed on disk externally. */
	c4SketchChanged: {
		sketchId: string;
		reason: "created" | "updated" | "deleted" | "external";
	};
	/** A package graph was written through the store or changed on disk externally. */
	packageGraphChanged: {
		packageGraphId: string;
		reason: "created" | "updated" | "deleted" | "external";
	};
	/**
	 * A subsystem graph was created/updated/deleted via the store API, or its
	 * on-disk file changed under ~/.principal/subsystem-models (external edit).
	 * List tab should re-fetch; an open graph tab should reload when `graphId`
	 * matches.
	 */
	subsystemModelChanged: {
		graphId: string;
		reason: "created" | "updated" | "deleted" | "external";
	};
	/** An agent drove a subsystem model view (guide, working, host-local proposals). */
	agentWalkthroughEvent: {
		graphId: string;
		event: AgentWalkthroughEvent;
	};
	/** Agent proposals created / accepted / rejected for a model. */
	subsystemModelProposalsChanged: {
		graphId: string;
		pendingCount: number;
	};
	/** The persisted Maintain run log for a model changed (start / finish). */
	subsystemModelRunsChanged: {
		graphId: string;
	};
	/** Maintain agent run started / finished (a fixer or verifier agent). */
	subsystemModelMaintainChanged: {
		graphId: string;
		status: "running" | "done" | "error";
		error?: string;
		pendingCount?: number;
		summary?: string;
		/** OpenCode model used for the run. */
		model?: string;
		/** Which Maintain agent ran (or was selected). */
		agent?:
			| "construct-verifier"
			| "package-module-verifier"
			| "runtime-topology-verifier"
			| "container-verifier"
			| "trail-verifier"
			| "construct-fixer"
			| "package-module-fixer";
		/** True when audit was fully verified and no agent ran. */
		skipped?: boolean;
		/** Sequenced-run outcome (multi-stage Maintain). */
		outcome?: "converged" | "needs_unblock" | "stalled" | "cap" | "error";
		/** Stages run in this sequence. */
		stages?: number;
		/** Stage that left pending proposals when `outcome === "needs_unblock"`. */
		blockedAt?: {
			agent?:
				| "construct-verifier"
				| "package-module-verifier"
				| "runtime-topology-verifier"
				| "container-verifier"
				| "trail-verifier"
				| "construct-fixer"
				| "package-module-fixer";
			layer:
				| "construct"
				| "static-topology"
				| "dynamic-topology"
				| "trail";
			mode: "issues" | "verify";
		};
	};
	/** Host regular-audit scheduler status changed (enable/interval/tick/running). */
	regularAuditChanged: RegularAuditStatus;
	/** The repository monitoring daemon connected, dropped or changed state. */
	repoMonitorChanged: RepoMonitorDiagnostics;
	/** npm latest check finished (or failed). Header Update button should refresh. */
	studioVersionChanged: {
		status: StudioVersionStatus;
		error?: string;
	};
	/**
	 * OpenCode V2 CLI status refreshed (npm beta check, install/update finished).
	 * OpenCode V2 debug tab should refresh from this.
	 */
	opencodeV2Changed: {
		status: OpencodeV2Status;
		error?: string;
	};
	/** Live probe session + SSE event feed for the OpenCode V2 debug tab. */
	opencodeV2ProbeChanged: {
		state: OpencodeV2ProbeState;
	};
	/**
	 * Live OpenCode V2 SSE feed for a Maintain (or other agent) session.
	 * Keyed by sessionId; renderer merges into the graph's live events panel.
	 */
	opencodeLiveFeedChanged: {
		sessionId: string;
		status: "starting" | "running" | "done" | "error";
		events: OpencodeV2ProbeEvent[];
		/** Every event ever seen; `events` is only the rolling tail. */
		total: number;
		error?: string | null;
		title?: string;
		agent?: string;
		graphId?: string;
	};
	/**
	 * Open / retarget the collapsible live Maintain events panel over a model's
	 * graph tab. Sent when the Maintenance tab's live strip is clicked; an
	 * already-mounted graph view updates in place.
	 */
	maintainLivePanelChanged: {
		graphId: string;
		sessionId: string;
		title?: string;
		agent?: string;
	};
}

/** The bun side of the RPC, wrapper-agnostic — host wraps it in
 *  `RPCSchema<…>`, the renderer passes it straight to `defineRPC<…>`. */
export interface StudioSchema {
	requests: StudioRequests;
	messages: StudioMessages;
}

/** What is safe to show about a provider connection. Never a token. */
export interface DeploymentProviderStatus {
	provider: string;
	connected: boolean;
	account?: string;
	accountId?: string;
	connectedAt?: string;
	checkedAt?: string;
	error?: string;
}
