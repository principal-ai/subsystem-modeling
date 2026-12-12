/**
 * One package graph in the Subsystems list.
 *
 * A package graph is read from a repo's manifests, not authored: the row says
 * what was found and how long ago it was read, and opens its own
 * `package-graph` tab.
 */

import { useState } from "react";
import { Package, Trash2 } from "lucide-react";
import { useTheme } from "@principal-ade/industry-theme";
import type { PackageGraphSummary } from "../../shared/contract";
import { scannedAgo } from "../views/PackageGraphView";

/** `pkg:github/CopilotKit/openbot` → `CopilotKit/openbot`. */
function repoLabel(repoKey: string): string {
	const parts = repoKey.replace(/^pkg:[^/]+\//, "").split("/").filter(Boolean);
	return parts.slice(-2).join("/") || repoKey;
}

const plural = (count: number, noun: string, many = `${noun}s`) =>
	`${count} ${count === 1 ? noun : many}`;

export function PackageGraphCard({
	graph,
	onOpen,
	onDelete,
}: {
	graph: PackageGraphSummary;
	onOpen: () => void;
	onDelete: () => void;
}) {
	const { theme } = useTheme();
	const muted = theme.colors.textMuted;
	const [hovered, setHovered] = useState(false);
	const [armed, setArmed] = useState(false);
	const { counts } = graph;
	return (
		<div
			role="button"
			tabIndex={0}
			onClick={onOpen}
			onKeyDown={(event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				event.preventDefault();
				onOpen();
			}}
			onMouseEnter={() => setHovered(true)}
			onMouseLeave={() => {
				setHovered(false);
				setArmed(false);
			}}
			style={{
				display: "flex",
				alignItems: "center",
				gap: 10,
				padding: "10px 24px",
				cursor: "pointer",
				background: hovered ? theme.colors.backgroundSecondary : "transparent",
			}}
		>
			<Package
				size={14}
				style={{ color: theme.colors.primary, flexShrink: 0 }}
				aria-hidden="true"
			/>
			<div style={{ minWidth: 0, flex: 1 }}>
				<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
					<span
						style={{
							fontWeight: 600,
							color: theme.colors.text,
							overflow: "hidden",
							textOverflow: "ellipsis",
							whiteSpace: "nowrap",
						}}
					>
						{graph.title}
					</span>
					<span
						style={{
							padding: "0 5px",
							borderRadius: 3,
							border: `1px solid ${theme.colors.border}`,
							color: theme.colors.textSecondary,
							fontFamily: theme.fonts.monospace,
							fontSize: 9,
							letterSpacing: 0.3,
							flexShrink: 0,
						}}
					>
						PACKAGES
					</span>
				</div>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: 8,
						flexWrap: "wrap",
						marginTop: 2,
						fontSize: theme.fontSizes[0],
						color: muted,
					}}
				>
					<span>
						{plural(counts.packages, "package")} ·{" "}
						{plural(counts.dependencies, "dependency", "dependencies")}
						{counts.externals > 0 ? ` · ${counts.externals} external` : ""}
					</span>
					{counts.drifted > 0 && (
						<span style={{ color: theme.colors.warningText }}>
							{counts.drifted} drifted
						</span>
					)}
					{graph.repoKey && (
						<code
							style={{
								fontFamily: theme.fonts.monospace,
								fontSize: 10,
								color: muted,
								background: theme.colors.backgroundSecondary,
								padding: "0 4px",
								borderRadius: 3,
							}}
						>
							{repoLabel(graph.repoKey)}
						</code>
					)}
					<span title={new Date(graph.scannedAt).toLocaleString()}>
						read {scannedAgo(graph.scannedAt)}
					</span>
				</div>
			</div>
			<button
				type="button"
				onClick={(event) => {
					event.stopPropagation();
					if (armed) onDelete();
					else setArmed(true);
				}}
				onKeyDown={(event) => event.stopPropagation()}
				title={armed ? "Confirm delete" : "Delete package graph"}
				aria-label={`Delete package graph ${graph.title}`}
				style={{
					flexShrink: 0,
					border: "none",
					background: "transparent",
					color: armed ? theme.colors.errorText : muted,
					cursor: "pointer",
					fontFamily: theme.fonts.monospace,
					fontSize: theme.fontSizes[0],
					padding: "2px 6px",
					borderRadius: 4,
				}}
			>
				{armed ? "Delete?" : <Trash2 size={12} />}
			</button>
		</div>
	);
}
