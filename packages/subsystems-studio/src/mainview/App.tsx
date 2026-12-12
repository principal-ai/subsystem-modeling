/**
 * App — top-level shell for the principal-studio mainview. Owns the tab list +
 * active tab, the ErrorBoundary that wraps the tree, and ActiveTab (the
 * loading/error/ready dispatch that renders the current tab's view).
 */

import {
	Component,
	useCallback,
	useEffect,
	useLayoutEffect,
	useReducer,
	useRef,
	useState,
} from "react";
import type { ErrorInfo, ReactNode } from "react";
import { useTheme } from "@principal-ade/industry-theme";
import { GitFileTreeBuilder } from "@principal-ai/repository-abstraction";
import type { IntroductionTour } from "@principal-ai/file-city-builder";
import type { TabSummary } from "../shared/contract";
import { electrobun, reloadSubscribers } from "./rpc";
import type { TabState } from "./types";
import { CenteredMessage } from "./ui";
import { AppHeader } from "./components/AppHeader";
import { TabStrip } from "./components/TabStrip";
import type { TabDropPoint } from "./components/TabStrip";
import { AgentSessionsOverviewView } from "./views/AgentSessions";
import { LibraryView } from "./views/LibraryView";
import { SubsystemModelsView } from "./views/SubsystemModelsView";
import { SharedSubsystemsView } from "./views/SharedSubsystemsView";
import { RemoteSubsystemModelView } from "./views/RemoteSubsystemModelView";
import { VerifiedConstructsView } from "./views/VerifiedConstructsView";
import { MaintenanceView } from "./views/MaintenanceView";
import { GraphifyReposView } from "./views/GraphifyReposView";
import { PackageLayersReposView } from "./views/PackageLayersReposView";
import { OpencodeV2DebugView } from "./views/OpencodeV2DebugView";
import { MergedPullRequestsView } from "./views/MergedPullRequestsView";
import { RepoCommitsView } from "./views/RepoCommitsView";
import { RepoInsightsView } from "./views/RepoInsightsView";
import { SessionEventsView } from "./views/SessionEventsView";
import { SubsystemModelView } from "./views/SubsystemModelView";
import { SubsystemC4View } from "./views/SubsystemC4View";
import { C4SketchView } from "./views/C4SketchView";
import { PackageGraphView } from "./views/PackageGraphView";
import { AgentWalkthroughView } from "./agentWalkthrough/AgentWalkthroughView";
import { DeploymentPullRequestsView } from "./views/DeploymentPullRequestsView";
import { TourViewer } from "./views/TourViewer";

interface BoundaryState {
	error: Error | null;
	info: string;
}

class ErrorBoundary extends Component<
	{ children: ReactNode },
	BoundaryState
> {
	state: BoundaryState = { error: null, info: "" };
	static getDerivedStateFromError(error: Error): BoundaryState {
		return { error, info: "" };
	}
	componentDidCatch(error: Error, info: ErrorInfo): void {
		this.setState({ error, info: info.componentStack ?? "" });
		console.error("[principal-studio] render error:", error, info);
	}
	render(): ReactNode {
		if (this.state.error) {
			return (
				<pre
					style={{
						width: "100vw",
						height: "100vh",
						background: "#1a0e0e",
						color: "#ffaaaa",
						padding: 24,
						margin: 0,
						overflow: "auto",
						fontSize: 12,
						fontFamily: "ui-monospace, monospace",
						whiteSpace: "pre-wrap",
					}}
				>
					{`Render error:\n\n${this.state.error.name}: ${this.state.error.message}\n\nStack:\n${this.state.error.stack ?? "(none)"}\n\nComponent stack:\n${this.state.info}`}
				</pre>
			);
		}
		return this.props.children;
	}
}

// Permanent, non-payload tab ids. These views stay mounted once visited
// (hidden while inactive), so heavy views like the library don't reload every
// time you switch back to them. Payload tabs are excluded — each one mounts a
// full 3D city, so only the active payload is mounted at a time.
const STATIC_TAB_IDS = new Set([
	"library",
	"agent-sessions",
	"maintenance-sessions",
	"subsystems",
	"shared-subsystems",
	"constructs",
	"maintenance",
	"graphify",
	"package-layers",
	"opencode-v2",
	"merged-pull-requests",
	"recent-commits",
]);

