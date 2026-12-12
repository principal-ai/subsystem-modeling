/**
 * Fixtures for the agent walkthrough stories: a booking model, a payments
 * model, and two scripted agent runs. Adapted from the library story's seed data
 * (AgentDrivenWalkthrough.stories.tsx at 9d35ca3).
 */

import {
	stepClaimKey,
	type SubsystemComponent,
	type SubsystemTrail,
	type SubsystemTrailStep,
} from "@principal-ai/subsystems-react";
import type {
	AgentWalkthroughEvent,
	ContextRef,
	HostChange,
} from "../../../shared/agentWalkthroughEvents";

const BOOKING_PURL = "pkg:github/acme/booking-web";
const PAYMENTS_PURL = "pkg:github/acme/payments";

function step(
	purl: string,
	from: string,
	to: string,
	mechanism: SubsystemTrailStep["mechanism"],
	file: string,
	line: number,
	symbol: string,
	annotation: string,
	hash = "fixture",
): SubsystemTrailStep {
	return {
		from,
		to,
		mechanism,
		file,
		span: { startLine: line, endLine: line, contentHash: hash },
		purl: `${purl}#${file}`,
		symbol,
		annotation,
	};
}
const bookingStep = (...a: [string, string, SubsystemTrailStep["mechanism"], string, number, string, string, string?]) =>
	step(BOOKING_PURL, ...a);
const paymentsStep = (...a: [string, string, SubsystemTrailStep["mechanism"], string, number, string, string, string?]) =>
	step(PAYMENTS_PURL, ...a);

export const BOOKING_ID = "booking";
export const PAYMENTS_ID = "payments";

export const bookingComponents: SubsystemComponent[] = [
	{ alias: "ui", name: "BookingPage", construct: "function", file: "src/ui/BookingPage.tsx", purl: BOOKING_PURL, symbol: "BookingPage", purpose: "picks a slot and submits the booking", process: "booking-web/client" },
	{ alias: "api", name: "checkoutApi", construct: "function", file: "src/api/checkout.ts", purl: BOOKING_PURL, symbol: "checkoutApi", purpose: "validates and books a slot", process: "booking-web/server" },
	{ alias: "store", name: "BookingStore", construct: "class", file: "src/store/bookingStore.ts", purl: BOOKING_PURL, symbol: "BookingStore", purpose: "retains bookings", process: "booking-web/server" },
	{ alias: "mailer", name: "Mailer", construct: "external", file: "src/services/mailer.ts", purl: BOOKING_PURL, symbol: "Mailer", purpose: "sends confirmations and refunds", role: "service" },
];

export const bookingTrails: SubsystemTrail[] = [
	{
		id: "wt-book",
		title: "Book a slot",
		steps: [
			bookingStep("ui", "api", "calls", "src/ui/BookingPage.tsx", 42, "BookingPage.submit", "Submit hands the picked slot to the API."),
			bookingStep("api", "store", "writes", "src/api/checkout.ts", 18, "checkoutApi.book", "The API writes the booking into the store."),
			bookingStep("store", "mailer", "produces", "src/store/bookingStore.ts", 27, "BookingStore.confirm", "The stored booking triggers the confirmation email."),
		],
	},
	{
		id: "wt-cancel",
		title: "Cancel a booking",
		steps: [
			bookingStep("ui", "api", "calls", "src/ui/BookingPage.tsx", 61, "BookingPage.cancel", "Cancel sends the booking id to the API."),
			bookingStep("api", "store", "writes", "src/api/checkout.ts", 33, "checkoutApi.cancel", "The API marks the stored booking cancelled."),
		],
	},
];

export const paymentsComponents: SubsystemComponent[] = [
	{ alias: "pay-api", name: "RefundApi", construct: "function", file: "src/refund/refundApi.ts", purl: PAYMENTS_PURL, symbol: "RefundApi", purpose: "starts a refund", process: "payments/service" },
	{ alias: "pay-gateway", name: "PaymentGateway", construct: "external", file: "src/gateway/paymentGateway.ts", purl: PAYMENTS_PURL, symbol: "PaymentGateway", purpose: "reverses a charge", role: "service" },
	{ alias: "pay-ledger", name: "RefundLedger", construct: "class", file: "src/ledger/refundLedger.ts", purl: PAYMENTS_PURL, symbol: "RefundLedger", purpose: "records reversals", process: "payments/service" },
];

