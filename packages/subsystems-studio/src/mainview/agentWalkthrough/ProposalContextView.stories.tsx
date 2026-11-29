import { useMemo } from "react";
import type { Meta, StoryObj } from "@storybook/react";
import type { HostProposal } from "../../shared/agentWalkthroughEvents";
import { ProposalContextView } from "./ProposalContextView";
import type { ContextSourceModel } from "./proposalContext";
import { fixtureModels, refundChange } from "./__fixtures__/refundWalkthrough";

/**
 * The synthetic model for one proposal: the trails it cites from Booking and
 * Payments, plus its own change, drawn by the same graph as any model. The
 * title and description are the proposal's name and rationale; the shell
 * provides the header. Each story is one proposal in one state.
 */

const sources = new Map<string, ContextSourceModel>(
	Object.values(fixtureModels).map((m) => [
		m.id,
		{ id: m.id, title: m.title, components: m.components, trails: m.trails },
	]),
);

function Harness({ proposalId, status }: { proposalId: string; status: HostProposal["status"] }) {
	const proposal = useMemo(
		() => ({ ...refundChange.proposals.find((p) => p.id === proposalId)!, status }),
		[proposalId, status],
	);
	return (
		<div style={{ width: "100%", height: "100vh" }}>
			<ProposalContextView
				proposal={proposal}
				sources={sources}
				persistKey={`story:${proposalId}:${status}`}
			/>
		</div>
	);
}

const meta = {
	title: "Studio/Agent Walkthrough/Proposal Context",
	component: Harness,
	parameters: { layout: "fullscreen" },
	argTypes: {
		status: { control: "inline-radio", options: ["staged", "accepted", "rejected"] },
		proposalId: {
			control: "select",
			options: refundChange.proposals.map((p) => p.id),
		},
	},
} satisfies Meta<typeof Harness>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The replacement cancel trail previewed beside the two trails it draws on. */
export const ReplaceTrailStaged: Story = {
	args: { proposalId: "p-cancel-trail", status: "staged" },
};

/** Accepted: the old cancel trail is gone and its changed step stays as a `was …` ghost. */
export const ReplaceTrailAccepted: Story = {
	args: { proposalId: "p-cancel-trail", status: "accepted" },
};

/** Declined: only the context trails remain. */
export const ReplaceTrailDeclined: Story = {
	args: { proposalId: "p-cancel-trail", status: "rejected" },
};

/** A new component and its trail, which reaches back into Booking. */
export const AddComponentStaged: Story = {
	args: { proposalId: "p-refund-audit", status: "staged" },
};

export const AddComponentAccepted: Story = {
	args: { proposalId: "p-refund-audit", status: "accepted" },
};

/** Staged removal shows only its context; the node is flagged once accepted. */
export const RemoveComponentStaged: Story = {
	args: { proposalId: "p-retire-mailer", status: "staged" },
};

export const RemoveComponentAccepted: Story = {
	args: { proposalId: "p-retire-mailer", status: "accepted" },
};