// Permanent tabs carry no host payload — their resolved state is known from the
// tab id alone, so they mount without a getTab round-trip. The static views
// fetch their own data; gating their mount on the host left a blank pane for as
// long as getTab sat behind a busy host.
function staticTabState(tabId: string): TabState | null {
	if (tabId === "library") return { kind: "library" };
	if (tabId === "agent-sessions") return { kind: "agent-sessions" };
	if (tabId === "maintenance-sessions") return { kind: "maintenance-sessions" };
	if (tabId === "subsystems") return { kind: "subsystems" };
	if (tabId === "shared-subsystems") return { kind: "shared-subsystems" };
	if (tabId === "constructs") return { kind: "constructs" };
	if (tabId === "maintenance") return { kind: "maintenance" };
	if (tabId === "graphify") return { kind: "graphify" };
	if (tabId === "package-layers") return { kind: "package-layers" };
	if (tabId === "opencode-v2") return { kind: "opencode-v2" };
	if (tabId === "merged-pull-requests") return { kind: "merged-pull-requests" };
	if (tabId === "recent-commits") return { kind: "recent-commits" };
	return null;
}

// Rendered view for a resolved static tab, or null for transient states.
// `active` is true while this tab is the focused strip tab — permanent views
// stay mounted when inactive, so they use it for engage/reload behavior.
function renderStaticView(tabId: string, active: boolean): ReactNode | null {
	const state = staticTabState(tabId);
	if (!state) return null;
	if (state.kind === "library") return <LibraryView />;
	if (state.kind === "agent-sessions")
		return <AgentSessionsOverviewView active={active} />;
	if (state.kind === "maintenance-sessions")
		return <AgentSessionsOverviewView scope="maintain" active={active} />;
	if (state.kind === "subsystems") return <SubsystemModelsView />;
	if (state.kind === "shared-subsystems") return <SharedSubsystemsView active={active} />;
	if (state.kind === "constructs") return <VerifiedConstructsView />;
	if (state.kind === "maintenance") return <MaintenanceView />;
	if (state.kind === "graphify") return <GraphifyReposView />;
	if (state.kind === "package-layers") return <PackageLayersReposView />;
	if (state.kind === "opencode-v2") return <OpencodeV2DebugView />;
	if (state.kind === "merged-pull-requests") return <MergedPullRequestsView active={active} />;
	if (state.kind === "recent-commits") return <RepoCommitsView />;
	return null;
}