export const paymentsTrails: SubsystemTrail[] = [
	{
		id: "pt-refund",
		title: "Issue refund",
		steps: [
			paymentsStep("pay-api", "pay-gateway", "calls", "src/refund/refundApi.ts", 18, "RefundApi.refund", "The refund API asks the gateway to reverse the charge."),
			paymentsStep("pay-gateway", "pay-ledger", "writes", "src/gateway/paymentGateway.ts", 24, "PaymentGateway.reverse", "The gateway records the reversal in the refund ledger."),
		],
	},
	{
		id: "pt-settlement",
		title: "Settle a reversal",
		steps: [
			paymentsStep("pay-ledger", "pay-api", "produces", "src/ledger/refundLedger.ts", 31, "RefundLedger.settled", "The ledger reports settlement back to the refund API."),
		],
	},
];

/** The two models as the host would return them. */
export const fixtureModels = {
	[BOOKING_ID]: {
		id: BOOKING_ID,
		title: "Booking web",
		description: "How a customer books and cancels a slot.",
		components: bookingComponents,
		trails: bookingTrails,
		createdAt: "2026-11-01T00:00:00.000Z",
		updatedAt: "2026-11-28T00:00:00.000Z",
	},
	[PAYMENTS_ID]: {
		id: PAYMENTS_ID,
		title: "Payments service",
		description: "Refunds and reversals.",
		components: paymentsComponents,
		trails: paymentsTrails,
		createdAt: "2026-11-01T00:00:00.000Z",
		updatedAt: "2026-11-28T00:00:00.000Z",
	},
};

// ---------------------------------------------------------------------------
// Script 1 — a single step proposal on the booking model.
// ---------------------------------------------------------------------------

export const stepProposalScript: AgentWalkthroughEvent[] = [
	{ kind: "prompt", id: "s-1", text: "Show me where cancellation stops, then propose a better final step." },
	{ kind: "agent", id: "s-2", text: "I will frame the cancel flow, walk it, and call out where it stops short." },
	{ kind: "open-model", id: "s-3", tool: "open_subsystem_model", text: "Open the booking model." },
	{
		kind: "guide",
		id: "s-4",
		tool: "subsystem_model_guided_walkthrough",
		question: "Where does cancellation stop, and what should happen next?",
		description:
			"Follows a cancellation through the Booking model to the point where it stops at the store, then looks at what the next step should be.",
		steps: [
			{ id: "gs-frame", title: "1 · Frame the cancel trail", trailId: "wt-cancel", body: "Select the whole cancel flow first. No file opens." },
			{ id: "gs-send", title: "2 · Send the cancel", trailId: "wt-cancel", stepIndex: 0, body: "The page sends the booking id to the API." },
			{ id: "gs-stops", title: "3 · Where it stops", trailId: "wt-cancel", stepIndex: 1, body: "Cancellation stops at the store. There is no refund hop anywhere in the model.", guidance: "This is the end of the cancel path — nothing tells the customer or payments." },
		],
	},
	{ kind: "walk-steps", id: "s-5", tool: "subsystem_model_walkthrough_steps", pauseMs: 1500, stepIds: ["gs-frame", "gs-send", "gs-stops"] },
	{ kind: "agent-working", id: "s-6", text: "The cancel path ends at the store. Checking what a refund hop would need.", workingOn: "comparing cancellation with confirmation" },
	{
		kind: "propose-step",
		id: "s-7",
		tool: "propose_subsystem_model_step",
		trailId: "wt-cancel",
		stepIndex: 1,
		step: bookingStep("api", "mailer", "produces", "src/api/checkout.ts", 33, "checkoutApi.refundNotice", "Cancel emits a refund notice instead of stopping at the store.", "proposed"),
		rationale: "Cancellation currently ends in the store with no user-visible refund. One extra hop closes the gap using existing components.",
	},
	{ kind: "agent-working", id: "s-8", text: "I have the replacement staged and am checking it against the cancel flow.", workingOn: "reviewing the proposed refund step" },
	{ kind: "agent-decision", id: "s-9", text: "The replacement reuses components already in the model, so I am committing it.", decision: "accepted" },
];

// ---------------------------------------------------------------------------
// Script 2 — one change, three proposals, trails pulled from two models.
// ---------------------------------------------------------------------------

function contextRef(
	modelId: string,
	trails: SubsystemTrail[],
	trailId: string,
	stepIndex: number,
	label: string,
): ContextRef {
	const found = trails.find((t) => t.id === trailId)?.steps[stepIndex];
	if (!found) throw new Error(`Missing fixture step ${modelId}/${trailId}/${stepIndex}`);
	return { modelId, trailId, stepKey: stepClaimKey(found), label };
}
const bookingRef = (trailId: string, i: number, label: string) => contextRef(BOOKING_ID, bookingTrails, trailId, i, label);
const paymentsRef = (trailId: string, i: number, label: string) => contextRef(PAYMENTS_ID, paymentsTrails, trailId, i, label);

