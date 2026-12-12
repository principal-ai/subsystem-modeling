import { useCallback, useEffect, useMemo, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { useTheme } from "@principal-ade/industry-theme";
import type { AgentWalkthroughEvent } from "../../shared/agentWalkthroughEvents";
import {
	mockAgentWalkthroughBuffer,
	mockSubsystemModels,
	pushAgentWalkthroughEvent,
} from "../../../.storybook/mocks/rpc";
import { AgentWalkthroughView } from "./AgentWalkthroughView";
import {
	BOOKING_ID,
	crossModelWalkthroughScript,
	fixtureModels,
	refundChangeScript,
	stepProposalScript,
} from "./__fixtures__/refundWalkthrough";

/**
 * The agent-driven walkthrough tab, mounted against a mock host. The harness
 * plays a scripted agent run into the view the same way the daemon does: each
 * event is buffered, then pushed to subscribers. `Overview` in the header opens
 * the high-level view over the tab.
 *
 * Not yet in the tab: the synthetic multi-model view, so a multi-proposal
 * change shows the open model's trails while the overview lists every model it
 * draws on.
 */

type HarnessProps = {
	script: AgentWalkthroughEvent[];
	/** Events already buffered when the tab opens (a tab opened mid-run replays them). */
	preloaded: number;
	autoPlay: boolean;
	intervalMs: number;
};

function Harness({ script, preloaded, autoPlay, intervalMs }: HarnessProps) {
	const { theme } = useTheme();
	const [runKey, setRunKey] = useState(0);
	const [cursor, setCursor] = useState(preloaded);
	const [playing, setPlaying] = useState(autoPlay);

	// Seed the mock host before the view for this run mounts.
	useMemo(() => {
		mockSubsystemModels(fixtureModels);
		mockAgentWalkthroughBuffer(BOOKING_ID, script.slice(0, preloaded));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [runKey, script, preloaded]);

	const step = useCallback(() => {
		if (cursor >= script.length) return;
		pushAgentWalkthroughEvent(BOOKING_ID, script[cursor]!);
		setCursor(cursor + 1);
	}, [cursor, script]);

	useEffect(() => {
		if (!playing) return;
		if (cursor >= script.length) {
			setPlaying(false);
			return;
		}
		const timer = window.setTimeout(step, intervalMs);
		return () => window.clearTimeout(timer);
	}, [playing, cursor, script.length, step, intervalMs]);

	const reset = useCallback(() => {
		setPlaying(false);
		setCursor(preloaded);
		setRunKey((k) => k + 1);
	}, [preloaded]);

	const accent = theme.colors.accent ?? theme.colors.primary ?? "#a78bfa";
	const button = {
		padding: "4px 10px",
		borderRadius: 4,
		border: `1px solid ${theme.colors.border ?? "#333"}`,
		background: "transparent",
		color: theme.colors.text,
		fontFamily: theme.fonts.monospace,
		fontSize: theme.fontSizes[0],
		cursor: "pointer",
	} as const;
	const next = script[cursor];

	return (
		<div style={{ position: "relative", width: "100%", height: "100vh" }}>
			<AgentWalkthroughView key={runKey} graphId={BOOKING_ID} />
			<div
				style={{
					position: "absolute",
					right: 16,
					bottom: 16,
					zIndex: 60,
					display: "flex",
					alignItems: "center",
					gap: 8,
					padding: "8px 10px",
					borderRadius: 8,
					border: `1px solid ${accent}55`,
					background: theme.colors.backgroundSecondary ?? theme.colors.background,
					boxShadow: "0 8px 28px rgba(0,0,0,0.4)",
					fontFamily: theme.fonts.monospace,
					fontSize: theme.fontSizes[0],
					color: theme.colors.textSecondary ?? theme.colors.text,
				}}
			>
				<span>
					{cursor}/{script.length}
				</span>
				{next && <span style={{ color: theme.colors.text }}>next: {next.kind}</span>}
				<button type="button" style={button} onClick={() => setPlaying((p) => !p)} disabled={cursor >= script.length}>
					{playing ? "Pause" : "Play"}
				</button>
				<button type="button" style={button} onClick={step} disabled={cursor >= script.length}>
					Step
				</button>
				<button type="button" style={button} onClick={reset}>
					Reset
				</button>
			</div>
		</div>
	);
}

const meta = {
	title: "Studio/Agent Walkthrough/Tab",
	component: Harness,
	parameters: { layout: "fullscreen" },
	args: { preloaded: 0, autoPlay: false, intervalMs: 1400 },
	argTypes: {
		intervalMs: { control: { type: "range", min: 300, max: 4000, step: 100 } },
	},
} satisfies Meta<typeof Harness>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A single model: guide, walk, a step replacement, and the agent's decision. */
export const StepProposal: Story = {
	args: { script: stepProposalScript },
};

/** The same run, already playing. */
export const StepProposalAutoPlay: Story = {
	args: { script: stepProposalScript, autoPlay: true },
};

/** One change with three proposals that draw on Booking and Payments. */
export const RefundChange: Story = {
	args: { script: refundChangeScript },
};

/**
 * The tab opens after the agent is already mid-run: it replays the first ten
 * events from the host's buffer, then follows the rest live. Open `Overview` to
 * re-orient — this is the "I switched away and came back" case.
 */
export const OpenedMidRun: Story = {
	args: { script: refundChangeScript, preloaded: 10 },
};

/**
 * A walkthrough across two models. The guide declares up front the trails it visits, so the
 * graph shows just those two trails and the components they run through, composed from
 * Booking and Payments, instead of the whole open model. Steps 3 and 4 are in Payments.
 */
export const CrossModelWalkthrough: Story = {
	args: { script: crossModelWalkthroughScript },
};
