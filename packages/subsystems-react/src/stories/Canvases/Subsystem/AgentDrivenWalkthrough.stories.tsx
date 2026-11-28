import React, { useCallback, useEffect, useMemo, useState } from "react";
import "@xyflow/react/dist/style.css";
import type { Meta, StoryObj } from "@storybook/react";
import {
  ThemeProvider,
  defaultEditorTheme,
  useTheme,
} from "@principal-ade/industry-theme";
import {
  SubsystemComponentGraph,
  type SubsystemTrailStepHistory,
} from "../../../subsystem/SubsystemComponentGraph";
import {
  HOST_PROPOSAL_COLOR,
  type SubsystemComponent,
  type SubsystemTrail,
  type SubsystemTrailStep,
} from "../../../subsystem/model";
import {
  buildStepEmphasisMap,
  emphasisKey,
  stepClaimKey,
  variationStepNumber,
  type StepEmphasisRecord,
} from "../../../subsystem/stepEmphasis";

/**
 * PROTOTYPE: simulate an agent driving a subsystem model without ACP.
 *
 * The fake tool-call stream below mirrors the shape the electron host will
 * eventually emit. It drives the graph with `focusedTrailStep`, `stepEmphasis`,
 * and `sidebarAfterDescription`. A proposed trail, step replacement or new
 * component is appended as the final guided-walkthrough step and announced in
 * the guide header, without stealing the current step. A `walk-steps` call
 * advances the guide on its own `pauseMs` clock; manual navigation cancels that
 * run. Plain `agent` events narrate; separate `agent-working` events turn on the
 * working indicator; separate `agent-decision` events resolve proposals in
 * conversation. An accepted step change keeps a host-local previous-state ghost
 * beneath the committed step, with a Hide/Show toggle. An accepted component
 * removal leaves a dim REMOVED ghost in the graph. There are no confirm/decline
 * buttons. Nothing here changes the portable model document.
 */
const meta = {
  title: "Canvases/Subsystem/Prototypes/Agent-Driven Walkthrough",
  component: SubsystemComponentGraph,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Story-only driving harness: a fake agent stream opens the subsystem model, focuses trails, walks guide steps on a configurable pause, and appends a host-local proposal as the final guide step. Distinct agent-working events turn on the working indicator, and distinct agent-decision events accept or decline the proposal in conversation; there are no decision buttons. Accepted step changes show a host-local before/after ghost with a Hide/Show toggle; accepted removals stay as dim REMOVED nodes. Use Animate opening to replay the opening tool call.",
      },
    },
  },
  decorators: [
    (Story) => (
      <ThemeProvider theme={defaultEditorTheme}>
        <Story />
      </ThemeProvider>
    ),
  ],
} satisfies Meta<typeof SubsystemComponentGraph>;

export default meta;
type Story = StoryObj<typeof meta>;

const PURL = "pkg:github/acme/booking-web";
const stepPurl = (file: string) => `${PURL}#${file}`;

const seedComponents: SubsystemComponent[] = [
  {
    alias: "ui",
    name: "BookingPage",
    construct: "function",
    file: "src/ui/BookingPage.tsx",
    purl: PURL,
    symbol: "BookingPage",
    purpose: "picks a slot and submits the booking",
    process: "booking-web/client",
  },
  {
    alias: "api",
    name: "checkoutApi",
    construct: "function",
    file: "src/api/checkout.ts",
    purl: PURL,
    symbol: "checkoutApi",
    purpose: "validates and books a slot",
    process: "booking-web/server",
  },
  {
    alias: "store",
    name: "BookingStore",
    construct: "class",
    file: "src/store/bookingStore.ts",
    purl: PURL,
    symbol: "BookingStore",
    purpose: "retains bookings",
    process: "booking-web/server",
  },
  {
    alias: "mailer",
    name: "Mailer",
    construct: "external",
    file: "src/services/mailer.ts",
    purl: PURL,
    symbol: "Mailer",
    purpose: "sends confirmations and refunds",
    role: "service",
  },
];

const seedTrails: SubsystemTrail[] = [
  {
    id: "wt-book",
    title: "Book a slot",
    steps: [
      {
        from: "ui",
        to: "api",
        mechanism: "calls",
        file: "src/ui/BookingPage.tsx",
        span: { startLine: 42, endLine: 42, contentHash: "fixture" },
        purl: stepPurl("src/ui/BookingPage.tsx"),
        symbol: "BookingPage.submit",
        annotation: "Submit hands the picked slot to the API.",
      },
      {
        from: "api",
        to: "store",
        mechanism: "writes",
        file: "src/api/checkout.ts",
        span: { startLine: 18, endLine: 18, contentHash: "fixture" },
        purl: stepPurl("src/api/checkout.ts"),
        symbol: "checkoutApi.book",
        annotation: "The API writes the booking into the store.",
      },
      {
        from: "store",
        to: "mailer",
        mechanism: "produces",
        file: "src/store/bookingStore.ts",
        span: { startLine: 27, endLine: 27, contentHash: "fixture" },
        purl: stepPurl("src/store/bookingStore.ts"),
        symbol: "BookingStore.confirm",
        annotation: "The stored booking triggers the confirmation email.",
      },
    ],
  },
  {
    id: "wt-cancel",
    title: "Cancel a booking",
    steps: [
      {
        from: "ui",
        to: "api",
        mechanism: "calls",
        file: "src/ui/BookingPage.tsx",
        span: { startLine: 61, endLine: 61, contentHash: "fixture" },
        purl: stepPurl("src/ui/BookingPage.tsx"),
        symbol: "BookingPage.cancel",
        annotation: "Cancel sends the booking id to the API.",
      },
      {
        from: "api",
        to: "store",
        mechanism: "writes",
        file: "src/api/checkout.ts",
        span: { startLine: 33, endLine: 33, contentHash: "fixture" },
        purl: stepPurl("src/api/checkout.ts"),
        symbol: "checkoutApi.cancel",
        annotation: "The API marks the stored booking cancelled.",
      },
    ],
  },
];

const proposedTrail: SubsystemTrail = {
  id: "wt-refund",
  title: "Refund a cancelled booking",
  steps: [
    {
      from: "store",
      to: "mailer",
      mechanism: "produces",
      file: "src/store/bookingStore.ts",
      span: { startLine: 44, endLine: 44, contentHash: "proposed" },
      purl: stepPurl("src/store/bookingStore.ts"),
      symbol: "BookingStore.refund",
      annotation: "Emit a refund intent once the cancellation is committed.",
    },
    {
      from: "mailer",
      to: "ui",
      mechanism: "feeds",
      file: "src/services/mailer.ts",
      span: { startLine: 12, endLine: 12, contentHash: "proposed" },
      purl: stepPurl("src/services/mailer.ts"),
      symbol: "Mailer.refundNotice",
      annotation: "Return the refund status to the booking page.",
    },
  ],
};

// Host-local replacement for one step of an existing trail. Only the step text
// changes; the trail and the portable model document stay as authored.
const proposedCancelStep: SubsystemTrailStep = {
  from: "api",
  to: "mailer",
  mechanism: "produces",
  file: "src/api/checkout.ts",
  span: { startLine: 33, endLine: 33, contentHash: "proposed" },
  purl: stepPurl("src/api/checkout.ts"),
  symbol: "checkoutApi.refundNotice",
  annotation: "Cancel emits a refund notice instead of stopping at the store.",
};

