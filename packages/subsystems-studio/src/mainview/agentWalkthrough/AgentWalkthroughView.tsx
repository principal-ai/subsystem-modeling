/**
 * Agent-driven walkthrough tab. The chrome (driven header, step navigation,
 * step card, agent status pill, proposal panel) is COPIED from the
 * `Prototype` component in packages/subsystems-react/src/stories/Canvases/
 * Subsystem/AgentDrivenWalkthrough.stories.tsx at 9d35ca3. We iterate here
 * and port back into the react library once the concept settles; until then
 * the story lags this file.
 *
 * The graph is the primitive: this view only wraps `SubsystemComponentGraph`
 * and feeds it host-local props derived from agent events.
 */

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { SubsystemComponentGraph, HOST_PROPOSAL_COLOR } from "@principal-ai/subsystems-react";
import { useTheme } from "@principal-ade/industry-theme";
import type { StoredSubsystemModel } from "../../shared/contract";
import { electrobun } from "../rpc";
import { useAgentWalkthrough } from "./useAgentWalkthrough";
import { AgentOverviewPanel } from "./AgentOverviewPanel";
import { deriveOverview } from "./agentOverview";
import { ProposalContextView } from "./ProposalContextView";
import { useSourceModels } from "./useSourceModels";
import { useDrawsOn } from "./useDrawsOn";
import { FilePenLine, Footprints, LayoutDashboard, type LucideIcon } from "lucide-react";
import { composeWalkthrough } from "./composeModel";

const NO_TRAILS: never[] = [];

const animationStyles = `
  @keyframes agent-working-star {
    0%, 100% { opacity: 0.45; }
    50% { opacity: 1; }
  }
  @keyframes agent-model-opening-in {
    from { opacity: 0; transform: translateY(22px) scale(0.985); filter: blur(4px); }
    to { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
  }
  .agent-model-opening {
    animation: agent-model-opening-in 700ms cubic-bezier(0.16, 1, 0.3, 1) both;
    transform-origin: 50% 35%;
  }
  @media (prefers-reduced-motion: reduce) {
    .agent-working-dot, .agent-working-icon { animation: none !important; }
    .agent-model-opening { animation: none !important; }
  }
`;

