import { useMemo, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { useTheme } from "@principal-ade/industry-theme";
import type { AgentWalkthroughEvent } from "../../shared/agentWalkthroughEvents";
import { AgentOverviewPanel } from "./AgentOverviewPanel";
import { deriveOverview } from "./agentOverview";
import { applyWalkthroughEvent, initialWalkthroughState } from "./agentWalkthroughReducer";
import {
	BOOKING_ID,
	bookingSeed,
	fixtureModels,
	PAYMENTS_ID,
	refundChangeScript,
	stepProposalScript,
} from "./__fixtures__/refundWalkthrough";

/**
 * High-level overview of an agent walkthrough — the "where was I" view for when
 * you context-switch away from the detail view. Each story reduces a scripted
 * agent run up to `cursor` events and renders the panel over a faux tab, so
 * the scrub controls replay the run and show what the overview would say at
 * every point.
 */

type HarnessProps = {
	script: AgentWalkthroughEvent[];
	/** How many events of the script have happened. */
	cursor: number;
};

/** A stand-in for the detail view, so the overlay has something to sit over. */
function FauxTab({ children }: { children: ReactNode }) {
	const { theme } = useTheme();
	const border = theme.colors.border ?? "#2d3034";
	return (
		<div
			style={{
				position: "relative",
				width: "100%",
				height: "100vh",
				background: theme.colors.background,
				backgroundImage: `linear-gradient(${border} 1px, transparent 1px), linear-gradient(90deg, ${border} 1px, transparent 1px)`,
				backgroundSize: "32px 32px",
			}}
		>
			<div
				style={{
					padding: "12px 16px",
					borderBottom: `1px solid ${border}`,
					background: theme.colors.background,
					fontFamily: theme.fonts.monospace,
					fontSize: theme.fontSizes[0],
					letterSpacing: "0.08em",
					fontWeight: 600,
					color: theme.colors.accent ?? theme.colors.primary,
				}}
			>
				AGENT-DRIVEN · detail view sits underneath
			</div>
			{children}
		</div>
	);
}

function Harness({ script, cursor }: HarnessProps) {
	const overview = useMemo(() => {
		const state = script
			.slice(0, cursor)
			.reduce((s, event) => applyWalkthroughEvent(event, s), initialWalkthroughState(bookingSeed));
		return deriveOverview(state, {
			primary: { id: BOOKING_ID, title: fixtureModels[BOOKING_ID].title },
			titles: { [PAYMENTS_ID]: fixtureModels[PAYMENTS_ID].title },
			// The tab loads every cited model, so the cards show real trail titles.
			trailTitle: (modelId, trailId) =>
				Object.values(fixtureModels)
					.find((m) => m.id === modelId)
					?.trails.find((t) => t.id === trailId)?.title,
		});
	}, [script, cursor]);
	return (
		<FauxTab>
			<AgentOverviewPanel overview={overview} onClose={() => {}} />
		</FauxTab>
	);
}

const meta = {
	title: "Studio/Agent Walkthrough/Overview",
	component: Harness,
	parameters: { layout: "fullscreen" },
	argTypes: {
		cursor: {
			control: { type: "range", min: 0, max: 15, step: 1 },
			description: "How many script events have happened (scrub to replay the run).",
		},
	},
} satisfies Meta<typeof Harness>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing has happened: the overview before the agent says anything. */
export const Empty: Story = {
	args: { script: stepProposalScript, cursor: 0 },
};

/** The agent is walking the guide on a single model; no proposals yet. */
export const WalkingTheGuide: Story = {
	args: { script: stepProposalScript, cursor: 5 },
};

/** A step replacement is staged and the agent is reviewing it. */
export const StepProposalAwaiting: Story = {
	args: { script: stepProposalScript, cursor: 8 },
};

/** The agent accepted the step replacement. */
export const StepProposalAccepted: Story = {
	args: { script: stepProposalScript, cursor: 9 },
};

/**
 * One change with three proposals that draw trails from two models. The
 * "models involved" list shows which trail steps each model contributes — the
 * piece the synthetic view will rely on.
 */
export const ChangeAcrossModels: Story = {
	args: { script: refundChangeScript, cursor: 10 },
};

/** The agent opened the Payments model's own trail to check a ledger step. */
export const ViewingASourceModel: Story = {
	args: { script: refundChangeScript, cursor: 11 },
};

/** One decision accepted all three proposals together. */
export const ChangeAccepted: Story = {
	args: { script: refundChangeScript, cursor: 15 },
};

/** Scrub the change run event by event with the `cursor` control. */
export const ScrubTheChange: Story = {
	args: { script: refundChangeScript, cursor: 7 },
};