// Host-local component proposal. It exists only while the host is showing the
// proposal (and after the user accepts it), never in the portable document.
const proposedRefundService: SubsystemComponent = {
  alias: "refund",
  name: "RefundService",
  construct: "class",
  file: "src/services/refundService.ts",
  purl: PURL,
  symbol: "RefundService",
  purpose: "owns refund notices for cancelled bookings",
  process: "booking-web/server",
};

const proposedRefundServiceTrail: SubsystemTrail = {
  id: "wt-refund-service",
  title: "Refund a cancelled booking",
  steps: [
    {
      from: "store",
      to: "refund",
      mechanism: "produces",
      file: "src/store/bookingStore.ts",
      span: { startLine: 44, endLine: 44, contentHash: "proposed" },
      purl: stepPurl("src/store/bookingStore.ts"),
      symbol: "BookingStore.refundRequested",
      annotation: "Emit a refund intent once the cancellation is committed.",
    },
    {
      from: "refund",
      to: "ui",
      mechanism: "feeds",
      file: "src/services/refundService.ts",
      span: { startLine: 12, endLine: 12, contentHash: "proposed" },
      purl: stepPurl("src/services/refundService.ts"),
      symbol: "RefundService.refundNotice",
      annotation: "Return the refund status to the booking page.",
    },
  ],
};

type GuideStep = {
  id: string;
  title: string;
  trailId: string;
  /** Omit for whole-trail focus (no file drawer). */
  stepIndex?: number;
  /** Host-driven focus is file-free; set true only to demo an explicit open. */
  showFile?: boolean;
  body: string;
  /** Added as step emphasis when this step becomes active. */
  guidance?: string;
  /** Marks the step as a host-local proposal awaiting agent resolution. */
  proposal?: "trail" | "step" | "component" | "removal";
};

type DriveEvent =
  | { kind: "open-model"; id: string; tool: string; text: string }
  | { kind: "prompt"; id: string; text: string }
  /** Plain narration. It does not change the working indicator. */
  | { kind: "agent"; id: string; text: string }
  /** The agent explicitly starts working on a named part of the model. */
  | {
      kind: "agent-working";
      id: string;
      text: string;
      workingOn: string;
    }
  /** The agent resolves the current proposal in conversation. */
  | {
      kind: "agent-decision";
      id: string;
      text: string;
      decision: "accepted" | "rejected";
    }
  | {
      kind: "guide";
      id: string;
      tool: string;
      question: string;
      steps: GuideStep[];
    }
  | {
      kind: "walk-steps";
      id: string;
      tool: string;
      pauseMs: number;
      stepIds: string[];
    }
  | {
      kind: "propose-trail";
      id: string;
      tool: string;
      trail: SubsystemTrail;
      rationale: string;
    }
  | {
      kind: "propose-step";
      id: string;
      tool: string;
      trailId: string;
      stepIndex: number;
      step: SubsystemTrailStep;
      rationale: string;
    }
  | {
      kind: "propose-component";
      id: string;
      tool: string;
      component: SubsystemComponent;
      trail: SubsystemTrail;
      rationale: string;
    }
  | {
      kind: "propose-component-removal";
      id: string;
      tool: string;
      componentAlias: string;
      rationale: string;
    };

/**
 * A proposal is a variation of the step currently under discussion, not the
 * next sequential guide step. `2 · Where it stops` therefore yields `2a`.
 */
function stepNumberFromTitle(title: string): number | null {
  const match = title.match(/^\s*(\d+)[a-z]?\s*(?:·|-|:|$)/i);
  return match ? Number(match[1]) : null;
}

function proposalStepTitle(
  walkthrough: { steps: readonly GuideStep[] } | null | undefined,
  label: string,
): string {
  const steps = walkthrough?.steps ?? [];
  // The last authored guide step is the one the proposal responds to; autoplay
  // may not have advanced the host's active step when the proposal lands.
  const target = steps[steps.length - 1];
  const base = target ? stepNumberFromTitle(target.title) : null;
  return `${variationStepNumber(base ?? 1)} · ${label}`;
}

const trailProposalEvents: DriveEvent[] = [
  {
    kind: "prompt",
    id: "ev-prompt",
    text: "Walk me through how a booking is confirmed, then suggest what is missing for refunds.",
  },
  {
    kind: "agent",
    id: "ev-agent-1",
    text: "I found a path through the booking flow. I will frame the whole trail first, then walk it step by step and call out the confirmation hop when we reach it.",
  },
  {
    kind: "open-model",
    id: "ev-open-model",
    tool: "open_subsystem_model",
    text: "Open the subsystem model artifact so the walkthrough has somewhere to land.",
  },
  {
    kind: "guide",
    id: "ev-guide",
    tool: "subsystem_model_guided_walkthrough",
    question:
      "Where does confirmation happen, and what is missing for refunds?",
    steps: [
      {
        id: "gs-frame",
        title: "1 · Frame the trail",
        trailId: "wt-book",
        body: "Select the whole booking flow first. No file opens — this is trail-level focus.",
      },
      {
        id: "gs-submit",
        title: "2 · Submit",
        trailId: "wt-book",
        stepIndex: 0,
        body: "The page sends the selected slot to the API. Nothing is durable yet.",
      },
      {
        id: "gs-book",
        title: "3 · Persist",
        trailId: "wt-book",
        stepIndex: 1,
        body: "The API writes the booking. This is the source of truth for the next hop.",
      },
      {
        id: "gs-confirm",
        title: "4 · Confirm",
        trailId: "wt-book",
        stepIndex: 2,
        body: "The store emits the confirmation email — the user-visible signal.",
        guidance:
          "This is the hop that turns a stored booking into a user-visible confirmation. It is the answer to “how do I know it succeeded?”",
      },
      {
        id: "gs-cancel",
        title: "5 · Compare with cancel",
        trailId: "wt-cancel",
        stepIndex: 1,
        body: "Cancellation stops at the store. There is no refund hop anywhere in the model.",
      },
    ],
  },
  {
    kind: "walk-steps",
    id: "ev-walk-steps",
    tool: "subsystem_model_walkthrough_steps",
    pauseMs: 1800,
    stepIds: ["gs-frame", "gs-submit", "gs-book", "gs-confirm", "gs-cancel"],
  },
  {
    kind: "agent-working",
    id: "ev-agent-2",
    text: "I have walked the booking trail and compared it with cancellation. The cancellation path has no refund step, so I have appended it as the last walkthrough step.",
    workingOn: "comparing cancellation with confirmation",
  },
  {
    kind: "propose-trail",
    id: "ev-propose-refund",
    tool: "propose_subsystem_model_trail",
    trail: proposedTrail,
    rationale:
      "Cancellation currently ends in the store with no user-visible refund. These two hops close that gap and reuse existing components.",
  },
  {
    kind: "agent-working",
    id: "ev-agent-3",
    text: "I have the refund trail staged. I am checking its hops against the cancellation flow before I commit anything.",
    workingOn: "reviewing the proposed refund trail",
  },
  {
    kind: "agent-decision",
    id: "ev-agent-4",
    text: "The refund trail reuses components already in the model, so I am committing it to this host-local view.",
    decision: "accepted",
  },
];

