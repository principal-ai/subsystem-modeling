/**
 * Renderer-side RPC spine for the principal-studio mainview.
 *
 * Owns the electrobun view instance and the module-scope singletons the view
 * surfaces share (tab-reload + library-refresh subscriptions). Components
 * import `electrobun` / `refreshLibrary` / `reloadSubscribers` / `callReadFile`
 * from here instead of re-initializing the bridge or prop-drilling the refresh
 * callbacks. The RPC *schema* and payload types come from src/shared/contract.ts
 * — the single cross-process contract shared with the bun host.
 */

import Electrobun, { Electroview } from "electrobun/view";
import type {
	ServerSessionRow,
	StudioMessages,
	StudioRequests,
} from "../shared/contract";

type StudioRPC = {
	bun: {
		requests: StudioRequests;
		messages: StudioMessages;
	};
	webview: {
		requests: Record<string, never>;
		messages: StudioMessages;
	};
};

// Subscribers wired up in App: each becomes a callback that re-runs listTabs.
// The bun host fires `tabsChanged` after tabs open/close; the callback receives
// the host's focus suggestion (a tab it wants on screen) so the renderer can
// apply it to its own active-tab state.
export const reloadSubscribers = new Set<(focusTabId?: string) => void>();

/** The root theme provider follows host/bridge theme changes. */
export const themeChangeSubscribers = new Set<
	(payload: StudioMessages["themeChanged"]) => void
>();

/** The Subsystems map reacts immediately when its Settings flag changes. */
export const showFailedRepoCityCardsSubscribers = new Set<
	(enabled: boolean) => void
>();

// The mounted Agent Sessions view registers here so it re-fetches sessions the
// host's warm-up worker just refreshed (their disk cache is now fresh). The
// host fires `sessionsUpdated` after a live-refresh pass completes.
export const sessionRefreshers = new Set<(sessionIds: string[]) => void>();

// The mounted LibraryView registers its refresh here so the top-level AppHeader
// can trigger a re-fetch of the tour list without prop-drilling through
// ActiveTab. Only the library tab's view registers, so this is effectively a
// single-entry set.
export const libraryRefreshers = new Set<() => void>();
export function refreshLibrary(): void {
	for (const fn of libraryRefreshers) fn();
}

// The mounted server-session popover registers here. The bun host's single
// /api/event subscription pushes each session's latest event through
// `serverEventsChanged`; subscribers merge the rows into its list snapshot.
export const serverEventSubscribers = new Set<(sessions: ServerSessionRow[]) => void>();

/** Graphify background jobs (ensure / CLI install) push `graphifyChanged`. */
export const graphifyChangeSubscribers = new Set<
	(payload: StudioMessages["graphifyChanged"]) => void
>();

/** Package-layer ensure jobs push `packageLayersChanged`. */
export const packageLayersChangeSubscribers = new Set<
	(payload: StudioMessages["packageLayersChanged"]) => void
>();

/** Studio npm version check push (`studioVersionChanged`). */
export const studioVersionChangeSubscribers = new Set<
	(payload: StudioMessages["studioVersionChanged"]) => void
>();

/** OpenCode V2 CLI detect/install push (`opencodeV2Changed`). */
export const opencodeV2ChangeSubscribers = new Set<
	(payload: StudioMessages["opencodeV2Changed"]) => void
>();

/** OpenCode V2 probe SSE feed push (`opencodeV2ProbeChanged`). */
export const opencodeV2ProbeChangeSubscribers = new Set<
	(payload: StudioMessages["opencodeV2ProbeChanged"]) => void
>();

/** Live Maintain / agent session SSE feed (`opencodeLiveFeedChanged`). */
export const opencodeLiveFeedSubscribers = new Set<
	(payload: StudioMessages["opencodeLiveFeedChanged"]) => void
>();

/** Open / retarget the graph's collapsible live Maintain panel
 *  (`maintainLivePanelChanged`). */
export const maintainLivePanelSubscribers = new Set<
	(payload: StudioMessages["maintainLivePanelChanged"]) => void
>();

/** Subsystem graph store writes + disk watch push `subsystemModelChanged`. */
export const subsystemModelChangeSubscribers = new Set<
	(payload: StudioMessages["subsystemModelChanged"]) => void
>();

/** C4 sketch store writes + disk watch push `c4SketchChanged`. */
export const c4SketchChangeSubscribers = new Set<
	(payload: StudioMessages["c4SketchChanged"]) => void
>();

/** Package graph store writes + disk watch push `packageGraphChanged`. */
export const packageGraphChangeSubscribers = new Set<
	(payload: StudioMessages["packageGraphChanged"]) => void
>();

/** Agent walkthrough events push `agentWalkthroughEvent`. */
export const agentWalkthroughEventSubscribers = new Set<
	(payload: StudioMessages["agentWalkthroughEvent"]) => void
>();

/** Agent correction proposals push `subsystemModelProposalsChanged`. */
export const subsystemModelProposalsChangeSubscribers = new Set<
	(payload: StudioMessages["subsystemModelProposalsChanged"]) => void
>();

/** Maintain agent runs push `subsystemModelMaintainChanged`. */
export const subsystemModelMaintainChangeSubscribers = new Set<
	(payload: StudioMessages["subsystemModelMaintainChanged"]) => void
>();

/** Persisted Maintain run log changes push `subsystemModelRunsChanged`. */
export const subsystemModelRunsChangeSubscribers = new Set<
	(payload: StudioMessages["subsystemModelRunsChanged"]) => void
>();