export function AgentWalkthroughView({ graphId }: { graphId: string }) {
	const { theme } = useTheme();
	const border = theme.colors.border ?? "#2d3034";
	const muted = theme.colors.textMuted ?? theme.colors.textSecondary ?? "#8b95a3";
	const accent = theme.colors.accent ?? theme.colors.primary ?? "#a78bfa";
	const proposal = HOST_PROPOSAL_COLOR;
	const mono = theme.fonts.monospace;
	const small = theme.fontSizes[0];
	const body = theme.fontSizes[1];

	const [graph, setGraph] = useState<StoredSubsystemModel | null | undefined>(undefined);
	const [drivenHeaderMode, setDrivenHeaderMode] = useState(true);
	const [overviewOpen, setOverviewOpen] = useState(false);
	/** What fills the stage: the open model's detail view, or one proposal's synthetic model. */
	const [stage, setStage] = useState<{ kind: "model" } | { kind: "proposal"; proposalId: string }>({
		kind: "model",
	});

	useEffect(() => {
		let cancelled = false;
		void electrobun.rpc!.request
			.getSubsystemModel({ graphId })
			.then((res) => {
				if (!cancelled) setGraph(res.ok && res.graph ? res.graph : null);
			})
			.catch(() => {
				if (!cancelled) setGraph(null);
			});
		return () => {
			cancelled = true;
		};
	}, [graphId]);

	const walkthrough = useAgentWalkthrough(
		graphId,
		graph ? { components: graph.components, trails: graph.trails ?? [] } : undefined,
	);

	// Every model the change cites or lands on, loaded as soon as a change opens: the
	// overview shows their trail titles, and a proposal's synthetic model is built from them.
	const changeModelIds = useMemo(() => {
		const ids = new Set<string>();
		for (const p of walkthrough?.state.change?.proposals ?? []) {
			for (const ref of p.context) ids.add(ref.modelId);
			ids.add(p.delta.modelId);
		}
		if (walkthrough?.state.sourceModelId) ids.add(walkthrough.state.sourceModelId);
		// A guide that declared a scope visits trails in these models.
		for (const ref of walkthrough?.state.walkthrough?.scope?.trails ?? []) ids.add(ref.modelId);
		return [...ids];
	}, [walkthrough?.state.change, walkthrough?.state.sourceModelId, walkthrough?.state.walkthrough?.scope]);
	const { sources, loading: sourcesLoading } = useSourceModels(changeModelIds, graph);

	// A scoped guide's composed model gets the same "Draws on" as a proposal's, linked to its graph.
	const scopedComposed = !!walkthrough?.state.walkthrough?.scope && !!walkthrough.state.walkthrough.rebased;
	const scopedTrails = useMemo(
		() => (scopedComposed ? (walkthrough?.state.trails ?? NO_TRAILS) : NO_TRAILS),
		[scopedComposed, walkthrough?.state.trails],
	);
	const drawsOn = useDrawsOn({ trails: scopedTrails, sources });

	// A guide with a declared scope starts on the open model and is swapped onto the model
	// composed from just the trails it declared, once those models have loaded.
	const scopeToCompose = walkthrough?.scopeToCompose ?? null;
	const rebase = walkthrough?.rebase;
	useEffect(() => {
		if (!scopeToCompose || !rebase || sourcesLoading) return;
		rebase(composeWalkthrough(scopeToCompose, sources, graphId));
	}, [scopeToCompose, rebase, sourcesLoading, sources, graphId]);
	const overview = useMemo(
		() =>
			walkthrough && graph
				? deriveOverview(walkthrough.state, {
						primary: { id: graphId, title: graph.title },
						titles: Object.fromEntries([...sources].map(([id, m]) => [id, m.title])),
						trailTitle: (modelId, trailId) =>
							sources.get(modelId)?.trails.find((t) => t.id === trailId)?.title,
					})
				: null,
		[walkthrough, graph, graphId, sources],
	);
	const closeOverview = useCallback(() => setOverviewOpen(false), []);

	// The proposal on stage, read live so its status follows the agent's decision.
	const selectedProposal =
		stage.kind === "proposal"
			? walkthrough?.state.change?.proposals.find((p) => p.id === stage.proposalId)
			: undefined;
	const inProposal = selectedProposal !== undefined;
	const openProposal = useCallback((proposalId: string) => {
		setStage({ kind: "proposal", proposalId });
		setOverviewOpen(false);
	}, []);
	const closeProposal = useCallback(() => setStage({ kind: "model" }), []);

	const moveStep = walkthrough?.moveStep;
	const removeGuidance = walkthrough?.removeGuidance;
	const onRemoveStepEmphasis = useCallback(
		(...args: Parameters<NonNullable<typeof removeGuidance>>) => removeGuidance?.(...args),
		[removeGuidance],
	);

	if (graph === undefined) {
		return <Centered color={muted}>Loading model…</Centered>;
	}
	if (graph === null) {
		return <Centered color={muted}>Model not found.</Centered>;
	}
	if (!walkthrough) {
		return <Centered color={muted}>Preparing walkthrough…</Centered>;
	}

	const { state, activeGuideStep, activeGuideIndex, stepCount } = walkthrough;
	const steps = state.walkthrough?.steps ?? [];
	const activeGuideLabel =
		activeGuideStep?.title.match(/^\s*(\d+[a-z]?)\s*·/i)?.[1] ??
		String(activeGuideIndex + 1);
	const hasProposalStep = steps.some((s) => s.proposal);

	const proposalKind = activeGuideStep?.proposal;
	const proposalPending =
		(proposalKind === "trail" && !!state.pendingTrail) ||
		(proposalKind === "step" && !!state.pendingStep) ||
		(proposalKind === "component" && !!state.pendingComponent) ||
		(proposalKind === "removal" && !!state.pendingRemoval);
	const appliedLabel =
		proposalKind === "step"
			? "Change applied"
			: proposalKind === "removal"
				? "Removed from model"
				: "Added to model";
	const proposalStatus = state.lastDecision
		? state.lastDecision === "accepted"
			? appliedLabel
			: "Kept model as is"
		: "Awaiting agent decision";

	const guidePanel =
		state.walkthrough && activeGuideStep && hasProposalStep ? (
			<div style={{ fontFamily: mono, color: theme.colors.text }}>
				<span
					style={{
						fontSize: small,
						letterSpacing: "0.04em",
						fontWeight: 600,
						color: proposal,
						whiteSpace: "nowrap",
					}}
				>
					PROPOSAL ADDED
					{state.lastDecision === "accepted"
						? " · ACCEPTED"
						: state.lastDecision === "rejected"
							? " · DECLINED"
							: ""}
				</span>
			</div>
		) : null;

	// What the composed model could not resolve, so a bad reference is visible, not silently absent.
	const scopeWarning = state.walkthrough?.unresolved?.length ? (
		<div style={{ fontFamily: mono, fontSize: small, lineHeight: 1.5, color: theme.colors.warning ?? "#eab308" }}>
			Could not resolve: {state.walkthrough.unresolved.join(", ")}
		</div>
	) : null;
	const afterDescription =
		guidePanel || scopeWarning || (scopedComposed && drawsOn.node) ? (
			<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
				{scopedComposed && drawsOn.node}
				{guidePanel}
				{scopeWarning}
			</div>
		) : null;
	// A scoped guide has its own composed model, so it keeps its own saved layout.
	const scopeKey = state.walkthrough?.scope
		? state.walkthrough.scope.trails.map((t) => `${t.modelId}/${t.trailId}`).join(",")
		: null;

	const navButton = (primary: boolean, disabled: boolean): CSSProperties => ({
		padding: "4px 10px",
		borderRadius: 4,
		border: `1px solid ${primary ? accent : border}`,
		background: primary ? `${accent}18` : "transparent",
		color: primary ? accent : muted,
		fontFamily: mono,
		fontSize: small,
		fontWeight: primary ? 600 : 400,
		cursor: disabled ? "default" : "pointer",
		opacity: disabled ? 0.5 : 1,
	});

	// Navigation sits on the canvas, directly above the active step card.
	const stepNavigation =
		state.walkthrough && activeGuideStep ? (
			<div style={{ display: "flex", alignItems: "center", gap: 8, pointerEvents: "auto" }}>
				<button
					type="button"
					onClick={() => moveStep?.(-1)}
					disabled={activeGuideIndex === 0}
					style={navButton(false, activeGuideIndex === 0)}
				>
					Previous
				</button>
				<span style={{ textAlign: "center", fontSize: small, color: muted, whiteSpace: "nowrap" }}>
					STEP {activeGuideLabel} OF {stepCount}
				</span>
				<button
					type="button"
					onClick={() => moveStep?.(1)}
					disabled={activeGuideIndex === stepCount - 1}
					style={navButton(true, activeGuideIndex === stepCount - 1)}
				>
					Next step
				</button>
			</div>
		) : null;

	// The active step sits above the map so the instruction is read where the
	// camera is moving. The question stays in the header.
	const guideStepCard =
		state.walkthrough && activeGuideStep ? (
			<div
				style={{
					width: 380,
					maxWidth: "100%",
					padding: 12,
					borderRadius: 6,
					border: `1px solid ${accent}55`,
					background: theme.colors.backgroundSecondary ?? theme.colors.background,
					boxShadow: "0 8px 28px rgba(0,0,0,0.32)",
					fontFamily: mono,
					color: theme.colors.text,
				}}
			>
				<div style={{ fontSize: body, fontWeight: 600, color: theme.colors.text }}>
					{activeGuideStep.title}
				</div>
				<p
					style={{
						margin: "6px 0 0",
						fontSize: small,
						lineHeight: 1.5,
						color: theme.colors.text,
					}}
				>
					{activeGuideStep.body}
				</p>
				{proposalPending ? (
					<div aria-live="polite" style={{ marginTop: 10, fontSize: small, color: proposal }}>
						{proposalStatus}
					</div>
				) : null}
			</div>
		) : null;

	// The agent status lives on the graph itself. No pill is shown until the
	// agent starts working or resolves a proposal.
	/**
	 * The agent's status pill. On the model view (`forProposal` null) it is the agent's overall
	 * status. On a proposal it is that proposal's: working on it (or on something not tied to one
	 * proposal), or its own decision. Work on a different proposal is not shown there, and a
	 * proposal that is still staged and idle shows nothing.
	 */
	const renderAgentStatus = (forProposal: { id: string; status: "staged" | "accepted" | "rejected" } | null) => {
		const working = state.agentWorkingOn;
		const aboutId = state.agentWorkingProposalId;
		const workingHere = working !== null && (forProposal === null || aboutId === null || aboutId === forProposal.id);
		const decision = forProposal
			? forProposal.status === "accepted"
				? "accepted"
				: forProposal.status === "rejected"
					? "rejected"
					: null
			: state.lastDecision;
		if (!workingHere && !decision) return null;
		// A change has one decision for all of its proposals; on one proposal it is "this proposal".
		const unit = forProposal ? "THIS PROPOSAL" : state.change ? "THE CHANGE" : "PROPOSAL";
		return (
			<div
				aria-live="polite"
				style={{
					display: "flex",
					alignItems: "center",
					gap: 8,
					padding: "6px 12px",
					borderRadius: 999,
					border: `1px solid ${workingHere ? accent : proposal}`,
					background: theme.colors.backgroundSecondary ?? theme.colors.background,
					boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
					fontFamily: mono,
					fontSize: small,
					whiteSpace: "nowrap",
				}}
			>
				{workingHere ? (
					<>
						<span
							className="agent-working-dot"
							style={{
								width: 6,
								height: 6,
								borderRadius: "50%",
								background: accent,
								flexShrink: 0,
							}}
						/>
						<span style={{ color: accent, fontWeight: 600 }}>AGENT WORKING ON</span>
						<span style={{ color: theme.colors.text }}>{working}</span>
					</>
				) : (
					<span style={{ color: proposal, fontWeight: 600 }}>
						{decision === "accepted" ? `AGENT COMMITTED ${unit}` : `AGENT DECLINED ${unit}`}
					</span>
				)}
			</div>
		);
	};
	const agentStatusOverlay = renderAgentStatus(null);

	const stackStyle: CSSProperties = {
		position: "absolute",
		top: 56,
		left: "50%",
		transform: "translateX(-50%)",
		zIndex: 20,
		pointerEvents: "none",
		display: "flex",
		flexDirection: "column",
		alignItems: "center",
		gap: 8,
		width: "max-content",
		maxWidth: "calc(100% - 32px)",
	};
	// Navigation, the step card and agent status float as one stack over the map.
	const graphCardStack =
		stepNavigation || guideStepCard || agentStatusOverlay ? (
			<div style={stackStyle}>
				{stepNavigation}
				{guideStepCard}
				{agentStatusOverlay}
			</div>
		) : null;
	// On a proposal the guide steps do not apply, but the agent's status still does.
	const proposalAgentStatus = renderAgentStatus(selectedProposal ?? null);
	const statusOnlyStack = proposalAgentStatus ? <div style={stackStyle}>{proposalAgentStatus}</div> : null;

	// The swap lives in whichever header is visible: beside the question in
	// driven mode, or in the standard header's actions otherwise.
	const swapHeaderButton = (
		<button
			type="button"
			onClick={() => setDrivenHeaderMode((prev) => !prev)}
			aria-label="Swap header"
			style={{
				padding: "4px 10px",
				borderRadius: 4,
				border: `1px solid ${border}`,
				background: "transparent",
				color: muted,
				fontFamily: mono,
				fontSize: small,
				cursor: "pointer",
				whiteSpace: "nowrap",
			}}
		>
			Swap header
		</button>
	);

	const overviewButton = (
		<button
			type="button"
			onClick={() => setOverviewOpen((prev) => !prev)}
			aria-pressed={overviewOpen}
			style={{
				padding: "4px 10px",
				borderRadius: 4,
				border: `1px solid ${accent}`,
				background: overviewOpen ? `${accent}30` : `${accent}18`,
				color: accent,
				fontFamily: mono,
				fontSize: small,
				fontWeight: 600,
				cursor: "pointer",
				whiteSpace: "nowrap",
			}}
		>
			Overview
		</button>
	);
	const backButton = (
		<button
			type="button"
			onClick={closeProposal}
			style={{
				padding: "4px 10px",
				borderRadius: 4,
				border: `1px solid ${border}`,
				background: "transparent",
				color: muted,
				fontFamily: mono,
				fontSize: small,
				cursor: "pointer",
				whiteSpace: "nowrap",
			}}
		>
			Back to walkthrough
		</button>
	);
	const headerButtons = (
		<span style={{ display: "inline-flex", gap: 8 }}>
			{inProposal && backButton}
			{overviewButton}
			{!inProposal && swapHeaderButton}
		</span>
	);

	// The icon beside the title says what it names.
	const titleKind: { Icon: LucideIcon; label: string } = selectedProposal
		? { Icon: FilePenLine, label: "Proposal" }
		: state.walkthrough
			? { Icon: Footprints, label: "Walkthrough" }
			: { Icon: LayoutDashboard, label: "Subsystem model" };

	// A proposal always gets the driven header: it carries Back and Overview.
	const drivenHeader = drivenHeaderMode || inProposal ? (
		<header
			style={{
				position: "relative",
				flexShrink: 0,
				display: "flex",
				alignItems: "center",
				gap: 12,
				padding: "12px 16px",
				background: theme.colors.background,
				borderBottom: `1px solid ${border}`,
				fontFamily: mono,
			}}
		>
			<span
				style={{
					position: "absolute",
					left: "50%",
					transform: "translateX(-50%)",
					maxWidth: "calc(100% - 320px)",
					display: "flex",
					alignItems: "center",
					gap: 10,
					fontSize: theme.fontSizes[2],
					color: theme.colors.text,
					pointerEvents: "none",
				}}
			>
				{/* What the title names: a proposal, a walkthrough (it is the guide's question), or the
				    subsystem model itself. */}
				<span title={titleKind.label} style={{ display: "inline-flex", flexShrink: 0, color: muted }}>
					<titleKind.Icon size={20} strokeWidth={1.75} aria-label={titleKind.label} />
				</span>
				<span style={{ minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
					{selectedProposal?.name ?? state.walkthrough?.question ?? graph.title}
				</span>
			</span>
			<span style={{ marginLeft: "auto" }}>{headerButtons}</span>
		</header>
	) : null;

	return (
		<div
			style={{
				position: "relative",
				display: "flex",
				width: "100%",
				height: "100%",
				background: theme.colors.background,
			}}
		>
			<style>{animationStyles}</style>
			{overviewOpen && overview && (
				<AgentOverviewPanel
					overview={overview}
					onClose={closeOverview}
					onSelectProposal={overview.change ? openProposal : undefined}
				/>
			)}
			{state.modelOpen ? (
				<div
					className="agent-model-opening"
					style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}
				>
					{drivenHeader}
					<div style={{ flex: 1, minHeight: 0, position: "relative" }}>
						{selectedProposal ? (
							sourcesLoading ? (
								<Centered color={muted}>Loading the models this proposal draws on…</Centered>
							) : (
								<ProposalContextView
									// A new proposal starts clean: no carried-over hover, selection or graph focus.
									key={selectedProposal.id}
									proposal={selectedProposal}
									sources={sources}
									persistKey={`${graphId}:proposal:${selectedProposal.id}`}
									canvasOverlay={statusOnlyStack}
								/>
							)
						) : walkthrough.scopeToCompose ? (
							<Centered color={muted}>Loading the models this walkthrough visits…</Centered>
						) : (
						<SubsystemComponentGraph
							{...walkthrough.graphProps}
							{...(scopedComposed ? drawsOn.graphProps : {})}
							canvasOverlay={graphCardStack}
							trailFocusDurationMs={600}
							focusVerticalBiasPx={96}
							persistKey={scopeKey ? `${graphId}:walkthrough:${scopeKey}` : `${graphId}:agent-walkthrough`}
							onRemoveStepEmphasis={onRemoveStepEmphasis}
							sidebarAfterDescription={afterDescription}
							hideHeader={drivenHeaderMode}
							headerActions={drivenHeaderMode ? undefined : headerButtons}
							title={graph.title}
							description={state.walkthrough?.description ?? (state.walkthrough ? undefined : graph.description)}
							notes={state.walkthrough ? undefined : graph.notes}
						/>
						)}
					</div>
				</div>
			) : (
				<Centered color={muted}>Waiting for the agent to open the model…</Centered>
			)}
		</div>
	);
}

function Centered({ color, children }: { color: string; children: string }) {
	return (
		<div
			style={{
				flex: 1,
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				width: "100%",
				height: "100%",
				color,
				fontSize: 13,
			}}
		>
			{children}
		</div>
	);
}