const stepProposalEvents: DriveEvent[] = [
  {
    kind: "prompt",
    id: "sp-prompt",
    text: "Show me where cancellation stops, then propose a better final step.",
  },
  {
    kind: "agent",
    id: "sp-agent-1",
    text: "The cancel trail has two steps. I will frame the flow, stop on the store write, then propose replacing that hop with a refund notification.",
  },
  {
    kind: "open-model",
    id: "sp-open-model",
    tool: "open_subsystem_model",
    text: "Open the subsystem model artifact so the step change has somewhere to land.",
  },
  {
    kind: "guide",
    id: "sp-guide",
    tool: "subsystem_model_guided_walkthrough",
    question: "What should the cancel trail's final hop do?",
    steps: [
      {
        id: "sp-frame",
        title: "1 · Frame cancellation",
        trailId: "wt-cancel",
        body: "Select the existing cancel flow first. No new trail is added here.",
      },
      {
        id: "sp-stop",
        title: "2 · Where it stops",
        trailId: "wt-cancel",
        stepIndex: 1,
        body: "The API writes the cancellation to the store. The flow ends with no user-visible refund.",
      },
    ],
  },
  {
    kind: "walk-steps",
    id: "sp-walk-steps",
    tool: "subsystem_model_walkthrough_steps",
    pauseMs: 1800,
    stepIds: ["sp-frame", "sp-stop"],
  },
  {
    kind: "agent-working",
    id: "sp-agent-2",
    text: "That final hop is the gap. I have appended its replacement as the last guide step — the step text turns proposal-colored until the proposal is resolved.",
    workingOn: "preparing the refund step change",
  },
  {
    kind: "propose-step",
    id: "sp-propose-refund",
    tool: "propose_subsystem_model_step_change",
    trailId: "wt-cancel",
    stepIndex: 1,
    step: proposedCancelStep,
    rationale:
      "Replace the store write with a refund notification so cancellation has a user-visible outcome. The existing trail keeps its place in the model.",
  },
  {
    kind: "agent-working",
    id: "sp-agent-3",
    text: "The replacement is staged on the existing trail. I am checking that the old hop is fully covered before applying it.",
    workingOn: "reviewing the refund step change",
  },
  {
    kind: "agent-decision",
    id: "sp-agent-4",
    text: "The replacement keeps the trail's place and gives cancellation a user-visible outcome, so I am applying it.",
    decision: "accepted",
  },
];

const componentProposalEvents: DriveEvent[] = [
  {
    kind: "prompt",
    id: "cp-prompt",
    text: "Show me the refund gap, then propose a component that should own it.",
  },
  {
    kind: "agent",
    id: "cp-agent-1",
    text: "Cancellation stops at BookingStore. I will frame that flow, stop on the gap, then propose a new RefundService box and the trail that uses it.",
  },
  {
    kind: "open-model",
    id: "cp-open-model",
    tool: "open_subsystem_model",
    text: "Open the subsystem model artifact so the new box has somewhere to land.",
  },
  {
    kind: "guide",
    id: "cp-guide",
    tool: "subsystem_model_guided_walkthrough",
    question: "Which component should own refunds after cancellation?",
    steps: [
      {
        id: "cp-frame",
        title: "1 · Frame cancellation",
        trailId: "wt-cancel",
        body: "Start with the existing cancel flow. The model has no refund owner yet.",
      },
      {
        id: "cp-stop",
        title: "2 · Where it stops",
        trailId: "wt-cancel",
        stepIndex: 1,
        body: "The API writes the cancellation to BookingStore. Nothing here owns a refund.",
      },
    ],
  },
  {
    kind: "walk-steps",
    id: "cp-walk-steps",
    tool: "subsystem_model_walkthrough_steps",
    pauseMs: 1800,
    stepIds: ["cp-frame", "cp-stop"],
  },
  {
    kind: "agent-working",
    id: "cp-agent-2",
    text: "The missing piece is a refund owner. I have appended a proposal that adds RefundService as a new box and reuses the existing booking page.",
    workingOn: "staging the RefundService box",
  },
  {
    kind: "propose-component",
    id: "cp-propose-refund-service",
    tool: "propose_subsystem_model_component",
    component: proposedRefundService,
    trail: proposedRefundServiceTrail,
    rationale:
      "Add RefundService as the owner of refund notices. The proposed box is dashed and badged until it is committed.",
  },
  {
    kind: "agent-working",
    id: "cp-agent-3",
    text: "The new box and its trail are staged. I am checking that no existing component already owns refunds.",
    workingOn: "reviewing the RefundService proposal",
  },
  {
    kind: "agent-decision",
    id: "cp-agent-4",
    text: "No existing component owns refunds, so I am committing the RefundService box and its trail.",
    decision: "accepted",
  },
];

const componentRemovalEvents: DriveEvent[] = [
  {
    kind: "prompt",
    id: "mr-prompt",
    text: "The confirmation mailer is being retired. Show the impact on this model.",
  },
  {
    kind: "agent",
    id: "mr-agent-1",
    text: "I will frame the booking flow, then stage the mailer removal for review.",
  },
  {
    kind: "open-model",
    id: "mr-open-model",
    tool: "open_subsystem_model",
    text: "Open the model so the removal can be seen in context.",
  },
  {
    kind: "agent",
    id: "mr-agent-2",
    text: "The mailer only carries confirmation and refund notices, so the rest of the booking path stays.",
  },
  {
    kind: "guide",
    id: "mr-guide",
    tool: "subsystem_model_guided_walkthrough",
    question: "Which parts of the model disappear when the mailer is retired?",
    steps: [
      {
        id: "mr-frame",
        title: "1 · Frame confirmation",
        trailId: "wt-book",
        body: "Look at the booking flow before the removal. The mailer is the final hop.",
      },
    ],
  },
  {
    kind: "walk-steps",
    id: "mr-walk-steps",
    tool: "subsystem_model_walkthrough_steps",
    pauseMs: 1800,
    stepIds: ["mr-frame"],
  },
  {
    kind: "agent-working",
    id: "mr-agent-3",
    text: "I have staged the mailer removal as a host-local change — its box stays as a dim record.",
    workingOn: "staging the confirmation mailer removal",
  },
  {
    kind: "propose-component-removal",
    id: "mr-propose-removal",
    tool: "propose_subsystem_model_component_removal",
    componentAlias: "mailer",
    rationale:
      "Retire the confirmation mailer. Its steps leave the trails, but its box remains dimmed so the removed state is visible.",
  },
  {
    kind: "agent-working",
    id: "mr-agent-4",
    text: "The dependent steps are gone and no other component owns the mailer's seam. I am checking the result.",
    workingOn: "reviewing the confirmation mailer removal",
  },
  {
    kind: "agent-decision",
    id: "mr-agent-5",
    text: "The mailer is retired; I am applying the removal and keeping its node as a dim ghost.",
    decision: "accepted",
  },
];

// Declined variants reuse the same staged proposal but resolve it in
// conversation: the agent reviews it, then leaves the model untouched.
function withFinalDecision(
  events: DriveEvent[],
  decision: "accepted" | "rejected",
  text: string,
): DriveEvent[] {
  return events.map((event, index) =>
    index === events.length - 1 && event.kind === "agent-decision"
      ? { ...event, decision, text }
      : event,
  );
}

