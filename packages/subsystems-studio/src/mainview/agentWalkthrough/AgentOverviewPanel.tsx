/**
 * High-level overview of an agent walkthrough: the task, where the agent is,
 * what it proposed, which models are involved, and what it has done. The detail
 * view is for following a step; this is for re-orienting after a context
 * switch. Presentational — feed it `deriveOverview(...)`.
 *
 * Rendered as a near-full overlay over the tab (absolute, inset, scrim). Esc or
 * the close button returns to the walkthrough.
 */

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { FilePenLine, LayoutDashboard, Minus, Plus, Route, WandSparkles } from "lucide-react";
import { HOST_PROPOSAL_COLOR } from "@principal-ai/subsystems-react";
import { useTheme } from "@principal-ade/industry-theme";
import type { ProposalStatus } from "../../shared/agentWalkthroughEvents";
import type { Overview, OverviewEffectKind, OverviewPhase } from "./agentOverview";

const EFFECT_VERB: Record<OverviewEffectKind, string> = {
	"add-trail": "Adds trail",
	"remove-trail": "Removes trail",
	"change-trail": "Changes trail",
};

/**
 * The trail icon with a small badge: + (new, green), - (gone, red), or a plain
 * dot (changed, yellow). Deliberately coarse; the badge keeps it readable
 * without relying on colour alone.
 */
function EffectIcon({
	kind,
	size,
	color,
	badgeBackground,
}: {
	kind: OverviewEffectKind;
	size: number;
	color: string;
	badgeBackground: string;
}) {
	const badge = Math.round(size * 0.52);
	return (
		<span
			role="img"
			aria-label={EFFECT_VERB[kind]}
			style={{
				position: "relative",
				display: "inline-flex",
				flexShrink: 0,
				width: size,
				height: size,
				color,
			}}
		>
			<Route size={size} strokeWidth={1.75} aria-hidden />
			<span
				aria-hidden
				style={{
					position: "absolute",
					right: -badge / 3,
					bottom: -badge / 3,
					width: badge,
					height: badge,
					borderRadius: "50%",
					background: color,
					color: badgeBackground,
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					boxShadow: `0 0 0 1px ${badgeBackground}`,
				}}
			>
				{kind === "add-trail" ? (
					<Plus size={badge - 2} strokeWidth={4} />
				) : kind === "remove-trail" ? (
					<Minus size={badge - 2} strokeWidth={4} />
				) : null}
			</span>
		</span>
	);
}

/**
 * The task and status row has a fixed height, so the proposals and subsystem
 * models below always start on the same line however long the prompt is.
 */
const TOP_ROW_HEIGHT = 76;

/** Clamp text to two lines; the full text stays in the element's title. */
const TWO_LINES: CSSProperties = {
	display: "-webkit-box",
	WebkitBoxOrient: "vertical",
	WebkitLineClamp: 2,
	overflow: "hidden",
};

/** When a trail has several effects, the one worth showing: gone beats changed beats new. */
const SEVERITY: OverviewEffectKind[] = ["remove-trail", "change-trail", "add-trail"];
const mostSevere = <T extends { kind: OverviewEffectKind }>(effects: readonly T[]): T | undefined =>
	[...effects].sort((a, b) => SEVERITY.indexOf(a.kind) - SEVERITY.indexOf(b.kind))[0];

/** Opacity of the trail lines a hovered proposal does not use. */
export const DIM_OPACITY = 0.1;

/** Section-heading icon size; headings use the theme's heading size. */
const SECTION_ICON = 20;