const cancelRefundTrail: SubsystemTrail = {
	id: "wt-cancel-refund",
	title: "Cancel with a refund intent",
	steps: [
		bookingStep("ui", "api", "calls", "src/ui/BookingPage.tsx", 61, "BookingPage.cancel", "Cancel still sends the booking id to the API.", "proposed"),
		// Cross-model references are written `modelId::alias`; a bare alias means the trail's own model.
		bookingStep("api", `${PAYMENTS_ID}::pay-gateway`, "produces", "src/api/checkout.ts", 34, "checkoutApi.refundIntent", "Cancel emits a refund intent to the payments gateway.", "proposed"),
		paymentsStep(`${PAYMENTS_ID}::pay-gateway`, "store", "writes", "src/gateway/paymentGateway.ts", 25, "PaymentGateway.recordRefund", "The gateway records the reversal against the booking.", "proposed"),
	],
};

const auditComponent: SubsystemComponent = {
	alias: "pay-audit",
	name: "RefundAudit",
	construct: "class",
	file: "src/audit/refundAudit.ts",
	purl: PAYMENTS_PURL,
	symbol: "RefundAudit",
	purpose: "records refund decisions",
	process: "payments/service",
};

const auditTrail: SubsystemTrail = {
	id: "pt-refund-audit",
	title: "Record a refund decision",
	steps: [
		paymentsStep("pay-api", "pay-audit", "writes", "src/refund/refundApi.ts", 27, "RefundApi.audit", "The refund API records why the reversal was requested.", "proposed"),
		paymentsStep("pay-audit", `${BOOKING_ID}::ui`, "feeds", "src/audit/refundAudit.ts", 12, "RefundAudit.status", "The audit decision returns to the booking page.", "proposed"),
	],
};

export const refundChange: HostChange = {
	id: "chg-refund-handling",
	name: "Add refund handling",
	rationale: "Three context-specific proposals share one accept/reject decision.",
	status: "staged",
	proposals: [
		{
			id: "p-cancel-trail",
			name: "Replace cancel trail",
			context: [
				bookingRef("wt-cancel", 1, "Cancel stops at the store"),
				paymentsRef("pt-refund", 0, "Payments already reverses charges"),
			],
			delta: { kind: "trail-replace", modelId: BOOKING_ID, beforeTrailId: "wt-cancel", afterTrail: cancelRefundTrail },
			rationale: "One context covers the missing refund hop and the payments path that already knows how to reverse it.",
			status: "staged",
		},
		{
			id: "p-refund-audit",
			name: "Add RefundAudit",
			context: [
				paymentsRef("pt-refund", 1, "The ledger has no audit owner"),
				bookingRef("wt-cancel", 1, "Cancel needs a recorded reason"),
			],
			delta: { kind: "component-add", modelId: PAYMENTS_ID, component: auditComponent, trail: auditTrail },
			rationale: "The refund decision needs its own owner in the payments model, with a status seam back to booking.",
			status: "staged",
		},
		{
			id: "p-retire-mailer",
			name: "Retire confirmation mailer",
			context: [
				bookingRef("wt-book", 2, "Mailer is the final confirmation hop"),
				paymentsRef("pt-settlement", 0, "Settlement no longer needs it"),
			],
			delta: { kind: "component-remove", modelId: BOOKING_ID, componentAlias: "mailer" },
			rationale: "Refund status now travels through the audit seam, so the old confirmation mailer can be retired.",
			status: "staged",
		},
	],
};