const trailDeclinedEvents = withFinalDecision(
  trailProposalEvents,
  "rejected",
  "The refund trail assumes an owner that is not in the model yet, so I am keeping the model as is.",
);
const stepDeclinedEvents = withFinalDecision(
  stepProposalEvents,
  "rejected",
  "The replacement would hide the store write, so I am keeping the original step.",
);
const componentDeclinedEvents = withFinalDecision(
  componentProposalEvents,
  "rejected",
  "RefundService would duplicate the mailer's responsibility, so I am keeping the model as is.",
);

// `Animate opening` replays through the open call so the artifact appears
// immediately, then lets the rest of the stream continue behind it.
function openingEventCountFor(events: DriveEvent[]) {
  const index = events.findIndex((event) => event.kind === "open-model");
  return index < 0 ? 0 : index + 1;
}

/** Host-local before/after view retained when a step replacement is accepted. */
type StepChange = {
  trailId: string;
  stepIndex: number;
  previous: SubsystemTrailStep;
};

type DriveState = {
  modelOpen: boolean;
  components: SubsystemComponent[];
  trails: SubsystemTrail[];
  records: StepEmphasisRecord[];
  walkthrough: {
    question: string;
    steps: GuideStep[];
    activeStepId?: string;
  } | null;
  pendingTrail: SubsystemTrail | null;
  pendingComponent: SubsystemComponent | null;
  /** Host-local component alias staged for removal. */
  pendingRemoval: string | null;
  /** Accepted removals: their nodes stay in place as dim ghosts. */
  removedComponentAliases: Set<string>;
  pendingStep: {
    trailId: string;
    stepIndex: number;
    step: SubsystemTrailStep;
  } | null;
  /** Host-local auto-walk started by a `walk-steps` tool call. */
  walkRun: { stepIds: string[]; pauseMs: number; index: number } | null;
  /** Narrated focus from the latest agent message. */
  agentWorkingOn: string | null;
  lastDecision: "accepted" | "rejected" | null;
  /** Host-local comparison for an accepted step change. */
  stepChange: StepChange | null;
  /** Unchanged steps linked to accepted changes, for shared layout + focus. */
  stepHistory: SubsystemTrailStepHistory[];
};

const initialState = (): DriveState => ({
  modelOpen: false,
  components: seedComponents,
  trails: seedTrails,
  records: [],
  walkthrough: null,
  pendingTrail: null,
  pendingComponent: null,
  pendingRemoval: null,
  removedComponentAliases: new Set<string>(),
  pendingStep: null,
  walkRun: null,
  agentWorkingOn: null,
  lastDecision: null,
  stepChange: null,
  stepHistory: [],
});

// While staged, the step proposal guide step points at the inserted variation.
// Once resolved the variation is gone, so point the same guide step back at the
// real trail step — otherwise host focus would aim past the end of the trail.
function retargetResolvedStepProposal(state: DriveState): DriveState {
  const pendingStep = state.pendingStep;
  if (!pendingStep || !state.walkthrough) return state;
  return {
    ...state,
    walkthrough: {
      ...state.walkthrough,
      steps: state.walkthrough.steps.map((step) =>
        step.proposal === "step"
          ? { ...step, stepIndex: pendingStep.stepIndex }
          : step,
      ),
    },
  };
}

// The agent, not a button, resolves a staged proposal. Accepted proposals move
// from host-local pending state into the visible graph; declined ones leave the
// visible model unchanged.
function resolveProposal(
  state: DriveState,
  decision: "accepted" | "rejected",
): DriveState {
  if (state.lastDecision) return state;
  if (decision === "rejected") {
    return { ...retargetResolvedStepProposal(state), lastDecision: "rejected" };
  }

  const pendingRemoval = state.pendingRemoval;
  if (pendingRemoval) {
    const removedSteps: SubsystemTrailStepHistory[] = state.trails.flatMap(
      (trail) =>
        trail.steps.flatMap((step, stepIndex) =>
          step.from === pendingRemoval || step.to === pendingRemoval
            ? [
                {
                  trailId: trail.id,
                  stepIndex,
                  previous: step,
                  kind: "removed" as const,
                },
              ]
            : [],
        ),
    );
    return {
      ...state,
      removedComponentAliases: new Set([
        ...state.removedComponentAliases,
        pendingRemoval,
      ]),
      trails: state.trails.map((trail) => ({
        ...trail,
        steps: trail.steps.filter(
          (step) => step.from !== pendingRemoval && step.to !== pendingRemoval,
        ),
      })),
      lastDecision: "accepted",
      stepHistory: [...state.stepHistory, ...removedSteps],
    };
  }

  const pendingComponent = state.pendingComponent;
  if (pendingComponent) {
    const pendingTrail = state.pendingTrail;
    return {
      ...state,
      components: state.components.some(
        (c) => c.alias === pendingComponent.alias,
      )
        ? state.components
        : [...state.components, pendingComponent],
      trails:
        pendingTrail && !state.trails.some((t) => t.id === pendingTrail.id)
          ? [...state.trails, pendingTrail]
          : state.trails,
      lastDecision: "accepted",
    };
  }

  const pendingTrail = state.pendingTrail;
  if (pendingTrail) {
    if (state.trails.some((t) => t.id === pendingTrail.id)) return state;
    return {
      ...state,
      trails: [...state.trails, pendingTrail],
      lastDecision: "accepted",
    };
  }

  const pendingStep = state.pendingStep;
  if (!pendingStep) return state;
  const previous = state.trails.find(
    (trail) => trail.id === pendingStep.trailId,
  )?.steps[pendingStep.stepIndex];
  const next: DriveState = {
    ...state,
    // Keep the original step in place and leave its variation after it: the
    // accepted row never moves, only its proposal colour is dropped.
    trails: state.trails.map((trail) =>
      trail.id === pendingStep.trailId
        ? {
            ...trail,
            steps: [
              ...trail.steps.slice(0, pendingStep.stepIndex + 1),
              pendingStep.step,
              ...trail.steps.slice(pendingStep.stepIndex + 1),
            ],
          }
        : trail,
    ),
    lastDecision: "accepted",
    stepChange: previous
      ? {
          trailId: pendingStep.trailId,
          stepIndex: pendingStep.stepIndex,
          previous,
        }
      : null,
    stepHistory: previous
      ? [
          {
            trailId: pendingStep.trailId,
            stepIndex: pendingStep.stepIndex,
            previous,
            kind: "changed",
          },
        ]
      : [],
  };
  return retargetResolvedStepProposal(next);
}