export function AgentOverviewPanel({
	overview,
	onClose,
	onSelectProposal,
}: {
	overview: Overview;
	onClose: () => void;
	/** Open a proposal's synthetic model. Omit when there is nothing to open (a single proposal). */
	onSelectProposal?: (proposalId: string) => void;
}) {
	const { theme } = useTheme();
	/** The proposal under the pointer: its models get a border and its trails a colour. */
	const [hoveredProposalId, setHoveredProposalId] = useState<string | null>(null);
	const border = theme.colors.border ?? "#2d3034";
	const muted = theme.colors.textMuted ?? theme.colors.textSecondary ?? "#8b95a3";
	const accent = theme.colors.accent ?? theme.colors.primary ?? "#a78bfa";
	const surface = theme.colors.backgroundSecondary ?? theme.colors.background;
	const mono = theme.fonts.monospace;
	// Smallest text is one step up the scale from the theme minimum (12 -> 14).
	const small = theme.fontSizes[1];
	const body = theme.fontSizes[1];
	const heading = theme.fontSizes[2];
	const title = theme.fontSizes[4] ?? theme.fontSizes[3] ?? heading;

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	/** Trail effect colours: new, gone, changed. */
	const effectColor = (kind: OverviewEffectKind): string =>
		kind === "add-trail"
			? (theme.colors.success ?? "#22c55e")
			: kind === "remove-trail"
				? (theme.colors.error ?? "#ef4444")
				: (theme.colors.warning ?? "#eab308");
	const statusColor = (status: ProposalStatus | OverviewPhase): string => {
		if (status === "accepted") return theme.colors.success ?? "#22c55e";
		if (status === "rejected" || status === "declined") return theme.colors.error ?? "#ef4444";
		if (status === "staged" || status === "awaiting") return HOST_PROPOSAL_COLOR;
		if (status === "working") return accent;
		return muted;
	};
	// Staged is the default, so it carries no badge; only a decision does.
	const statusText = (status: ProposalStatus): string =>
		status === "accepted" ? "ACCEPTED" : "DECLINED";

	const chip = (color: string, children: ReactNode): ReactNode => (
		<span
			style={{
				fontSize: small,
				fontWeight: 600,
				letterSpacing: "0.04em",
				padding: "1px 7px",
				borderRadius: 999,
				border: `1px solid ${color}`,
				color,
				whiteSpace: "nowrap",
			}}
		>
			{children}
		</span>
	);

	const sectionLabel = (text: string, icon?: ReactNode): ReactNode => (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				gap: 8,
				fontSize: heading,
				letterSpacing: "0.08em",
				fontWeight: 600,
				color: muted,
				marginBottom: 6,
			}}
		>
			{icon}
			{text}
		</div>
	);

	const sectionStyle: CSSProperties = { display: "flex", flexDirection: "column", minWidth: 0 };

	const card: CSSProperties = {
		padding: 12,
		borderRadius: 6,
		border: `1px solid ${border}`,
		background: surface,
	};

	const { task, status, change, proposals, models } = overview;
	const hoveredProposal = proposals.find((p) => p.id === hoveredProposalId);
	const phaseColor = statusColor(status.phase);

	return (
		<div
			role="dialog"
			aria-label="Walkthrough overview"
			style={{
				position: "absolute",
				inset: 0,
				zIndex: 40,
				padding: 24,
				background: "rgba(0,0,0,0.55)",
				backdropFilter: "blur(3px)",
				display: "flex",
				fontFamily: mono,
				color: theme.colors.text,
			}}
		>
			<div
				style={{
					flex: 1,
					minWidth: 0,
					display: "flex",
					flexDirection: "column",
					borderRadius: 10,
					border: `1px solid ${border}`,
					background: theme.colors.background,
					boxShadow: "0 24px 80px rgba(0,0,0,0.5)",
					overflow: "hidden",
				}}
			>
				<header
					style={{
						display: "flex",
						alignItems: "center",
						gap: 16,
						padding: "24px 28px",
						borderBottom: `1px solid ${border}`,
					}}
				>
					<span
						style={{
							fontSize: title,
							letterSpacing: "0.08em",
							fontWeight: 700,
							color: accent,
						}}
					>
						OVERVIEW
					</span>
					<button
						type="button"
						onClick={onClose}
						style={{
							marginLeft: "auto",
							padding: "10px 18px",
							borderRadius: 6,
							border: `1px solid ${accent}`,
							background: `${accent}18`,
							color: accent,
							fontFamily: mono,
							fontSize: body,
							fontWeight: 600,
							cursor: "pointer",
						}}
					>
						Close
					</button>
				</header>

				<div
					style={{
						flex: 1,
						minHeight: 0,
						display: "grid",
						gridTemplateColumns: "minmax(0, 1.15fr) minmax(0, 1fr)",
						gridTemplateRows: `${TOP_ROW_HEIGHT}px auto`,
						columnGap: 20,
						rowGap: 12,
						// Rows size to their content and stack from the top. Without this the
						// grid stretches its auto rows to fill the panel's whole height.
						alignContent: "start",
						padding: 16,
						overflow: "auto",
					}}
				>
					{/* Row 1: the task beside the agent status. Row 2: proposals beside the subsystem
					    models. Each row is as tall as its taller cell, so the pairs line up. */}
					<section style={{ ...sectionStyle, overflow: "hidden" }}>
						{sectionLabel("THE TASK")}
						<div style={{ flex: 1 }}>
							<div style={{ fontSize: heading, lineHeight: 1.35, ...TWO_LINES }} title={task.prompt ?? undefined}>
								{task.prompt ?? "No task yet — waiting on the agent."}
							</div>
						</div>
					</section>
					<section style={{ ...sectionStyle, overflow: "hidden" }}>
						{sectionLabel(
							status.label.toUpperCase(),
							// Working gets the same wand the graph nodes use for it; other
							// statuses keep a plain dot in the status colour.
							status.phase === "working" ? (
								<WandSparkles
									size={SECTION_ICON}
									strokeWidth={1.75}
									style={{ color: phaseColor, flexShrink: 0 }}
									aria-hidden
								/>
							) : (
								<span
									style={{
										width: 12,
										height: 12,
										borderRadius: "50%",
										background: phaseColor,
										flexShrink: 0,
									}}
								/>
							),
						)}
						{status.workingOn && (
							<div
								style={{ flex: 1, fontSize: heading, lineHeight: 1.35, color: theme.colors.text, ...TWO_LINES }}
								title={status.workingOn}
							>
								{status.workingOn}
							</div>
						)}
					</section>
					<section style={sectionStyle}>
						{sectionLabel(
							change
								? `PROPOSED CHANGE · ${change.name.toUpperCase()}`
								: `PROPOSALS (${proposals.length})`,
							<FilePenLine size={SECTION_ICON} strokeWidth={1.75} aria-hidden />,
						)}
						{/* The change is a container, not a card: its name is the heading above,
						    its rationale is plain text, and its proposals nest beneath a rule. */}
						{change && (
							<div
								style={{
									display: "flex",
									alignItems: "flex-start",
									gap: 8,
									marginBottom: 12,
									fontSize: small,
									color: muted,
									lineHeight: 1.5,
								}}
							>
								{change.status !== "staged" && chip(statusColor(change.status), statusText(change.status))}
								<span>{change.rationale}</span>
							</div>
						)}
						{proposals.length === 0 ? (
							<div style={{ ...card, fontSize: small, color: muted }}>
								Nothing proposed yet.
							</div>
						) : (
							<div
								style={{
									display: "flex",
									flexDirection: "column",
									gap: 8,
									// Proposals in a change hang off a rule, so they read as its members.
									...(change
										? { borderLeft: `2px solid ${border}`, paddingLeft: 14, marginLeft: 4 }
										: null),
								}}
							>
								{proposals.map((p) => {
									const hovered = p.id === hoveredProposalId;
									return (
									<div
										key={p.id}
										role={onSelectProposal ? "button" : undefined}
										tabIndex={onSelectProposal ? 0 : undefined}
										onClick={onSelectProposal ? () => onSelectProposal(p.id) : undefined}
										onKeyDown={
											onSelectProposal
												? (event) => {
														if (event.key === "Enter" || event.key === " ") {
															event.preventDefault();
															onSelectProposal(p.id);
														}
													}
												: undefined
										}
										onMouseEnter={() => setHoveredProposalId(p.id)}
										onMouseLeave={() =>
											setHoveredProposalId((current) => (current === p.id ? null : current))
										}
										style={{
											...card,
											borderColor: hovered ? HOST_PROPOSAL_COLOR : border,
											borderLeft: `3px solid ${p.active || hovered ? HOST_PROPOSAL_COLOR : border}`,
											background: hovered ? `${HOST_PROPOSAL_COLOR}14` : card.background,
											boxShadow: hovered ? `0 0 0 1px ${HOST_PROPOSAL_COLOR}` : "none",
											// Only a proposal that opens something looks clickable.
											cursor: onSelectProposal ? "pointer" : "default",
											transition: "border-color 120ms, background 120ms, box-shadow 120ms",
										}}
									>
										<div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
											<span style={{ fontSize: body, fontWeight: 600 }}>{p.name}</span>
											{p.status !== "staged" && chip(statusColor(p.status), statusText(p.status))}
											{p.active && change && (
												<span style={{ fontSize: small, color: HOST_PROPOSAL_COLOR }}>
													in focus
												</span>
											)}
										</div>
										{p.rationale && (
											<div style={{ marginTop: 6, fontSize: small, color: muted, lineHeight: 1.5 }}>
												{p.rationale}
											</div>
										)}
									</div>
									);
								})}
							</div>
						)}
					</section>
					<section style={sectionStyle}>
						{sectionLabel(
							`SUBSYSTEM MODELS (${models.length})`,
							<LayoutDashboard size={SECTION_ICON} strokeWidth={1.75} aria-hidden />,
						)}
						<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
							{models.map((m) => {
								const involved =
									(hoveredProposal?.modelIds.includes(m.id) ?? false) ||
									m.trails.some(
										(t) =>
											t.citedBy.includes(hoveredProposalId ?? "") ||
											t.effects.some((e) => e.proposalId === hoveredProposalId),
									);
								return (
								<div
									key={m.id}
									style={{
										...card,
										borderColor: involved ? HOST_PROPOSAL_COLOR : border,
										boxShadow: involved ? `0 0 0 1px ${HOST_PROPOSAL_COLOR}` : "none",
										transition: "border-color 120ms, box-shadow 120ms",
									}}
								>
									<div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
										<span style={{ fontSize: body, fontWeight: 600 }}>{m.title}</span>
										{m.viewing && (
											<span style={{ fontSize: small, color: accent }}>viewing its trail</span>
										)}
									</div>
									{m.trails.length > 0 && (
										<ul style={{ margin: "8px 0 0", padding: 0, listStyle: "none" }}>
											{m.trails.map((t) => {
												const hovering = hoveredProposalId !== null;
												const mine = hovering
													? t.effects.find((e) => e.proposalId === hoveredProposalId)
													: undefined;
												const lit = hovering && (mine !== undefined || t.citedBy.includes(hoveredProposalId));
												// The effect on show: the hovered proposal's, else the most severe.
												const shown = mine ?? mostSevere(t.effects);
												return (
													<li
														key={t.trailId}
														// What happens to it, then the agent's notes on why it matters.
														title={[shown ? EFFECT_VERB[shown.kind] : "Cited as context", ...t.notes].join("\n")}
														style={{
															display: "flex",
															alignItems: "center",
															gap: 6,
															fontSize: small,
															lineHeight: 1.6,
															color: theme.colors.text,
															// While a proposal is hovered, the trails it does not touch recede.
															opacity: hovering && !lit ? DIM_OPACITY : 1,
															transition: "opacity 120ms",
														}}
													>
														{shown ? (
															<EffectIcon
																kind={shown.kind}
																size={16}
																color={effectColor(shown.kind)}
																badgeBackground={surface}
															/>
														) : (
															// Cited only: the plain trail icon, purple while its proposal is hovered.
															<Route
																size={16}
																strokeWidth={1.75}
																style={{
																	flexShrink: 0,
																	color: lit ? HOST_PROPOSAL_COLOR : muted,
																	transition: "color 120ms",
																}}
																aria-hidden
															/>
														)}
														<span>
															{t.replacedBy ? (
																<>
																	<span style={{ color: muted }}>{t.title}</span>
																	{" → "}
																	{t.replacedBy}
																</>
															) : (
																t.title
															)}
														</span>
													</li>
												);
											})}
										</ul>
									)}
								</div>
								);
							})}
						</div>
					</section>
				</div>
			</div>
		</div>
	);
}
