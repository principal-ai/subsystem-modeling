/**
 * The "Draws on" section of a synthetic model's sidebar, with its hover links to the graph.
 * Shared by a proposal's view and a walkthrough over several models, so the two behave alike.
 *
 * It lists every model that has a trail in the composed view, each once. Hover a model and
 * the graph emphasises that model's trails; the trail on screen — the selected one, else the
 * one under the pointer — dims the models it is not part of. A selected trail is the one on
 * screen, so it alone decides: hovering its steps neither adds to that nor clears it.
 */

import { useMemo, useState, type ReactNode } from "react";
import { LayoutDashboard } from "lucide-react";
import { useTheme } from "@principal-ade/industry-theme";
import { DIM_OPACITY } from "./AgentOverviewPanel";
import { modelOfTrail, type ContextSourceModel } from "./composeModel";

export type DrawsOn = {
	/** The section, or null when the view has no trails. */
	node: ReactNode;
	/** Spread onto `SubsystemComponentGraph` to link it to the section. */
	graphProps: {
		highlightedTrailIds: ReadonlySet<string> | undefined;
		onTrailHover: (trailId: string | null) => void;
		onTrailSelect: (ref: { trailId: string } | null) => void;
	};
};

export function useDrawsOn({
	trails,
	sources,
	initialSelectedTrailId = null,
}: {
	/** The composed view's trails (their ids are `modelId::trailId`). */
	trails: readonly { id: string }[];
	sources: ReadonlyMap<string, ContextSourceModel>;
	/** The trail the graph opens focused on, so its models are dimmed from the start. */
	initialSelectedTrailId?: string | null;
}): DrawsOn {
	const { theme } = useTheme();
	const muted = theme.colors.textMuted ?? theme.colors.textSecondary ?? "#8b95a3";

	/** The model under the pointer in the section, and the trail under it in the graph. */
	const [hoveredModelId, setHoveredModelId] = useState<string | null>(null);
	const [hoveredTrailId, setHoveredTrailId] = useState<string | null>(null);
	const [selectedTrailId, setSelectedTrailId] = useState<string | null>(initialSelectedTrailId);

	const models = useMemo(() => {
		const ids: string[] = [];
		for (const t of trails) {
			const id = modelOfTrail(t.id);
			if (!ids.includes(id)) ids.push(id);
		}
		return ids.map((id) => ({ id, title: sources.get(id)?.title ?? id }));
	}, [trails, sources]);

	const highlightedTrailIds = useMemo(
		() =>
			hoveredModelId
				? new Set(trails.filter((t) => modelOfTrail(t.id) === hoveredModelId).map((t) => t.id))
				: undefined,
		[hoveredModelId, trails],
	);
	const activeTrailId = selectedTrailId ?? hoveredTrailId;
	// Only a composed id (`modelId::trailId`) says which model a trail is in; a bare id from
	// the open model's own view says nothing, and must not dim every model.
	const activeTrailModelId = activeTrailId?.includes("::") ? modelOfTrail(activeTrailId) : null;

	const node =
		models.length > 0 ? (
			<div style={{ fontFamily: theme.fonts.monospace, fontSize: theme.fontSizes[1] }}>
				<div style={{ color: muted, letterSpacing: "0.08em", fontWeight: 600, marginBottom: 4 }}>DRAWS ON</div>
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
		) : null;

	return {
		node,
		graphProps: {
			highlightedTrailIds,
			onTrailHover: setHoveredTrailId,
			onTrailSelect: (ref) => setSelectedTrailId(ref?.trailId ?? null),
		},
	};
}