function applyEvent(event: DriveEvent, state: DriveState): DriveState {
  switch (event.kind) {
    case "open-model":
      return { ...state, modelOpen: true };
    case "agent":
      return { ...state, agentWorkingOn: null };
    case "agent-working":
      return { ...state, agentWorkingOn: event.workingOn };
    case "agent-decision":
      return {
        ...resolveProposal(state, event.decision),
        agentWorkingOn: null,
      };
    case "guide":
      return {
        ...state,
        walkthrough: {
          question: event.question,
          steps: event.steps,
          activeStepId: event.steps[0]?.id,
        },
      };
    case "walk-steps":
      return {
        ...state,
        walkRun: {
          stepIds: event.stepIds,
          pauseMs: event.pauseMs,
          index: 0,
        },
        walkthrough: state.walkthrough
          ? {
              ...state.walkthrough,
              activeStepId: event.stepIds[0] ?? state.walkthrough.activeStepId,
            }
          : state.walkthrough,
      };
    case "propose-trail": {
      // Append the proposal to the same guide, but keep the user's current
      // step. The header advertises the new step so they can opt into it.
      const proposalStep: GuideStep = {
        id: "gs-propose-refund",
        title: proposalStepTitle(state.walkthrough, "Confirm refund trail"),
        trailId: event.trail.id,
        stepIndex: 0,
        showFile: false,
        proposal: "trail",
        body: event.rationale,
      };
      return {
        ...state,
        pendingTrail: event.trail,
        lastDecision: null,
        walkthrough: state.walkthrough
          ? {
              ...state.walkthrough,
              steps: [...state.walkthrough.steps, proposalStep],
            }
          : state.walkthrough,
      };
    }
    case "propose-step": {
      // Focus the staged replacement, not the step it replaces. The graph's
      // before/after links keep the existing step framed beside it, and the
      // different index avoids re-triggering the previous step's focus toggle.
      const proposalStep: GuideStep = {
        id: "sp-propose-refund",
        title: proposalStepTitle(state.walkthrough, "Confirm refund step"),
        trailId: event.trailId,
        stepIndex: event.stepIndex + 1,
        showFile: false,
        proposal: "step",
        body: event.rationale,
      };
      return {
        ...state,
        pendingStep: {
          trailId: event.trailId,
          stepIndex: event.stepIndex,
          step: event.step,
        },
        stepChange: null,
        stepHistory: [],
        lastDecision: null,
        walkthrough: state.walkthrough
          ? {
              ...state.walkthrough,
              steps: [...state.walkthrough.steps, proposalStep],
            }
          : state.walkthrough,
      };
    }
    case "propose-component": {
      const proposalStep: GuideStep = {
        id: "cp-propose-refund-service",
        title: proposalStepTitle(state.walkthrough, "Confirm component"),
        trailId: event.trail.id,
        stepIndex: 0,
        showFile: false,
        proposal: "component",
        body: event.rationale,
      };
      return {
        ...state,
        pendingComponent: event.component,
        pendingTrail: event.trail,
        lastDecision: null,
        walkthrough: state.walkthrough
          ? {
              ...state.walkthrough,
              steps: [...state.walkthrough.steps, proposalStep],
            }
          : state.walkthrough,
      };
    }
    case "propose-component-removal": {
      const proposalStep: GuideStep = {
        id: "mr-propose-remove-mailer",
        title: proposalStepTitle(
          state.walkthrough,
          "Retire confirmation mailer",
        ),
        trailId: "wt-book",
        showFile: false,
        proposal: "removal",
        body: event.rationale,
      };
      return {
        ...state,
        pendingRemoval: event.componentAlias,
        stepChange: null,
        stepHistory: [],
        lastDecision: null,
        walkthrough: state.walkthrough
          ? {
              ...state.walkthrough,
              steps: [...state.walkthrough.steps, proposalStep],
            }
          : state.walkthrough,
      };
    }
    default:
      return state;
  }
}

/** Shared theme tokens plus the host-local proposal color for prototype chrome. */
function usePrototypeTheme() {
  const { theme } = useTheme();
  return {
    theme,
    border: theme.colors.border ?? "#2d3034",
    muted: theme.colors.textMuted ?? theme.colors.textSecondary ?? "#8b95a3",
    accent: theme.colors.accent ?? theme.colors.primary ?? "#a78bfa",
    proposal: HOST_PROPOSAL_COLOR,
    mono: theme.fonts.monospace,
    small: theme.fontSizes[0],
    body: theme.fontSizes[1],
  };
}

// Slow enough to read each tool call and watch the camera settle between steps.
const AUTOPLAY_INTERVAL_MS = 1800;

function ToolRow({ event }: { event: DriveEvent }) {
  const { theme, border, muted, accent, mono, small } = usePrototypeTheme();
  const isAgentEvent =
    event.kind === "agent" ||
    event.kind === "agent-working" ||
    event.kind === "agent-decision";
  const label =
    event.kind === "prompt"
      ? "prompt"
      : event.kind === "agent"
        ? "agent"
        : event.kind === "agent-working"
          ? "agent · working"
          : event.kind === "agent-decision"
            ? "agent · decision"
            : event.tool;
  const detail =
    event.kind === "prompt" || isAgentEvent || event.kind === "open-model"
      ? event.text
      : event.kind === "guide"
        ? `${event.steps.length} steps · ${event.question}`
        : event.kind === "walk-steps"
          ? `${event.pauseMs}ms · ${event.stepIds.length} steps`
          : event.kind === "propose-trail"
            ? `add ${event.trail.id}`
            : event.kind === "propose-component"
              ? `add ${event.component.alias} + ${event.trail.id}`
              : `change ${event.trailId} step ${event.stepIndex + 1}`;

  return (
    <div
      style={{
        border: `1px solid ${border}`,
        borderRadius: 6,
        padding: "8px 10px",
        display: "grid",
        gap: 4,
        background: isAgentEvent
          ? (theme.colors.backgroundHover ??
            theme.colors.backgroundSecondary ??
            theme.colors.background)
          : (theme.colors.backgroundSecondary ?? theme.colors.background),
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 8,
          fontFamily: mono,
          fontSize: small,
          color: isAgentEvent ? theme.colors.text : accent,
        }}
      >
        <span>{label}</span>
        <span style={{ color: muted }}>completed</span>
      </div>
      <div style={{ fontSize: small, lineHeight: 1.5, color: muted }}>
        {detail}
      </div>
    </div>
  );
}