/** Regular audit scheduler status push (`regularAuditChanged`). */
export const regularAuditChangeSubscribers = new Set<
	(payload: StudioMessages["regularAuditChanged"]) => void
>();

/** Repository monitoring daemon status push (`repoMonitorChanged`). */
export const repoMonitorChangeSubscribers = new Set<
	(payload: StudioMessages["repoMonitorChanged"]) => void
>();

const rpc = Electroview.defineRPC<StudioRPC>({
	// S3 source validation can read several pages before finding model previews.
	// Repo-monitor tree requests can exceed several minutes on a cold/large
	// checkout: register and getFileTree each have a 120s timeout plus one retry.
	maxRequestTime: 600_000,
	handlers: {
		requests: {},
		messages: {
			themeChanged: (payload) => {
				for (const fn of themeChangeSubscribers) fn(payload);
			},
			tabsChanged: (payload) => {
				for (const fn of reloadSubscribers) fn(payload?.focusTabId);
			},
			sessionsUpdated: (payload) => {
				const sessionIds = payload?.sessionIds ?? [];
				if (sessionIds.length === 0) return;
				for (const fn of sessionRefreshers) fn(sessionIds);
			},
			serverEventsChanged: (payload) => {
				const sessions = payload?.sessions ?? [];
				if (sessions.length === 0) return;
				for (const fn of serverEventSubscribers) fn(sessions);
			},
			graphifyChanged: (payload) => {
				for (const fn of graphifyChangeSubscribers) fn(payload);
			},
			packageLayersChanged: (payload) => {
				for (const fn of packageLayersChangeSubscribers) fn(payload);
			},
			studioVersionChanged: (payload) => {
				for (const fn of studioVersionChangeSubscribers) fn(payload);
			},
			opencodeV2Changed: (payload) => {
				for (const fn of opencodeV2ChangeSubscribers) fn(payload);
			},
			opencodeV2ProbeChanged: (payload) => {
				for (const fn of opencodeV2ProbeChangeSubscribers) fn(payload);
			},
			opencodeLiveFeedChanged: (payload) => {
				for (const fn of opencodeLiveFeedSubscribers) fn(payload);
			},
			maintainLivePanelChanged: (payload) => {
				for (const fn of maintainLivePanelSubscribers) fn(payload);
			},
			subsystemModelChanged: (payload) => {
				for (const fn of subsystemModelChangeSubscribers) fn(payload);
			},
			c4SketchChanged: (payload) => {
				for (const fn of c4SketchChangeSubscribers) fn(payload);
			},
			packageGraphChanged: (payload) => {
				for (const fn of packageGraphChangeSubscribers) fn(payload);
			},
			agentWalkthroughEvent: (payload) => {
				for (const fn of agentWalkthroughEventSubscribers) fn(payload);
			},
			subsystemModelProposalsChanged: (payload) => {
				for (const fn of subsystemModelProposalsChangeSubscribers) fn(payload);
			},
			subsystemModelMaintainChanged: (payload) => {
				for (const fn of subsystemModelMaintainChangeSubscribers) fn(payload);
			},
			subsystemModelRunsChanged: (payload) => {
				for (const fn of subsystemModelRunsChangeSubscribers) fn(payload);
			},
			regularAuditChanged: (payload) => {
				for (const fn of regularAuditChangeSubscribers) fn(payload);
			},
			repoMonitorChanged: (payload) => {
				for (const fn of repoMonitorChangeSubscribers) fn(payload);
			},
		},
	},
});

export const electrobun = new Electrobun.Electroview({ rpc });

function describeRpcFailure(method: string, params: unknown): string {
	let paramsSummary = "";
	try {
		const s = JSON.stringify(params ?? null);
		paramsSummary = s.length > 240 ? s.slice(0, 237) + "..." : s;
	} catch {
		paramsSummary = "[unserializable]";
	}
	return `method="${method}" params=${paramsSummary}`;
}

function describeRpcCaller(): string {
	const frames = (new Error().stack ?? "").split("\n").slice(2, 9);
	for (const raw of frames) {
		const f = raw.trim();
		const named = f.match(/(?:^|@)([A-Za-z_$][\w$.]{1,40})(?:@|\s|\(|$)/);
		if (named) {
			const name = named[1];
			if (name !== "anonymous" && !name.includes("describeRpcCaller"))
				return name;
		}
		const pos = f.match(/:(\d+):\d+$/);
		if (pos) return `line ${pos[1]}`;
	}
	return frames[0]?.trim().slice(0, 60) ?? "unknown";
}

const rawRequest = electrobun.rpc!.request as unknown as Record<
	string,
	(params?: unknown) => Promise<unknown>
>;

const enrichedRequest = new Proxy({} as Record<string, unknown>, {
	get(_target, method: string) {
		const fn = rawRequest[method];
		if (typeof fn !== "function") return fn;
		return (params?: unknown) => {
			const caller = describeRpcCaller();
			return Promise.resolve(fn(params)).catch((err: unknown) => {
				const message = err instanceof Error ? err.message : String(err);
				if (message.includes("RPC request timed out")) {
					throw new Error(
						`RPC request timed out. ${describeRpcFailure(method, params)} caller=${caller}`,
					);
				}
				throw err;
			});
		};
	},
});

(electrobun.rpc as unknown as { request: typeof rawRequest }).request =
	enrichedRequest as typeof rawRequest;

export function callReadFile(tabId: string, path: string): Promise<string> {
	return electrobun.rpc!.request.readFile({ tabId, path }).then((res) => {
		if (!res.ok) throw new Error(res.error ?? "readFile failed");
		return res.content ?? "";
	});
}
