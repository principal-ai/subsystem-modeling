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

import { useMemo, type ReactNode } from "react";
import { SubsystemComponentGraph } from "@principal-ai/subsystems-react";
import { useTheme } from "@principal-ade/industry-theme";
import type { HostProposal } from "../../shared/agentWalkthroughEvents";
import { projectProposal, type ContextSourceModel } from "./proposalContext";
import { useDrawsOn } from "./useDrawsOn";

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
	const small = theme.fontSizes[1];

	// The models it draws on, with hover links to the graph (shared with the walkthrough).
	const drawsOn = useDrawsOn({
		trails: projected.trails,
		sources,
		initialSelectedTrailId: projected.focusedTrailStep?.trailId ?? null,
	});

	// The models it draws on, and anything we could not resolve, below the description.
	const afterDescription = (
		<div style={{ display: "flex", flexDirection: "column", gap: 10, fontFamily: theme.fonts.monospace, fontSize: small }}>
			{drawsOn.node}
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
			{...drawsOn.graphProps}
			trailChanges={projected.trailChanges}
			stepChanges={projected.stepChanges}
			componentChanges={projected.componentChanges}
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