function Prototype({
  events,
  title,
  persistKey,
  description,
}: {
  events: DriveEvent[];
  title: string;
  persistKey: string;
  description: string;
}) {
  const { theme, border, muted, accent, proposal, mono, small, body } =
    usePrototypeTheme();
  const openingEventCount = useMemo(
    () => openingEventCountFor(events),
    [events],
  );
  const [state, setState] = useState<DriveState>(initialState);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [openingKey, setOpeningKey] = useState(0);
  const [drivenHeaderMode, setDrivenHeaderMode] = useState(true);

  // Applying the open call remounts the artifact so its entrance replays each
  // time the host emits it.
  const applyDriveEvent = useCallback((event: DriveEvent) => {
    setState((prev) => applyEvent(event, prev));
    if (event.kind === "open-model") {
      setOpeningKey((prev) => prev + 1);
    }
  }, []);

  useEffect(() => {
    if (!playing) return;
    if (cursor >= events.length) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      const event = events[cursor]!;
      applyDriveEvent(event);
      setCursor((prev) => prev + 1);
    }, AUTOPLAY_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [cursor, playing, events, applyDriveEvent]);

  const reset = useCallback(() => {
    setState(initialState());
    setCursor(0);
    setPlaying(false);
  }, []);

  // Replay the host moment: prompt and agent land first, then the open call
  // reveals the artifact, then the rest of the stream arrives behind it.
  const animateOpening = useCallback(() => {
    setState(initialState());
    events.slice(0, openingEventCount).forEach(applyDriveEvent);
    setCursor(openingEventCount);
    setPlaying(true);
  }, [applyDriveEvent, events, openingEventCount]);

  const step = useCallback(() => {
    if (cursor >= events.length) return;
    applyDriveEvent(events[cursor]!);
    setCursor((prev) => prev + 1);
  }, [cursor, events, applyDriveEvent]);

  const emphasis = useMemo(
    () => buildStepEmphasisMap(state.records),
    [state.records],
  );

  // A proposed component stays host-local. It is visible while awaiting a
  // decision (and after acceptance) so its box can be decorated/committed, but
  // disappears entirely on rejection.
  const visibleComponents = useMemo(() => {
    const pending = state.pendingComponent;
    if (
      !pending ||
      state.lastDecision === "rejected" ||
      state.components.some((c) => c.alias === pending.alias)
    ) {
      return state.components;
    }
    return [...state.components, pending];
  }, [state.components, state.pendingComponent, state.lastDecision]);

  // Proposals are host-local until confirmed, but they still need to be in the
  // graph so the guide can focus their trail/step before the decision.
  const visibleTrails = useMemo(() => {
    const pendingTrail = state.pendingTrail;
    if (
      pendingTrail &&
      state.lastDecision !== "rejected" &&
      !state.trails.some((t) => t.id === pendingTrail.id)
    ) {
      return [...state.trails, pendingTrail];
    }
    // The staged variation sits directly after the step it varies. It stays
    // there after acceptance — only its colour changes.
    const pendingStep = state.pendingStep;
    if (!pendingStep || state.lastDecision) {
      return state.trails;
    }
    return state.trails.map((trail) =>
      trail.id === pendingStep.trailId
        ? {
            ...trail,
            steps: [
              ...trail.steps.slice(0, pendingStep.stepIndex + 1),
              pendingStep.step,
              ...trail.steps.slice(pendingStep.stepIndex + 1),
            ],
          }
        : trail,
    );
  }, [state.trails, state.pendingTrail, state.pendingStep, state.lastDecision]);

  const activeGuideIndex = useMemo(
    () =>
      state.walkthrough
        ? state.walkthrough.steps.findIndex(
            (s) => s.id === state.walkthrough?.activeStepId,
          )
        : -1,
    [state.walkthrough],
  );
  const activeGuideStep =
    activeGuideIndex >= 0 && state.walkthrough
      ? state.walkthrough.steps[activeGuideIndex]
      : undefined;
  const activeGuideLabel =
    activeGuideStep?.title.match(/^\s*(\d+[a-z]?)\s*·/i)?.[1] ??
    String(activeGuideIndex + 1);
  const hasProposalStep =
    state.walkthrough?.steps.some((s) => s.proposal) ?? false;

  // While an agent-working event is active, light up the components it is
  // working on: the pending proposal's participants, or the current step's.
  const workingComponentAliases = useMemo(() => {
    if (!state.agentWorkingOn) return undefined;
    const aliases = new Set<string>();
    const addStep = (step?: SubsystemTrailStep) => {
      if (!step) return;
      aliases.add(step.from);
      aliases.add(step.to);
    };
    if (state.pendingComponent) aliases.add(state.pendingComponent.alias);
    if (state.pendingRemoval) aliases.add(state.pendingRemoval);
    state.pendingTrail?.steps.forEach(addStep);
    if (state.pendingStep) {
      addStep(state.pendingStep.step);
    } else if (activeGuideStep?.trailId) {
      const trail = visibleTrails.find((t) => t.id === activeGuideStep.trailId);
      if (activeGuideStep.stepIndex == null) {
        trail?.steps.forEach(addStep);
      } else {
        addStep(trail?.steps[activeGuideStep.stepIndex]);
      }
    }
    return aliases.size ? aliases : undefined;
  }, [
    state.agentWorkingOn,
    state.pendingComponent,
    state.pendingRemoval,
    state.pendingTrail,
    state.pendingStep,
    activeGuideStep,
    visibleTrails,
  ]);

  // Emphasis is a step effect, not a separate tool call: guidance is attached
  // to a walkthrough step and lands on the model when that step becomes active.
  useEffect(() => {
    if (!activeGuideStep?.guidance) return;
    const trail = visibleTrails.find((t) => t.id === activeGuideStep.trailId);
    const step = trail?.steps[activeGuideStep.stepIndex ?? -1];
    if (!trail || !step) return;
    const stepKey = stepClaimKey(step);
    const guidance = activeGuideStep.guidance;
    setState((prev) => {
      if (
        prev.records.some(
          (r) => r.trailId === trail.id && r.stepKey === stepKey,
        )
      ) {
        return prev;
      }
      return {
        ...prev,
        records: [
          ...prev.records,
          {
            trailId: trail.id,
            stepKey,
            guidance,
            provenance: {
              source: "agent",
              author: "opencode",
              at: new Date().toISOString(),
            },
          },
        ],
      };
    });
  }, [activeGuideStep, visibleTrails]);

  // The staged replacement variations of one step are a single focus group:
  // the guide names one of them, but the panel and camera frame them together.
  const focusedVariationStepIndexes = useMemo(() => {
    const pending = state.pendingStep;
    if (!pending || state.lastDecision === "rejected") return undefined;
    if (state.lastDecision && !state.stepChange) return undefined;
    return new Map<string, ReadonlySet<number>>([
      [pending.trailId, new Set([pending.stepIndex, pending.stepIndex + 1])],
    ]);
  }, [state.pendingStep, state.lastDecision, state.stepChange]);

  // Once accepted, the variation keeps its `2a` label in the panel even though
  // it is now an ordinary step in the host-local trails.
  const acceptedStepNumberLabels = useMemo(() => {
    const pending = state.pendingStep;
    if (!state.lastDecision || !pending || !state.stepChange) return undefined;
    return new Map<string, string>([
      [
        emphasisKey(pending.trailId, pending.step),
        variationStepNumber(pending.stepIndex + 1),
      ],
    ]);
  }, [state.lastDecision, state.pendingStep, state.stepChange]);

  const focusedTrailStep = useMemo(() => {
    if (!state.walkthrough) return undefined;
    if (!activeGuideStep) return null;
    return {
      trailId: activeGuideStep.trailId,
      stepIndex: activeGuideStep.stepIndex,
      showFile:
        activeGuideStep.stepIndex == null
          ? false
          : (activeGuideStep.showFile ?? false),
    };
  }, [activeGuideStep, state.walkthrough]);

  const removeGuidance = useCallback(
    (trail: SubsystemTrail, stepIndex: number) => {
      const target = trail.steps[stepIndex];
      if (!target) return;
      const key = stepClaimKey(target);
      setState((prev) => ({
        ...prev,
        records: prev.records.filter(
          (r) => !(r.trailId === trail.id && r.stepKey === key),
        ),
      }));
    },
    [],
  );

  const moveWalkthroughStep = useCallback((delta: number) => {
    setState((prev) => {
      const walkthrough = prev.walkthrough;
      if (!walkthrough) return prev;
      const index = walkthrough.steps.findIndex(
        (s) => s.id === walkthrough.activeStepId,
      );
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= walkthrough.steps.length) return prev;
      const target = walkthrough.steps[nextIndex]!;
      return {
        ...prev,
        walkRun: null,
        walkthrough: { ...walkthrough, activeStepId: target.id },
      };
    });
  }, []);

  // A `walk-steps` call advances the host focus on its own clock. Manual
  // navigation cancels the run by clearing `walkRun`.
  useEffect(() => {
    const run = state.walkRun;
    if (!run) return;
    if (run.index >= run.stepIds.length - 1) {
      setState((prev) =>
        prev.walkRun === run ? { ...prev, walkRun: null } : prev,
      );
      return;
    }
    const timer = window.setTimeout(() => {
      const nextIndex = run.index + 1;
      const nextStepId = run.stepIds[nextIndex];
      if (!nextStepId) return;
      setState((prev) => {
        if (prev.walkRun !== run) return prev;
        return {
          ...prev,
          walkRun: { ...run, index: nextIndex },
          walkthrough: prev.walkthrough
            ? { ...prev.walkthrough, activeStepId: nextStepId }
            : prev.walkthrough,
        };
      });
    }, run.pauseMs);
    return () => window.clearTimeout(timer);
  }, [state.walkRun]);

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
    state.walkthrough && activeGuideStep ? (
      <div
        style={{
          fontFamily: mono,
          color: theme.colors.text,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          {hasProposalStep ? (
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
          ) : (
            <span />
          )}
          <span style={{ display: "flex", gap: 4 }} aria-hidden="true">
            {state.walkthrough.steps.map((s, i) => (
              <span
                key={s.id}
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: "50%",
                  background: s.proposal
                    ? state.lastDecision === "accepted"
                      ? accent
                      : state.lastDecision === "rejected"
                        ? border
                        : proposal
                    : i === activeGuideIndex
                      ? accent
                      : border,
                }}
              />
            ))}
          </span>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginTop: 12,
          }}
        >
          <button
            type="button"
            onClick={() => moveWalkthroughStep(-1)}
            disabled={activeGuideIndex === 0}
            style={{
              padding: "4px 10px",
              borderRadius: 4,
              border: `1px solid ${border}`,
              background: "transparent",
              color: muted,
              fontFamily: mono,
              fontSize: small,
              cursor: activeGuideIndex === 0 ? "default" : "pointer",
              opacity: activeGuideIndex === 0 ? 0.5 : 1,
            }}
          >
            Previous
          </button>
          <span
            style={{
              flex: 1,
              textAlign: "center",
              fontSize: small,
              color: muted,
              whiteSpace: "nowrap",
            }}
          >
            STEP {activeGuideLabel} OF {state.walkthrough.steps.length}
          </span>
          <button
            type="button"
            onClick={() => moveWalkthroughStep(1)}
            disabled={activeGuideIndex === state.walkthrough.steps.length - 1}
            style={{
              padding: "4px 10px",
              borderRadius: 4,
              border: `1px solid ${accent}`,
              background: `${accent}18`,
              color: accent,
              fontFamily: mono,
              fontSize: small,
              fontWeight: 600,
              cursor:
                activeGuideIndex === state.walkthrough.steps.length - 1
                  ? "default"
                  : "pointer",
              opacity:
                activeGuideIndex === state.walkthrough.steps.length - 1
                  ? 0.5
                  : 1,
            }}
          >
            Next step
          </button>
        </div>
      </div>
    ) : null;

  // The active step sits above the map so the instruction is read where the
  // camera is moving. The question and step navigation stay in the left rail.
  const guideStepCard =
    state.walkthrough && activeGuideStep ? (
      <div
        style={{
          width: 380,
          maxWidth: "100%",
          padding: 12,
          borderRadius: 6,
          border: `1px solid ${accent}55`,
          background:
            theme.colors.backgroundSecondary ?? theme.colors.background,
          boxShadow: "0 8px 28px rgba(0,0,0,0.32)",
          fontFamily: mono,
          color: theme.colors.text,
        }}
      >
        <div
          style={{
            fontSize: body,
            fontWeight: 600,
            color: theme.colors.text,
          }}
        >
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
          <div
            aria-live="polite"
            style={{ marginTop: 10, fontSize: small, color: proposal }}
          >
            {proposalStatus}
          </div>
        ) : null}
      </div>
    ) : null;

  // The agent status lives on the graph itself, not in the left guide column.
  // No pill is shown until the agent starts working or resolves a proposal.
  const agentStatusOverlay =
    state.agentWorkingOn || state.lastDecision ? (
      <div
        aria-live="polite"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "6px 12px",
          borderRadius: 999,
          border: `1px solid ${state.agentWorkingOn ? accent : proposal}`,
          background:
            theme.colors.backgroundSecondary ?? theme.colors.background,
          boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
          fontFamily: mono,
          fontSize: small,
          whiteSpace: "nowrap",
        }}
      >
        {state.agentWorkingOn ? (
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
            <span style={{ color: accent, fontWeight: 600 }}>
              AGENT WORKING ON
            </span>
            <span style={{ color: theme.colors.text }}>
              {state.agentWorkingOn}
            </span>
          </>
        ) : (
          <span style={{ color: proposal, fontWeight: 600 }}>
            {state.lastDecision === "accepted"
              ? "AGENT COMMITTED PROPOSAL"
              : "AGENT DECLINED PROPOSAL"}
          </span>
        )}
      </div>
    ) : null;

  // The step card and agent status float as one stack over the map, so the
  // status lands directly beneath the card instead of above it.
  const graphCardStack =
    guideStepCard || agentStatusOverlay ? (
      <div
        style={{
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
        }}
      >
        {guideStepCard}
        {agentStatusOverlay}
      </div>
    ) : null;

  // The swap lives in whichever header is currently visible. In driven mode it
  // sits beside the question; in standard mode it rides in the old header's
  // actions, whose sidebar-view switch stays part of that header only.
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

  const drivenHeader = drivenHeaderMode ? (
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
          fontSize: small,
          letterSpacing: "0.08em",
          fontWeight: 600,
          color: accent,
          whiteSpace: "nowrap",
        }}
      >
        AGENT-DRIVEN
      </span>
      <span
        style={{
          position: "absolute",
          left: "50%",
          transform: "translateX(-50%)",
          maxWidth: "calc(100% - 320px)",
          fontSize: theme.fontSizes[2],
          color: theme.colors.text,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          textAlign: "center",
          pointerEvents: "none",
        }}
      >
        {state.walkthrough?.question ?? title}
      </span>
      <span style={{ marginLeft: "auto" }}>{swapHeaderButton}</span>
    </header>
  ) : null;

  return (
    <div
      style={{
        display: "flex",
        height: "100vh",
        background: theme.colors.background,
      }}
    >
      <style>{`
        @keyframes agent-working-star {
          0%, 100% { opacity: 0.45; }
          50% { opacity: 1; }
        }
        /* Only the sparkle arms twinkle; the wand, icon, and status dot stay put. */
        .agent-working-icon path:nth-of-type(n+3) {
          animation: agent-working-star 1.6s ease-in-out infinite;
        }
        .agent-working-icon path:nth-of-type(3),
        .agent-working-icon path:nth-of-type(6) {
          animation-delay: 0s;
        }
        .agent-working-icon path:nth-of-type(4),
        .agent-working-icon path:nth-of-type(7) {
          animation-delay: -0.55s;
        }
        .agent-working-icon path:nth-of-type(5),
        .agent-working-icon path:nth-of-type(8) {
          animation-delay: -1.1s;
        }
        @keyframes agent-model-opening-in {
          from {
            opacity: 0;
            transform: translateY(22px) scale(0.985);
            filter: blur(4px);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
            filter: blur(0);
          }
        }
        .agent-model-opening {
          animation: agent-model-opening-in 700ms cubic-bezier(0.16, 1, 0.3, 1) both;
          transform-origin: 50% 35%;
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-working-dot,
          .agent-working-icon,
          .agent-working-icon path:nth-of-type(n+3) {
            animation: none !important;
          }
          .agent-model-opening {
            animation: none !important;
          }
        }
      `}</style>
      {state.modelOpen ? (
        <div
          key={openingKey}
          className="agent-model-opening"
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
          }}
        >
          {drivenHeader}
          <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
            <SubsystemComponentGraph
              components={visibleComponents}
              trails={visibleTrails}
              focusedTrailStep={focusedTrailStep}
              focusedVariationStepIndexes={focusedVariationStepIndexes}
              proposedTrailIds={
                state.pendingTrail && !state.lastDecision
                  ? new Set([state.pendingTrail.id])
                  : undefined
              }
              proposedStepKeys={
                state.pendingStep && !state.lastDecision
                  ? new Set([
                      emphasisKey(
                        state.pendingStep.trailId,
                        state.pendingStep.step,
                      ),
                    ])
                  : undefined
              }
              stepNumberLabels={acceptedStepNumberLabels}
              proposedStep={
                state.pendingStep && !state.lastDecision
                  ? state.pendingStep
                  : null
              }
              stepChange={state.stepChange}
              stepHistory={state.stepHistory}
              proposedComponentAliases={
                state.pendingComponent && !state.lastDecision
                  ? new Set([state.pendingComponent.alias])
                  : undefined
              }
              workingComponentAliases={workingComponentAliases}
              removedComponentAliases={state.removedComponentAliases}
              canvasOverlay={graphCardStack}
              trailFocusDurationMs={600}
              focusVerticalBiasPx={96}
              persistKey={persistKey}
              stepEmphasis={emphasis}
              onRemoveStepEmphasis={removeGuidance}
              sidebarAfterDescription={guidePanel}
              hideHeader={drivenHeaderMode}
              headerActions={drivenHeaderMode ? undefined : swapHeaderButton}
              title={title}
              description={state.walkthrough ? undefined : description}
              notes={
                state.walkthrough
                  ? undefined
                  : "**Prototype boundary:** this is Storybook-only. The same tool-call shapes can later be emitted by the MCP bridge; the portable model document is untouched."
              }
            />
          </div>
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            minWidth: 0,
            background: theme.colors.background,
          }}
        />
      )}

      <aside
        style={{
          width: 390,
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          borderLeft: `1px solid ${border}`,
          background: theme.colors.background,
          overflow: "hidden",
        }}
      >
        <header
          style={{
            padding: "14px 16px 10px",
            borderBottom: `1px solid ${border}`,
          }}
        >
          <div
            style={{
              fontFamily: mono,
              fontSize: body,
              color: theme.colors.text,
            }}
          >
            Agent tool stream
          </div>
          <p
            style={{
              margin: "6px 0 0",
              fontSize: small,
              lineHeight: 1.5,
              color: muted,
            }}
          >
            Step through the fake calls or play them like a live session.
          </p>
          <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
            <button
              type="button"
              onClick={step}
              disabled={cursor >= events.length}
              style={{
                padding: "4px 10px",
                borderRadius: 4,
                border: `1px solid ${border}`,
                background:
                  theme.colors.backgroundSecondary ?? theme.colors.background,
                color: theme.colors.text,
                fontFamily: mono,
                fontSize: small,
                cursor: cursor >= events.length ? "default" : "pointer",
                opacity: cursor >= events.length ? 0.5 : 1,
              }}
            >
              Next tool call
            </button>
            <button
              type="button"
              onClick={() => setPlaying((prev) => !prev)}
              disabled={cursor >= events.length && !playing}
              style={{
                padding: "4px 10px",
                borderRadius: 4,
                border: `1px solid ${accent}`,
                background: `${accent}18`,
                color: accent,
                fontFamily: mono,
                fontSize: small,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={reset}
              style={{
                padding: "4px 10px",
                borderRadius: 4,
                border: `1px solid ${border}`,
                background: "transparent",
                color: muted,
                fontFamily: mono,
                fontSize: small,
                cursor: "pointer",
              }}
            >
              Reset
            </button>
            <button
              type="button"
              onClick={animateOpening}
              style={{
                padding: "4px 10px",
                borderRadius: 4,
                border: `1px solid ${border}`,
                background: "transparent",
                color: muted,
                fontFamily: mono,
                fontSize: small,
                cursor: "pointer",
              }}
            >
              Animate opening
            </button>
          </div>
          <div style={{ marginTop: 8, fontSize: small, color: muted }}>
            {cursor} / {events.length} calls replayed
          </div>
        </header>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: "auto",
            padding: "12px 16px",
            display: "grid",
            gap: 8,
            alignContent: "start",
          }}
        >
          {events.slice(0, cursor).map((event) => (
            <ToolRow key={event.id} event={event} />
          ))}
        </div>
      </aside>
    </div>
  );
}