function ActiveTab({
	tabId,
	isStaticMounted,
	onRegister,
}: {
	tabId: string;
	isStaticMounted: boolean;
	onRegister: (id: string) => void;
}) {
	const [state, setState] = useState<TabState>(
		() => staticTabState(tabId) ?? { kind: "loading" },
	);

	useEffect(() => {
		// View already keep-mounted — it's live in the stack; nothing to load.
		if (isStaticMounted) return;
		// Static tabs are already resolved (state seeded above) — no getTab.
		if (staticTabState(tabId)) return;
		let cancelled = false;
		setState({ kind: "loading" });
		(async () => {
			try {
				const tab = await electrobun.rpc!.request.getTab({ id: tabId });
				if (cancelled) return;
				if (tab.kind === "session-events") {
					setState({
						kind: "session-events",
						id: tab.id,
						sessionId: tab.sessionId ?? "",
					});
					return;
				}
				if (tab.kind === "repo-insights") {
					setState({
						kind: "repo-insights",
						id: tab.id,
						owner: tab.repoOwner ?? "",
						repo: tab.repoName ?? "",
					});
					return;
				}
				if (tab.kind === "remote-subsystem-model") {
					setState({ kind: "remote-subsystem-model", id: tab.id, sourceId: tab.sourceId ?? "", modelKey: tab.modelKey ?? "" });
					return;
				}
				if (tab.kind === "subsystem-model") {
					setState({
						kind: "subsystem-model",
						id: tab.id,
						graphId: tab.graphId ?? "",
						trailId: tab.focusTrailId,
						showIssues: tab.showIssues,
						focusIssueCategory: tab.focusIssueCategory,
						liveSessionId: tab.liveSessionId,
						liveTitle: tab.liveTitle,
						liveAgent: tab.liveAgent,
					});
					return;
				}
				if (tab.kind === "subsystem-c4") {
					setState({
						kind: "subsystem-c4",
						id: tab.id,
						graphId: tab.graphId ?? "",
						source: tab.c4Source,
					});
					return;
				}
				if (tab.kind === "agent-walkthrough") {
					setState({
						kind: "agent-walkthrough",
						id: tab.id,
						graphId: tab.graphId ?? "",
					});
					return;
				}
				if (tab.kind === "c4-sketch") {
					setState({
						kind: "c4-sketch",
						id: tab.id,
						sketchId: tab.sketchId ?? "",
					});
					return;
				}
				if (tab.kind === "package-graph") {
					setState({
						kind: "package-graph",
						id: tab.id,
						packageGraphId: tab.packageGraphId ?? "",
					});
					return;
				}
				if (tab.kind === "deployment-prs") {
					setState({
						kind: "deployment-prs",
						id: tab.id,
						sketchId: tab.sketchId ?? "",
					});
					return;
				}
				if (tab.kind === "subsystem-showcase") {
					setState({
						kind: "subsystem-showcase",
						id: tab.id,
						title: tab.title,
						ids: tab.showcaseIds ?? [],
					});
					return;
				}
				if (!tab.ok || !tab.payload) {
					setState({
						kind: "error",
						message: tab.error ?? "Could not load tab",
					});
					return;
				}
				const tree = await electrobun.rpc!.request.getFileTree({ tabId });
				if (cancelled) return;
				const fileTree = new GitFileTreeBuilder().build({
					files: tree.files,
					rootPath: "/local",
					commitSha: "local",
					branch: "local",
				});
				if (tab.kind === "tour") {
					setState({
						kind: "ready-tour",
						id: tab.id,
						tour: tab.payload as IntroductionTour,
						fileTree,
						repoRoot: tab.repoRoot ?? "",
						owner: tab.owner,
						repo: tab.repo,
					});
					return;
				}
				// Tour tabs are the only kind that carries a payload here.
				setState({
					kind: "error",
					message: "This tab has no renderable payload.",
				});
			} catch (err) {
				if (cancelled) return;
				setState({
					kind: "error",
					message: err instanceof Error ? err.message : String(err),
				});
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [tabId, isStaticMounted]);

	// Once a static tab resolves, hand the view up to App so it stays mounted
	// in the keep-mounted stack. Layout effect so the view registers before
	// paint — no empty flash between resolve and show.
	useLayoutEffect(() => {
		if (isStaticMounted) return;
		if (!STATIC_TAB_IDS.has(tabId)) return;
		if (!staticTabState(tabId)) return;
		onRegister(tabId);
	}, [state, tabId, isStaticMounted, onRegister]);

	if (isStaticMounted) return null;
	if (state.kind === "loading") {
		// Agent / maintenance sessions mount their own loader — skip the generic
		// "Loading…" flash here.
		if (tabId === "agent-sessions" || tabId === "maintenance-sessions") return null;
		return <CenteredMessage title="Loading…" />;
	}
	if (state.kind === "error")
		return <CenteredMessage title="Could not load view" detail={state.message} />;
	if (state.kind === "ready-tour") {
		return (
			<TourViewer
				tabId={state.id}
				tour={state.tour}
				fileTree={state.fileTree}
				repoRoot={state.repoRoot}
				hostOwner={state.owner}
				hostRepo={state.repo}
			/>
		);
	}
	if (state.kind === "session-events") {
		return <SessionEventsView sessionId={state.sessionId} />;
	}
	if (state.kind === "repo-insights") {
		return <RepoInsightsView owner={state.owner} repo={state.repo} />;
	}
	if (state.kind === "remote-subsystem-model") {
		return <RemoteSubsystemModelView sourceId={state.sourceId} modelKey={state.modelKey} />;
	}
	if (state.kind === "subsystem-model") {
		return (
			<SubsystemModelView
				tabId={state.id}
				graphId={state.graphId}
				focusTrailId={state.trailId}
				showIssues={state.showIssues}
				focusIssueCategory={state.focusIssueCategory}
				liveSessionId={state.liveSessionId}
				liveTitle={state.liveTitle}
				liveAgent={state.liveAgent}
			/>
		);
	}
	if (state.kind === "subsystem-c4") {
		return (
			<SubsystemC4View
				tabId={state.id}
				graphId={state.graphId}
				source={state.source}
			/>
		);
	}
	if (state.kind === "agent-walkthrough") {
		return <AgentWalkthroughView graphId={state.graphId} />;
	}
	if (state.kind === "c4-sketch") {
		return <C4SketchView tabId={state.id} sketchId={state.sketchId} />;
	}
	if (state.kind === "package-graph") {
		return <PackageGraphView tabId={state.id} packageGraphId={state.packageGraphId} />;
	}
	if (state.kind === "deployment-prs") {
		return <DeploymentPullRequestsView tabId={state.id} sketchId={state.sketchId} />;
	}
	if (state.kind === "subsystem-showcase") {
		return (
			<SubsystemModelsView
				scope={{ ids: state.ids, title: state.title }}
			/>
		);
	}
	// Static tab resolved — the rendered view is registered with App's
	// keep-mounted stack and rendered there, not here.
	return null;
}

/**
 * Keep-alive wrapper for a subsystem-model tab. Resolves the tab once and
 * stays mounted (hidden while inactive) so its in-memory state survives tab
 * switches. Re-resolves when it regains focus so host-side deep links (issues
 * view, trail focus) still apply on reopen.
 */
function KeptSubsystemModelTab({
	tabId,
	active,
}: {
	tabId: string;
	active: boolean;
}) {
	const [state, setState] = useState<{
		graphId: string;
		trailId?: string;
		showIssues?: boolean;
		focusIssueCategory?: string;
		liveSessionId?: string;
		liveTitle?: string;
		liveAgent?: string;
	} | null>(null);

	const resolve = useCallback(() => {
		void electrobun.rpc!.request
			.getTab({ id: tabId })
			.then((tab) => {
				if (tab.kind !== "subsystem-model") return;
				setState({
					graphId: tab.graphId ?? "",
					trailId: tab.focusTrailId,
					showIssues: tab.showIssues,
					focusIssueCategory: tab.focusIssueCategory,
					liveSessionId: tab.liveSessionId,
					liveTitle: tab.liveTitle,
					liveAgent: tab.liveAgent,
				});
			})
			.catch(() => {
				/* host busy — the next focus/reload retries */
			});
	}, [tabId]);

	useEffect(() => {
		resolve();
	}, [resolve]);

	// Re-read the tab's focus fields each time it becomes active again.
	useEffect(() => {
		if (active) resolve();
	}, [active, resolve]);

	if (!state) {
		return active ? <CenteredMessage title="Loading…" /> : null;
	}
	return (
		<div
			style={{
				position: "absolute",
				inset: 0,
				display: active ? "flex" : "none",
				flexDirection: "column",
				overflow: "hidden",
			}}
		>
			<SubsystemModelView
				tabId={tabId}
				graphId={state.graphId}
				focusTrailId={state.trailId}
				showIssues={state.showIssues}
				focusIssueCategory={state.focusIssueCategory}
				liveSessionId={state.liveSessionId}
				liveTitle={state.liveTitle}
				liveAgent={state.liveAgent}
			/>
		</div>
	);
}

type WindowRole = "main" | "detached";

// Secondary windows load the same bundle with a preload script that stamps
// `window.__studioWindowRole`, so the first paint already omits the
// main-window header; listTabs confirms the role.
function initialWindowRole(): WindowRole {
	const role = (window as { __studioWindowRole?: unknown }).__studioWindowRole;
	return role === "detached" ? "detached" : "main";
}

/** Slim header for a detached window: the tab's title and a way back. */
function DetachedWindowBar({
	title,
	onMoveBack,
}: {
	title: string | undefined;
	onMoveBack: (() => void) | null;
}) {
	const { theme } = useTheme();
	const muted = theme.colors.textMuted;
	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				gap: 12,
				padding: "6px 12px",
				borderBottom: `1px solid ${theme.colors.border}`,
				background: theme.colors.backgroundSecondary,
				fontFamily: theme.fonts.body,
				fontSize: theme.fontSizes[1],
				color: muted,
				flexShrink: 0,
			}}
		>
			<span
				style={{
					flex: 1,
					minWidth: 0,
					overflow: "hidden",
					textOverflow: "ellipsis",
					whiteSpace: "nowrap",
				}}
			>
				{title ?? "Detached window"}
			</span>
			<button
				type="button"
				disabled={onMoveBack === null}
				onClick={() => onMoveBack?.()}
				title="Move this tab back to the main window"
				style={{
					background: "transparent",
					border: `1px solid ${theme.colors.border}`,
					borderRadius: 4,
					color: onMoveBack ? theme.colors.text : muted,
					cursor: onMoveBack ? "pointer" : "default",
					fontFamily: theme.fonts.body,
					fontSize: theme.fontSizes[1],
					padding: "3px 10px",
				}}
			>
				Move back to main window
			</button>
		</div>
	);
}

export function App() {
	const { theme } = useTheme();
	const [tabs, setTabs] = useState<TabSummary[]>([]);
	const [windowRole, setWindowRole] = useState<WindowRole>(initialWindowRole);
	// The renderer owns the on-screen tab: clicks apply locally and instantly.
	// The host only ever *suggests* a tab (boot/resume via listTabs, or a
	// focusTabId on tabsChanged when it opens a tab / is externally activated).
	const [activeTabId, setActiveTabId] = useState<string>("subsystems");
	// Read the current active tab without re-registering the refresh callback.
	const activeTabIdRef = useRef(activeTabId);
	activeTabIdRef.current = activeTabId;
	// Once the user clicks a tab, the host's boot/resume suggestion must not
	// override their own selection on a later listTabs.
	const userChoseRef = useRef(false);
	// False until the first listTabs lands. The seed above is a placeholder, so
	// the first refresh takes the host's suggestion (restored last tab, CLI start
	// tab, seeded tour) instead of the placeholder.
	const bootedRef = useRef(false);
	// Activation history (oldest → newest) for MRU fallback when the active
	// tab is closed. The renderer owns the on-screen tab, so it owns the
	// recency order — the host only keeps a single resume suggestion.
	const historyRef = useRef<string[]>([]);

	// Keep-mounted views for permanent tabs (library, agent sessions,
	// subsystems). Each view registers once on first visit and stays in the
	// stack hidden via display:none while inactive, so switching back doesn't
	// remount (and reload) it — except views that opt into `active`-driven refresh.
	const mountedStaticIds = useRef(new Set<string>());
	// Subsystem-model payload tabs are kept mounted too (they're React Flow
	// graphs, not 3D cities), so switching away and back preserves in-memory
	// state — live panel, run busy, scroll, graph focus. Heavy 3D payloads
	// (tours) still mount only while active.
	const mountedModelIds = useRef(new Set<string>());
	const [, bump] = useReducer((n: number) => n + 1, 0);

	const registerView = useCallback((id: string) => {
		if (mountedStaticIds.current.has(id)) return;
		mountedStaticIds.current.add(id);
		bump();
	}, []);

	// Register a subsystem-model tab the moment it becomes active, and prune
	// ids for closed tabs. Layout effect so the keep-alive stack mounts it
	// before paint (no blank frame between the strip click and the graph).
	useLayoutEffect(() => {
		const live = new Set(tabs.map((t) => t.id));
		let changed = false;
		for (const id of Array.from(mountedModelIds.current)) {
			if (!live.has(id)) {
				mountedModelIds.current.delete(id);
				changed = true;
			}
		}
		const active = tabs.find((t) => t.id === activeTabId);
		if (active?.kind === "subsystem-model" && !mountedModelIds.current.has(active.id)) {
			mountedModelIds.current.add(active.id);
			changed = true;
		}
		if (changed) bump();
	}, [tabs, activeTabId]);

	// Record each activation (newest last, deduped, capped) so closing the
	// active tab can fall back to the last active tab rather than strip order.
	useEffect(() => {
		const history = historyRef.current;
		const idx = history.lastIndexOf(activeTabId);
		if (idx !== -1) history.splice(idx, 1);
		history.push(activeTabId);
		if (history.length > 50) history.splice(0, history.length - 50);
	}, [activeTabId]);

	useEffect(() => {
		const refresh = async (focusTabId?: string) => {
			try {
				const result = await electrobun.rpc!.request.listTabs({});
				setTabs(result.tabs);
				setWindowRole(result.windowRole);
				const current = activeTabIdRef.current;
				const focusValid =
					focusTabId !== undefined &&
					result.tabs.some((t) => t.id === focusTabId);
				const currentValid = result.tabs.some((t) => t.id === current);
				const suggestionValid =
					!userChoseRef.current &&
					result.tabs.some((t) => t.id === result.suggestedActiveTabId);
				// Drop closed tabs from the MRU history (including the current
				// one when it was just closed) so the fallback only considers
				// tabs that still exist.
				const liveIds = new Set(result.tabs.map((t) => t.id));
				historyRef.current = historyRef.current.filter((id) =>
					liveIds.has(id),
				);
				let next: string;
				if (focusValid) next = focusTabId!;
				else if (!bootedRef.current && suggestionValid)
					next = result.suggestedActiveTabId;
				else if (currentValid) next = current;
				else {
					let mru: string | undefined;
					const history = historyRef.current;
					for (let i = history.length - 1; i >= 0; i--) {
						const candidate = history[i]!;
						if (liveIds.has(candidate)) {
							mru = candidate;
							break;
						}
					}
					if (mru !== undefined) next = mru;
					else if (suggestionValid) next = result.suggestedActiveTabId;
					else next = result.tabs[result.tabs.length - 1]?.id ?? "library";
				}
				if (next !== current) {
					setActiveTabId(next);
					// Fire-and-forget: the renderer already switched; this just
					// keeps the host's resume suggestion in sync.
					void electrobun.rpc!.request.setActiveTab({ id: next });
				}
				bootedRef.current = true;
			} catch (err) {
				console.error("[principal-studio] listTabs failed:", err);
			}
		};
		void refresh();
		reloadSubscribers.add(refresh);
		return () => {
			reloadSubscribers.delete(refresh);
		};
	}, []);

	const onSelect = useCallback((id: string) => {
		userChoseRef.current = true;
		// Switch immediately — the renderer owns the on-screen tab and never
		// waits on the host. The RPC just records the switch for resume.
		setActiveTabId(id);
		void electrobun.rpc!.request.setActiveTab({ id });
	}, []);

	const onClose = useCallback(
		(id: string) => {
			userChoseRef.current = true;
			// Free any keep-mounted view for the closed tab.
			mountedStaticIds.current.delete(id);
			mountedModelIds.current.delete(id);
			if (!tabs.some((t) => t.id === id)) {
				void electrobun.rpc!.request.closeTab({ id });
				return;
			}
			// Remove immediately — the renderer owns the on-screen tabs and
			// never waits on the host. The RPC just persists the close; the
			// next tabsChanged/listTabs reconciles (restoring the tab if the
			// host rejected the close).
			historyRef.current = historyRef.current.filter((h) => h !== id);
			const liveTabs = tabs.filter((t) => t.id !== id);
			setTabs(liveTabs);
			if (activeTabId === id) {
				const liveIds = new Set(liveTabs.map((t) => t.id));
				let mru: string | undefined;
				const history = historyRef.current;
				for (let i = history.length - 1; i >= 0; i--) {
					const candidate = history[i]!;
					if (liveIds.has(candidate)) {
						mru = candidate;
						break;
					}
				}
				const next =
					mru ?? liveTabs[liveTabs.length - 1]?.id ?? "library";
				setActiveTabId(next);
				// Fire-and-forget: the renderer already switched; this just
				// keeps the host's resume suggestion in sync.
				void electrobun.rpc!.request.setActiveTab({ id: next });
			}
			void electrobun.rpc!.request.closeTab({ id });
		},
		[tabs, activeTabId],
	);

	// Drag-out: the host moves the tab to a new window and fires tabsChanged
	// for every window, so this window's strip reconciles on the next refresh.
	// Keep-mounted views are freed here because the tab leaves this window.
	const onDetach = useCallback((id: string, dropPoint: TabDropPoint) => {
		userChoseRef.current = true;
		mountedStaticIds.current.delete(id);
		mountedModelIds.current.delete(id);
		void electrobun.rpc!.request
			.detachTab({ id, dropPoint })
			.then((res) => {
				if (!res.ok) console.warn("[principal-studio] detachTab:", res.error);
			})
			.catch((err) => console.error("[principal-studio] detachTab failed:", err));
	}, []);

	const onMoveBack = useCallback((id: string) => {
		mountedModelIds.current.delete(id);
		void electrobun.rpc!.request
			.attachTab({ id })
			.then((res) => {
				if (!res.ok) console.warn("[principal-studio] attachTab:", res.error);
			})
			.catch((err) => console.error("[principal-studio] attachTab failed:", err));
	}, []);

	// Cmd+1..8 switches to the Nth tab in strip order; Cmd+9 jumps to the
	// last tab, matching browser convention.
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (!e.metaKey || e.altKey || e.shiftKey || e.ctrlKey) return;
			if (!/^[1-9]$/.test(e.key)) return;
			const tab =
				e.key === "9" ? tabs[tabs.length - 1] : tabs[Number(e.key) - 1];
			if (!tab) return;
			e.preventDefault();
			onSelect(tab.id);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [tabs, onSelect]);

	const libraryActive =
		tabs.find((t) => t.id === activeTabId)?.kind === "library" ||
		(tabs.length === 0 && activeTabId === "library");
	const activeTab = tabs.find((t) => t.id === activeTabId);
	// Subsystem-model tabs render from the keep-alive stack, not `ActiveTab`.
	const activeTabKind = activeTab?.kind;

	return (
		<div
			style={{
				width: "100%",
				height: "100vh",
				background: theme.colors.background,
				color: theme.colors.text,
				display: "flex",
				flexDirection: "column",
				overflow: "hidden",
			}}
		>
			{windowRole === "detached" ? (
				<DetachedWindowBar
					title={activeTab?.title}
					onMoveBack={activeTab ? () => onMoveBack(activeTab.id) : null}
				/>
			) : (
				<AppHeader libraryActive={libraryActive} />
			)}
			<TabStrip
				tabs={tabs}
				activeTabId={activeTabId}
				onSelect={onSelect}
				onClose={onClose}
				onDetach={onDetach}
			/>
			<div
				style={{
					position: "relative",
					flex: 1,
					minHeight: 0,
					width: "100%",
					display: "flex",
					flexDirection: "column",
				}}
			>
				{Array.from(mountedStaticIds.current).map((id) => (
					<div
						key={id}
						style={{
							position: "absolute",
							inset: 0,
							display: id === activeTabId ? "flex" : "none",
							flexDirection: "column",
							overflow: "hidden",
						}}
					>
						{renderStaticView(id, id === activeTabId)}
					</div>
				))}
				{Array.from(mountedModelIds.current).map((id) => (
					<KeptSubsystemModelTab
						key={id}
						tabId={id}
						active={id === activeTabId}
					/>
				))}
				{activeTabKind === "subsystem-model" ? null : (
					<ActiveTab
						key={activeTabId}
						tabId={activeTabId}
						isStaticMounted={mountedStaticIds.current.has(activeTabId)}
						onRegister={registerView}
					/>
				)}
			</div>
		</div>
	);
}

export { ErrorBoundary };
