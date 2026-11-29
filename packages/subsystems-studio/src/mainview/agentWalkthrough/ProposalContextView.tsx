/**
 * The synthetic model for one proposal: the trails it cites from however many
 * source models, plus its own change, rendered by the same graph as any model.
 * Read-only and derived — see `projectProposal`. The shell owns the header; this
 * supplies the graph, with the proposal's rationale as its description.
 *
 * The models behind the trails are shown by hover, not by decorating titles:
 * hover a model in "Draws on" and the graph dims every trail outside it. The trail
 * on screen — the selected one, else the one under the pointer — dims the models it
 * is not part of in the list.
 */

import { useMemo, useState, type ReactNode } from "react";
import { LayoutDashboard } from "lucide-react";
import { SubsystemComponentGraph } from "@principal-ai/subsystems-react";
import { useTheme } from "@principal-ade/industry-theme";
import type { HostProposal } from "../../shared/agentWalkthroughEvents";
import { DIM_OPACITY } from "./AgentOverviewPanel";
import { modelOfTrail, projectProposal, type ContextSourceModel } from "./proposalContext";

export function ProposalContextView({
	proposal,
	sources,
	persistKey,
	canvasOverlay,
}: {
	proposal: HostProposal;
	sources: ReadonlyMap<string, ContextSourceModel>;
	persistKey: string;
	/** Floats over the canvas (the shell puts the agent status here). */
	canvasOverlay?: ReactNode;
}) {
	const { theme } = useTheme();
	const projected = useMemo(() => projectProposal(proposal, sources), [proposal, sources]);
	const muted = theme.colors.textMuted ?? theme.colors.textSecondary ?? "#8b95a3";
	const small = theme.fontSizes[1];

	/** The model under the pointer in "Draws on", and the trail under it in the graph. */
	const [hoveredModelId, setHoveredModelId] = useState<string | null>(null);
	const [hoveredTrailId, setHoveredTrailId] = useState<string | null>(null);
	/** The trail the graph is showing: the cited one on mount, then whatever is selected. */
	const [selectedTrailId, setSelectedTrailId] = useState<string | null>(
		projected.focusedTrailStep?.trailId ?? null,
	);

	// Every model that has a trail in this synthetic view — what it cites and where it
	// lands — in trail order, each once.
	const models = useMemo(() => {
		const ids: string[] = [];
		for (const t of projected.trails) {
			const id = modelOfTrail(t.id);
			if (!ids.includes(id)) ids.push(id);
		}
		return ids.map((id) => ({ id, title: sources.get(id)?.title ?? id }));
	}, [projected.trails, sources]);

	// Hovering a model emphasises its trails in the graph.
	const highlightedTrailIds = useMemo(
		() =>
			hoveredModelId
				? new Set(projected.trails.filter((t) => modelOfTrail(t.id) === hoveredModelId).map((t) => t.id))
				: undefined,
		[hoveredModelId, projected.trails],
	);
	// While a trail is selected it is the one on screen, so it alone decides which models
	// dim; hovering its steps neither adds to that nor clears it on leave. Hover only
	// applies when no trail is selected (a collapsed row in the list).
	const activeTrailId = selectedTrailId ?? hoveredTrailId;
	const activeTrailModelId = activeTrailId ? modelOfTrail(activeTrailId) : null;

	// The models it draws on, and anything we could not resolve, below the description.
	const afterDescription = (
		<div style={{ display: "flex", flexDirection: "column", gap: 10, fontFamily: theme.fonts.monospace, fontSize: small }}>
			{models.length > 0 && (
				<div>
					<div style={{ color: muted, letterSpacing: "0.08em", fontWeight: 600, marginBottom: 4 }}>
						DRAWS ON
					</div>
					{models.map((m) => (
						<div
							key={m.id}
							onMouseEnter={() => setHoveredModelId(m.id)}
							onMouseLeave={() => setHoveredModelId((current) => (current === m.id ? null : current))}
							style={{
								display: "flex",
								alignItems: "center",
								gap: 8,
								color: theme.colors.text,
								lineHeight: 1.5,
								cursor: "default",
								// The visible trail dims the models it is not part of.
								opacity: activeTrailModelId !== null && activeTrailModelId !== m.id ? DIM_OPACITY : 1,
								transition: "opacity 120ms",
							}}
						>
							{/* The same model icon the overview uses for its Subsystem models heading. */}
							<LayoutDashboard size={16} strokeWidth={1.75} style={{ flexShrink: 0, color: muted }} aria-hidden />
							{m.title}
						</div>
					))}
				</div>
			)}
			{projected.unresolved.length > 0 && (
				<div style={{ color: theme.colors.warning ?? "#eab308", lineHeight: 1.5 }}>
					Could not resolve: {projected.unresolved.join(", ")}
				</div>
			)}
		</div>
	);

	return (
		<SubsystemComponentGraph
			components={projected.components}
			trails={projected.trails}
			focusedTrailStep={projected.focusedTrailStep}
			proposedTrailIds={projected.proposedTrailIds}
			proposedComponentAliases={projected.proposedComponentAliases}
			removedComponentAliases={projected.removedComponentAliases}
			stepHistory={projected.stepHistory}
			highlightedTrailIds={highlightedTrailIds}
			trailChanges={projected.trailChanges}
			stepChanges={projected.stepChanges}
			onTrailHover={setHoveredTrailId}
			onTrailSelect={(ref) => setSelectedTrailId(ref?.trailId ?? null)}
			canvasOverlay={canvasOverlay}
			trailFocusDurationMs={600}
			focusVerticalBiasPx={96}
			persistKey={persistKey}
			hideHeader
			title={projected.title}
			description={projected.description}
			sidebarAfterDescription={afterDescription}
		/>
	);
}