export const Walkthrough: Story = {
  render: () => (
    <Prototype
      events={trailProposalEvents}
      title="Agent-driven walkthrough · prototype"
      persistKey="agent-driven-walkthrough-prototype"
      description="A simulated agent stream narrates what it is working on, focuses trails, walks across trails, then reviews and commits a trail proposal in conversation. All state is host-local."
    />
  ),
};

export const StepChangeProposal: Story = {
  render: () => (
    <Prototype
      events={stepProposalEvents}
      title="Agent-driven step change · prototype"
      persistKey="agent-driven-step-change-prototype"
      description="A simulated agent stream narrates its focus, stages a step replacement, then reviews and applies it in conversation. The proposed step text stays host-local until committed."
    />
  ),
};

export const ComponentProposal: Story = {
  render: () => (
    <Prototype
      events={componentProposalEvents}
      title="Agent-driven component proposal · prototype"
      persistKey="agent-driven-component-proposal-prototype"
      description="A simulated agent stream focuses the refund gap, stages a new component, then reviews and commits it in conversation. Its box is dashed, badged and proposal-colored until committed."
    />
  ),
};

export const ComponentRemoval: Story = {
  render: () => (
    <Prototype
      events={componentRemovalEvents}
      title="Agent-driven component removal · prototype"
      persistKey="agent-driven-component-removal-prototype"
      description="A simulated agent retires the confirmation mailer. Its steps leave the trails, while its box stays in place as a dim REMOVED ghost."
    />
  ),
};

export const TrailProposalDeclined: Story = {
  render: () => (
    <Prototype
      events={trailDeclinedEvents}
      title="Agent-driven walkthrough · declined"
      persistKey="agent-driven-walkthrough-declined-prototype"
      description="The same narrated trail proposal, but the agent declines it in conversation and the visible model stays unchanged."
    />
  ),
};

export const StepProposalDeclined: Story = {
  render: () => (
    <Prototype
      events={stepDeclinedEvents}
      title="Agent-driven step change · declined"
      persistKey="agent-driven-step-change-declined-prototype"
      description="The agent reviews the staged step change, declines it, and the original step remains in the trail."
    />
  ),
};

export const ComponentProposalDeclined: Story = {
  render: () => (
    <Prototype
      events={componentDeclinedEvents}
      title="Agent-driven component proposal · declined"
      persistKey="agent-driven-component-proposal-declined-prototype"
      description="The agent reviews the staged component and trail, declines them, and no new box appears in the model."
    />
  ),
};