export const refundChangeScript: AgentWalkthroughEvent[] = [
	{ kind: "prompt", id: "c-1", text: "Show refund handling across booking and payments, then propose a change." },
	{ kind: "agent", id: "c-2", text: "I will walk the booking flows first, then stage one change that spans both models." },
	{ kind: "open-model", id: "c-3", tool: "open_subsystem_model", text: "Open the booking model." },
	{
		kind: "guide",
		id: "c-4",
		tool: "subsystem_model_guided_walkthrough",
		question: "How does a booking get confirmed or cancelled, and where would refunds fit?",
		description:
			"Walks the booking and cancel flows in Booking, to see where a refund would have to hook in before staging a change that also touches Payments.",
		steps: [
			{ id: "cg-book", title: "1 · Booking flow", trailId: "wt-book", body: "The booking path ends in a confirmation email." },
			{ id: "cg-cancel", title: "2 · Cancel flow", trailId: "wt-cancel", body: "Cancellation stops at the store — no refund hop." },
		],
	},
	{ kind: "walk-steps", id: "c-5", tool: "subsystem_model_walkthrough_steps", pauseMs: 1500, stepIds: ["cg-book", "cg-cancel"] },
	{ kind: "agent-working", id: "c-6", text: "The affected trails come from two models. Pulling the payments refund path in as context.", workingOn: "projecting affected trails from Booking and Payments" },
	{ kind: "open-proposal-context", id: "c-7", tool: "open_proposal_context", text: "Open one change containing three proposals.", change: refundChange },
	{ kind: "agent-working", id: "c-8", text: "The first proposal replaces the cancel trail.", workingOn: "reviewing the cancel-trail replacement", proposalId: "p-cancel-trail" },
	{ kind: "activate-proposal", id: "c-9", tool: "focus_proposal_context", text: "Switch to the RefundAudit proposal.", proposalId: "p-refund-audit" },
	{ kind: "agent-working", id: "c-10", text: "The audit proposal needs the payments trail in its own model.", workingOn: "checking the Payments refund trail in its own model", proposalId: "p-refund-audit" },
	{ kind: "open-source-model", id: "c-11", tool: "open_source_model", text: "Open the Payments model for the ledger step.", sourceModelId: PAYMENTS_ID, sourceTrailId: "pt-refund" },
	{ kind: "return-to-proposal", id: "c-12", tool: "return_to_proposal_view", text: "Return to the change view." },
	{ kind: "agent-working", id: "c-13", text: "The mailer retirement is the third proposal, in the same change.", workingOn: "reviewing the mailer retirement", proposalId: "p-retire-mailer" },
	{ kind: "activate-proposal", id: "c-14", tool: "focus_proposal_context", text: "Switch to the mailer retirement proposal.", proposalId: "p-retire-mailer" },
	{ kind: "agent-decision", id: "c-15", text: "These three proposals answer one change request, so I am accepting them together.", decision: "accepted" },
];

// ---------------------------------------------------------------------------
// Script 3 — a walkthrough across two models, with its scope declared up front.
// ---------------------------------------------------------------------------

export const crossModelWalkthroughScript: AgentWalkthroughEvent[] = [
	{ kind: "prompt", id: "x-1", text: "Walk me through how a cancel reaches payments." },
	{ kind: "agent", id: "x-2", text: "I will follow the cancel flow in Booking, then the refund path it would hand off to in Payments." },
	{ kind: "open-model", id: "x-3", tool: "open_subsystem_model", text: "Open the booking model." },
	{
		kind: "guide",
		id: "x-4",
		tool: "subsystem_model_guided_walkthrough",
		question: "How does a cancel reach payments?",
		description:
			"Follows a cancellation through Booking until it stops at the store, then the refund path Payments already has. Nothing connects the two today.",
		// The trails the guide visits, declared up front. Only these are drawn.
		scope: {
			trails: [
				{ modelId: BOOKING_ID, trailId: "wt-cancel" },
				{ modelId: PAYMENTS_ID, trailId: "pt-refund" },
			],
		},
		steps: [
			{ id: "xg-frame", title: "1 · Frame the cancel flow", trailId: "wt-cancel", body: "Cancellation in the Booking model: the page sends the booking id, the API marks it cancelled." },
			{ id: "xg-stops", title: "2 · Where it stops", trailId: "wt-cancel", stepIndex: 1, body: "It stops at the store. Nothing hands off to payments.", guidance: "This is where a refund would have to start." },
			{ id: "xg-pay", title: "3 · The refund path", modelId: PAYMENTS_ID, trailId: "pt-refund", body: "Payments already knows how to reverse a charge." },
			{ id: "xg-ledger", title: "4 · Recorded in the ledger", modelId: PAYMENTS_ID, trailId: "pt-refund", stepIndex: 1, body: "The gateway records the reversal in the refund ledger." },
		],
	},
	{ kind: "walk-steps", id: "x-5", tool: "subsystem_model_walkthrough_steps", pauseMs: 1500, stepIds: ["xg-frame", "xg-stops", "xg-pay", "xg-ledger"] },
];

/** Seed for the reducer when a story reduces a script without the tab. */
export const bookingSeed = { components: bookingComponents, trails: bookingTrails };
