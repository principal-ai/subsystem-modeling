import React, { useState } from 'react';
import '@xyflow/react/dist/style.css';
import type { Meta, StoryObj } from '@storybook/react';
import { ThemeProvider, defaultEditorTheme, useTheme } from '@principal-ade/industry-theme';
import {
  Check,
  CircleDashed,
  ExternalLink,
  FileCode,
  RefreshCw,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { C4NodeCard, NODE_W } from '../../../subsystem/C4NodeCard';
import { TOGGLE_INSET, TOGGLE_SIZE } from '../../../subsystem/containerCard';
import { resolveDeploymentView } from '../../../subsystem/c4Deployment';
import { SubsystemComponentGraph } from '../../../subsystem/SubsystemComponentGraph';
import { ReactFlowProvider, type Node, type NodeProps } from '@xyflow/react';
import { SubsystemComponentNode } from '../../../subsystem/nodes';
import { ROLE_ICON } from '../../../subsystem/nodeIconography';
import { componentColor } from '../../../pierre/constructColors';
import { resolvePierreSyntaxThemeName } from '../../../pierre/pierreSyntaxTheme';
import {
  SECONDARY_BADGE_HEIGHT,
  componentNodeHeight,
  rightBadgeColor,
} from '../../../subsystem/model';
import type { SubsystemComponent, SubsystemGraphNodeData } from '../../../subsystem/model';
import type { C4Element } from '../../../subsystem/c4';
import { graphSpecFromSteps } from '../Subsystem/fixtures';

// ---------------------------------------------------------------------------
// PROPOSAL MOCK — nothing here is production API.
//
// What an external system could look like once it carries a resource anchor
// (`github:app:acme-review-bot`) the way a container carries a deployment: a
// badge on the card that says whether the thing was checked, and a panel on
// click with the declared facts, what was observed live, and where to open it.
//
// The card is the real `C4NodeCard`. The badge, the panel, the descriptor
// registry and every observation are local to this file and invented.
// ---------------------------------------------------------------------------

const meta = {
  title: 'Canvases/C4/Proposals/ExternalResources',
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <ThemeProvider theme={defaultEditorTheme}>
        <Story />
      </ThemeProvider>
    ),
  ],
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

// --- the mock model --------------------------------------------------------

/**
 * Where a resource stands.
 *   authored  — today: an external with no anchor at all
 *   declared  — anchored, never checked (or the check could not be made)
 *   verified  — observed live, and every declared fact matches
 *   drift     — observed live, but declared and observed facts differ
 *   not-found — looked for and absent
 */
type Phase = 'authored' | 'declared' | 'verified' | 'drift' | 'not-found';

interface FactSpec {
  key: string;
  label: string;
  kind: 'list' | 'text';
}

interface LinkSpec {
  label: string;
  url: string;
  /** Needs a live observation to be meaningful. */
  live?: boolean;
}

/** One entry of the per-`provider:resourceType` registry. */
interface ResourceDescriptor {
  provider: string;
  providerName: string;
  /** What a reader calls one of these. */
  noun: string;
  /** The word for "observed live" — an App is registered, not deployed. */
  liveWord: string;
  color: string;
  /** Official mark, when held. Absent → the provider is named in text. */
  svg?: string;
  facts: FactSpec[];
  links: (name: string) => LinkSpec[];
}

/**
 * GitHub's mark (octicons `mark-github`), for identification only. A real
 * implementation vendors it into `techIcons/` with its attribution.
 */
const GITHUB_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 16 16" fill="#f0f6fc"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`;

const DESCRIPTORS: Record<string, ResourceDescriptor> = {
  'github:app': {
    provider: 'github',
    providerName: 'GitHub',
    noun: 'GitHub App',
    liveWord: 'Registered',
    color: '#f0f6fc',
    svg: GITHUB_SVG,
    facts: [
      { key: 'permissions', label: 'Permissions', kind: 'list' },
      { key: 'events', label: 'Subscribed events', kind: 'list' },
      { key: 'webhook', label: 'Webhook URL', kind: 'text' },
    ],
    links: (name) => [
      { label: 'App settings', url: `https://github.com/organizations/acme/settings/apps/${name}` },
      { label: 'Public page', url: `https://github.com/apps/${name}` },
      {
        label: 'Installations',
        url: `https://github.com/organizations/acme/settings/apps/${name}/installations`,
        live: true,
      },
      {
        label: 'Recent deliveries',
        url: `https://github.com/organizations/acme/settings/apps/${name}/advanced`,
        live: true,
      },
    ],
  },
  // No mark held for these two: the card names the provider instead.
  'stripe:webhook_endpoint': {
    provider: 'stripe',
    providerName: 'Stripe',
    noun: 'Stripe webhook endpoint',
    liveWord: 'Enabled',
    color: '#8b85ff',
    facts: [
      { key: 'events', label: 'Enabled events', kind: 'list' },
      { key: 'webhook', label: 'Endpoint URL', kind: 'text' },
    ],
    links: (name) => [{ label: 'Endpoint in dashboard', url: `https://dashboard.stripe.com/webhooks/${name}` }],
  },
  'slack:app': {
    provider: 'slack',
    providerName: 'Slack',
    noun: 'Slack app',
    liveWord: 'Installed',
    color: '#e0a82e',
    facts: [
      { key: 'scopes', label: 'Bot scopes', kind: 'list' },
      { key: 'events', label: 'Event subscriptions', kind: 'list' },
    ],
    links: (name) => [{ label: 'App configuration', url: `https://api.slack.com/apps/${name}` }],
  },
};

interface MockResource {
  resourceKey: string;
  descriptorKey: string;
  name: string;
  source?: { tool: string; file: string; pointer: string };
  declared: Record<string, string[]>;
}

interface MockObservation {
  observed: Record<string, string[]>;
  /** Facts that exist only live — nothing in the model claims them. */
  extras: Array<{ label: string; values: string[] }>;
  checkedAgo: string;
}

const GITHUB_APP: MockResource = {
  resourceKey: 'github:app:acme-review-bot',
  descriptorKey: 'github:app',
  name: 'acme-review-bot',
  source: { tool: 'github-app-manifest', file: 'app.yml', pointer: '/default_permissions' },
  declared: {
    permissions: ['pull_requests: write', 'contents: read', 'checks: write'],
    events: ['pull_request', 'push', 'check_suite'],
    webhook: ['https://review.acme.dev/webhooks/github'],
  },
};

const LIVE_EXTRAS: MockObservation['extras'] = [
  { label: 'Installed on', values: ['acme/widget', 'acme/api', 'acme/docs'] },
  { label: 'Last webhook delivery', values: ['pull_request.opened · 200 · 2m ago'] },
];

const OBSERVATIONS: Partial<Record<Phase, MockObservation>> = {
  verified: { observed: GITHUB_APP.declared, extras: LIVE_EXTRAS, checkedAgo: '5m ago' },
  drift: {
    observed: {
      // `issues: write` is live but nobody declared it; `push` is declared but not subscribed.
      permissions: ['pull_requests: write', 'contents: read', 'checks: write', 'issues: write'],
      events: ['pull_request', 'check_suite'],
      webhook: ['https://review.acme.dev/webhooks/github'],
    },
    extras: LIVE_EXTRAS,
    checkedAgo: '5m ago',
  },
  'not-found': { observed: {}, extras: [], checkedAgo: '5m ago' },
};

type ItemStatus = 'match' | 'missing-live' | 'undeclared' | 'unchecked';

/** Join one fact's declared and observed values into rows a reader can scan. */
function compareFact(
  declared: string[],
  observed: string[] | undefined,
): Array<{ value: string; status: ItemStatus }> {
  if (!observed) return declared.map((value) => ({ value, status: 'unchecked' }));
  const live = new Set(observed);
  const claimed = new Set(declared);
  return [
    ...declared.map((value) => ({
      value,
      status: live.has(value) ? ('match' as const) : ('missing-live' as const),
    })),
    ...observed.filter((value) => !claimed.has(value)).map((value) => ({ value, status: 'undeclared' as const })),
  ];
}

function driftCount(resource: MockResource, observation: MockObservation | undefined): number {
  if (!observation) return 0;
  return Object.entries(resource.declared)
    .flatMap(([key, declared]) => compareFact(declared, observation.observed[key]))
    .filter((row) => row.status === 'missing-live' || row.status === 'undeclared').length;
}

// --- shared visuals --------------------------------------------------------

type Theme = ReturnType<typeof useTheme>['theme'];

function phaseTone(phase: Phase, descriptor: ResourceDescriptor, theme: Theme) {
  const muted = theme.colors.textTertiary ?? '#999';
  switch (phase) {
    case 'verified':
      return { color: descriptor.color, Icon: Check, word: descriptor.liveWord };
    case 'drift':
      return { color: theme.colors.warning, Icon: TriangleAlert, word: 'Drift' };
    case 'not-found':
      return { color: theme.colors.error, Icon: X, word: 'Not found' };
    default:
      return { color: muted, Icon: CircleDashed, word: 'Declared' };
  }
}

function Mark({ descriptor, size, dim }: { descriptor: ResourceDescriptor; size: number; dim?: boolean }) {
  if (!descriptor.svg) {
    return <span style={{ fontSize: 10, lineHeight: 1 }}>{descriptor.provider}</span>;
  }
  return (
    <span
      aria-label={descriptor.providerName}
      style={{
        display: 'inline-flex',
        width: size,
        height: size,
        flexShrink: 0,
        filter: dim ? 'grayscale(1)' : 'none',
        opacity: dim ? 0.6 : 1,
      }}
      dangerouslySetInnerHTML={{ __html: descriptor.svg }}
    />
  );
}

/**
 * The footer pill, in the deployment badge's slot and shape: provider mark,
 * then the state. Dashed while it is only a declaration, like a deployment.
 */
function ResourceBadge({ phase, descriptor }: { phase: Phase; descriptor: ResourceDescriptor }) {
  const { theme } = useTheme();
  const tone = phaseTone(phase, descriptor, theme);
  const surface = theme.colors.backgroundSecondary ?? theme.colors.background;
  return (
    <span
      title={`${descriptor.noun} · ${tone.word}`}
      style={{
        position: 'absolute',
        left: TOGGLE_INSET,
        bottom: TOGGLE_INSET,
        display: 'inline-flex',
        alignItems: 'stretch',
        height: TOGGLE_SIZE,
        boxSizing: 'border-box',
        borderRadius: 4,
        overflow: 'hidden',
        background: surface,
        border: `1px ${phase === 'declared' ? 'dashed' : 'solid'} ${tone.color}`,
        pointerEvents: 'none',
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '0 5px',
          background: `color-mix(in srgb, ${tone.color} 16%, transparent)`,
          color: theme.colors.textTertiary,
        }}
      >
        <Mark descriptor={descriptor} size={14} dim={phase !== 'verified' && phase !== 'drift'} />
      </span>
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '0 7px 0 6px',
          borderLeft: `1px solid color-mix(in srgb, ${tone.color} 45%, transparent)`,
          color: tone.color,
          fontFamily: theme.fonts.monospace,
          fontSize: 10,
          lineHeight: 1,
        }}
      >
        <tone.Icon size={11} strokeWidth={2.5} />
        {tone.word}
      </span>
    </span>
  );
}

function externalNode(over: Partial<C4Element> & { id: string; label: string }): C4Element {
  return {
    kind: 'external-system',
    technology: 'GitHub App',
    state: 'proposed',
    members: [],
    ...over,
  } as C4Element;
}

/** The real card, with the mock badge laid over its footer band. */
function ResourceCard({
  node,
  phase,
  descriptor,
  selected,
  onClick,
}: {
  node: C4Element;
  phase: Phase;
  descriptor: ResourceDescriptor;
  selected?: boolean;
  onClick?: () => void;
}) {
  // Observed live confirms it exists, so the dash goes solid — the same rule a
  // proposed container follows once it is observed deployed.
  const confirmed = phase === 'verified' || phase === 'drift';
  return (
    <div style={{ position: 'relative', width: NODE_W }}>
      <C4NodeCard
        node={confirmed ? { ...node, state: 'accepted' } : node}
        selected={selected}
        onClick={onClick}
      />
      {phase !== 'authored' && <ResourceBadge phase={phase} descriptor={descriptor} />}
    </div>
  );
}

// --- the panel -------------------------------------------------------------

function SectionTitle({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <div
      style={{
        fontSize: 10,
        letterSpacing: '0.08em',
        textTransform: 'uppercase',
        color: theme.colors.textTertiary,
        margin: '18px 0 7px',
      }}
    >
      {children}
    </div>
  );
}

const ITEM_NOTE: Record<ItemStatus, string | null> = {
  match: null,
  unchecked: null,
  'missing-live': 'declared, not live',
  undeclared: 'live, not in the model',
};

function FactItem({ value, status }: { value: string; status: ItemStatus }) {
  const { theme } = useTheme();
  const off = status === 'missing-live' || status === 'undeclared';
  const color = off ? theme.colors.warning : status === 'match' ? theme.colors.success : theme.colors.textTertiary;
  const Icon: LucideIcon = off ? TriangleAlert : status === 'match' ? Check : CircleDashed;
  const note = ITEM_NOTE[status];
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '4px 8px',
        borderRadius: 4,
        background: off ? `color-mix(in srgb, ${theme.colors.warning} 12%, transparent)` : 'transparent',
      }}
    >
      <Icon size={12} strokeWidth={2.5} color={color} style={{ flexShrink: 0 }} />
      <span
        style={{
          fontFamily: theme.fonts.monospace,
          fontSize: 12,
          color: theme.colors.text,
          overflowWrap: 'anywhere',
          textDecoration: status === 'missing-live' ? 'line-through' : 'none',
          textDecorationColor: theme.colors.textTertiary,
        }}
      >
        {value}
      </span>
      {note && (
        <span style={{ marginLeft: 'auto', fontSize: 10, color: theme.colors.warning, whiteSpace: 'nowrap' }}>
          {note}
        </span>
      )}
    </div>
  );
}

function PanelButton({
  children,
  Icon,
  onClick,
}: {
  children: React.ReactNode;
  Icon: LucideIcon;
  onClick: () => void;
}) {
  const { theme } = useTheme();
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '5px 9px',
        borderRadius: 4,
        border: `1px solid ${theme.colors.border}`,
        background: theme.colors.backgroundTertiary,
        color: theme.colors.textSecondary,
        fontFamily: theme.fonts.monospace,
        fontSize: 11,
        cursor: 'pointer',
      }}
    >
      <Icon size={12} strokeWidth={2.25} />
      {children}
    </button>
  );
}

function ResourcePanel({
  resource,
  phase,
  description,
  usedBy,
  onAction,
  onClose,
}: {
  resource: MockResource;
  phase: Phase;
  description: string;
  /** Elements in this diagram or model that talk to the resource. */
  usedBy: Array<{ label: string; how: string }>;
  onAction: (what: string) => void;
  onClose?: () => void;
}) {
  const { theme } = useTheme();
  const descriptor = DESCRIPTORS[resource.descriptorKey]!;
  const observation = OBSERVATIONS[phase];
  const tone = phaseTone(phase, descriptor, theme);
  const drift = driftCount(resource, observation);
  const found = phase === 'verified' || phase === 'drift';

  const statusLine =
    phase === 'verified'
      ? `${descriptor.liveWord} · every declared fact matches`
      : phase === 'drift'
        ? `${descriptor.liveWord}, but ${drift} fact${drift === 1 ? '' : 's'} differ from the model`
        : phase === 'not-found'
          ? `No ${descriptor.noun} named ${resource.name} was found`
          : `Declared in ${resource.source?.file ?? 'the model'} · live state not checked`;

  return (
    <aside
      style={{
        width: 380,
        flexShrink: 0,
        height: '100%',
        boxSizing: 'border-box',
        overflowY: 'auto',
        padding: '16px 18px 24px',
        background: theme.colors.backgroundSecondary,
        borderLeft: `1px solid ${theme.colors.border}`,
        fontFamily: theme.fonts.monospace,
        color: theme.colors.text,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11 }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 36,
            height: 36,
            borderRadius: 6,
            flexShrink: 0,
            background: theme.colors.backgroundTertiary,
            color: theme.colors.textSecondary,
          }}
        >
          <Mark descriptor={descriptor} size={22} />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{resource.name}</div>
          <div style={{ fontSize: 11, color: theme.colors.textTertiary, marginTop: 2 }}>
            {descriptor.noun} · external system
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            style={{
              border: 'none',
              background: 'transparent',
              color: theme.colors.textTertiary,
              cursor: 'pointer',
              padding: 2,
            }}
          >
            <X size={15} />
          </button>
        )}
      </div>

      <p style={{ fontSize: 12, lineHeight: 1.5, color: theme.colors.textSecondary, margin: '12px 0 0' }}>
        {description}
      </p>

      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 9,
          marginTop: 14,
          padding: '9px 10px',
          borderRadius: 5,
          border: `1px ${phase === 'declared' ? 'dashed' : 'solid'} ${tone.color}`,
          background: `color-mix(in srgb, ${tone.color} 10%, transparent)`,
        }}
      >
        <tone.Icon size={14} strokeWidth={2.5} color={tone.color} style={{ flexShrink: 0, marginTop: 1 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, lineHeight: 1.4 }}>{statusLine}</div>
          <div style={{ fontSize: 10, color: theme.colors.textTertiary, marginTop: 3 }}>
            {observation ? `Checked ${observation.checkedAgo} · github-api` : 'Connect GitHub to check it'}
          </div>
        </div>
        <PanelButton
          Icon={RefreshCw}
          onClick={() => onAction(observation ? 'check now' : 'connect github')}
        >
          {observation ? 'Check' : 'Connect'}
        </PanelButton>
      </div>

      <SectionTitle>Identity</SectionTitle>
      <div style={{ fontSize: 12, color: theme.colors.textSecondary, overflowWrap: 'anywhere' }}>
        {resource.resourceKey}
      </div>
      {resource.source && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <span style={{ fontSize: 11, color: theme.colors.textTertiary }}>declared in</span>
          <PanelButton Icon={FileCode} onClick={() => onAction(`open file ${resource.source!.file}`)}>
            {resource.source.file}
            <span style={{ color: theme.colors.textTertiary }}>{resource.source.pointer}</span>
          </PanelButton>
        </div>
      )}

      {phase !== 'not-found' &&
        descriptor.facts.map((fact) => {
          const rows = compareFact(resource.declared[fact.key] ?? [], observation?.observed[fact.key]);
          if (rows.length === 0) return null;
          return (
            <React.Fragment key={fact.key}>
              <SectionTitle>{fact.label}</SectionTitle>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, margin: '0 -8px' }}>
                {rows.map((row) => (
                  <FactItem key={`${row.status}:${row.value}`} value={row.value} status={row.status} />
                ))}
              </div>
            </React.Fragment>
          );
        })}

      {found &&
        observation?.extras.map((extra) => (
          <React.Fragment key={extra.label}>
            <SectionTitle>{extra.label} · observed only</SectionTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {extra.values.map((value) => (
                <span key={value} style={{ fontSize: 12, color: theme.colors.textSecondary }}>
                  {value}
                </span>
              ))}
            </div>
          </React.Fragment>
        ))}

      <SectionTitle>Used by</SectionTitle>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {usedBy.map((row) => (
          <div key={row.label} style={{ display: 'flex', gap: 8, fontSize: 12 }}>
            <span style={{ color: theme.colors.textSecondary }}>{row.label}</span>
            <span style={{ color: theme.colors.textTertiary }}>{row.how}</span>
          </div>
        ))}
      </div>

      <SectionTitle>Open</SectionTitle>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {descriptor.links(resource.name)
          // A link to live state for something we could not find goes nowhere.
          .filter((link) => !link.live || found)
          .map((link) => (
            <PanelButton key={link.label} Icon={ExternalLink} onClick={() => onAction(`open ${link.url}`)}>
              {link.label}
            </PanelButton>
          ))}
      </div>
    </aside>
  );
}

// --- story chrome ----------------------------------------------------------

function Page({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <div
      style={{
        minHeight: '100vh',
        boxSizing: 'border-box',
        padding: 28,
        background: theme.colors.background,
        color: theme.colors.text,
        fontFamily: theme.fonts.monospace,
      }}
    >
      {children}
    </div>
  );
}

function Heading({ title, note }: { title: string; note: string }) {
  const { theme } = useTheme();
  return (
    <div style={{ maxWidth: 760, marginBottom: 14 }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 15, fontFamily: theme.fonts.heading }}>{title}</h2>
      <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: theme.colors.textTertiary }}>{note}</p>
    </div>
  );
}

function Caption({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <span style={{ display: 'block', width: NODE_W, marginTop: 6, fontSize: 10, lineHeight: 1.45, color: theme.colors.textTertiary }}>
      {children}
    </span>
  );
}

/** Says what a button would have asked the host to do. */
function ActionLog({ action }: { action: string | null }) {
  const { theme } = useTheme();
  return (
    <div
      style={{
        position: 'fixed',
        // Clear of the graph's zoom controls, which sit bottom-left.
        left: 64,
        bottom: 14,
        padding: '5px 9px',
        borderRadius: 4,
        fontFamily: theme.fonts.monospace,
        fontSize: 11,
        background: theme.colors.backgroundTertiary,
        color: theme.colors.textTertiary,
        zIndex: 10,
      }}
    >
      host asked to: {action ?? '—'}
    </div>
  );
}

const GITHUB_NODE = externalNode({
  id: 'external:github-app',
  label: 'acme-review-bot',
  description: 'Reviews pull requests and posts check runs.',
});

const GITHUB_DESCRIPTION =
  'Our registration on GitHub. It delivers repository events to the Review API and lets it comment and post check runs as a bot.';

const USED_BY = [
  { label: 'Review API', how: 'receives webhooks · calls REST' },
  { label: 'Maintainer', how: 'installs it on repositories' },
];

// --- 1. the card in every state -------------------------------------------

const CARD_STATES: Array<{ phase: Phase; caption: string }> = [
  { phase: 'authored', caption: 'Today. A dashed box with a label; nothing to check and nothing to open.' },
  { phase: 'declared', caption: 'Anchored to github:app:acme-review-bot, read from app.yml. Not checked yet.' },
  { phase: 'verified', caption: 'Found live and every declared fact matches. The dashed border goes solid.' },
  { phase: 'drift', caption: 'Found live, but permissions or events differ from what the model declares.' },
  { phase: 'not-found', caption: 'Looked for and absent. Stays a hypothesis.' },
];

export const CardStates: Story = {
  render: () => (
    <Page>
      <Heading
        title="A GitHub App on a C4 card"
        note="The same external system in each state it can be in. The pill sits in the footer slot a container's deployment badge uses and reads the same way: dashed while it is only a declaration, solid once something was observed."
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, marginBottom: 34 }}>
        {CARD_STATES.map(({ phase, caption }) => (
          <div key={phase}>
            <ResourceCard node={GITHUB_NODE} phase={phase} descriptor={DESCRIPTORS['github:app']!} />
            <Caption>
              <strong style={{ fontWeight: 600 }}>{phase}</strong> — {caption}
            </Caption>
          </div>
        ))}
      </div>

      <Heading
        title="Other providers, same card"
        note="Nothing above is specific to GitHub: each is one registry entry naming its facts, its links and its word for “observed live”. A provider whose official mark we do not hold is named in text."
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
        <div>
          <ResourceCard
            node={externalNode({
              id: 'external:stripe-hook',
              label: 'Payments webhook',
              technology: 'Stripe webhook endpoint',
              description: 'Sends payment and refund events.',
            })}
            phase="verified"
            descriptor={DESCRIPTORS['stripe:webhook_endpoint']!}
          />
          <Caption>stripe:webhook_endpoint:we_1Q…</Caption>
        </div>
        <div>
          <ResourceCard
            node={externalNode({
              id: 'external:slack-app',
              label: 'Deploy notifier',
              technology: 'Slack app',
              description: 'Posts deploy results to #releases.',
            })}
            phase="drift"
            descriptor={DESCRIPTORS['slack:app']!}
          />
          <Caption>slack:app:A07DEPLOY</Caption>
        </div>
      </div>
    </Page>
  ),
};

// --- 2. the panel in every state ------------------------------------------

const PANEL_PHASES: Phase[] = ['declared', 'verified', 'drift', 'not-found'];

function PanelStatesDemo() {
  const { theme } = useTheme();
  const [action, setAction] = useState<string | null>(null);
  return (
    <Page>
      <Heading
        title="What a click shows"
        note="Declared facts come from the file that names the App; observed facts come from a live check. They are compared row by row, so drift is a specific line, not a status word."
      />
      <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', overflowX: 'auto', paddingBottom: 40 }}>
        {PANEL_PHASES.map((phase) => (
          <div key={phase} style={{ flexShrink: 0 }}>
            <div style={{ fontSize: 11, color: theme.colors.textTertiary, marginBottom: 6 }}>{phase}</div>
            <div style={{ height: 660, border: `1px solid ${theme.colors.border}`, borderLeft: 'none' }}>
              <ResourcePanel
                resource={GITHUB_APP}
                phase={phase}
                description={GITHUB_DESCRIPTION}
                usedBy={USED_BY}
                onAction={setAction}
              />
            </div>
          </div>
        ))}
      </div>
      <ActionLog action={action} />
    </Page>
  );
}

export const PanelStates: Story = { render: () => <PanelStatesDemo /> };

// --- 3. click-through on a small diagram -----------------------------------

const PERSON: C4Element = {
  kind: 'person',
  id: 'person:maintainer',
  label: 'Maintainer',
  description: 'Installs the App on repositories.',
  state: 'accepted',
};

const REVIEW_API: C4Element = {
  kind: 'container',
  id: 'container:review-api',
  label: 'Review API',
  containerKind: 'application',
  technology: 'Cloudflare Worker',
  description: 'Receives webhooks and writes reviews.',
  state: 'proposed',
  deployment: {
    resourceKey: 'cloudflare:worker:review-api',
    provider: 'cloudflare',
    resourceType: 'worker',
    name: 'review-api',
    source: { tool: 'wrangler', file: 'wrangler.jsonc', pointer: '' },
  },
};

const REVIEW_API_VIEW = resolveDeploymentView(REVIEW_API.kind === 'container' ? REVIEW_API.deployment! : (undefined as never), {
  resourceKey: 'cloudflare:worker:review-api',
  status: 'deployed',
  liveUrls: ['https://review.acme.dev'],
  consoleUrl: 'https://dash.cloudflare.com/acme/workers/services/view/review-api',
  observedAt: '2026-12-06T10:00:00.000Z',
  source: 'cloudflare-api',
});

function Connector({
  rows,
}: {
  rows: Array<{ label: string; direction: 'right' | 'left'; verified?: string }>;
}) {
  const { theme } = useTheme();
  const line = theme.colors.textTertiary ?? '#999';
  return (
    <div style={{ width: 120, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 16 }}>
      {rows.map((row) => (
        <div key={row.label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
          <span
            title={row.verified}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 10,
              padding: '2px 6px',
              borderRadius: 3,
              color: row.verified ? theme.colors.success : theme.colors.textSecondary,
              border: `1px solid ${row.verified ? theme.colors.success : theme.colors.border}`,
              background: theme.colors.backgroundSecondary,
            }}
          >
            {row.verified && <Check size={10} strokeWidth={3} />}
            {row.label}
          </span>
          <svg width="104" height="10" viewBox="0 0 104 10" aria-hidden>
            <line x1="4" y1="5" x2="100" y2="5" stroke={line} strokeWidth="1.5" />
            {row.direction === 'right' ? (
              <path d="M93 1 L100 5 L93 9" fill="none" stroke={line} strokeWidth="1.5" />
            ) : (
              <path d="M11 1 L4 5 L11 9" fill="none" stroke={line} strokeWidth="1.5" />
            )}
          </svg>
        </div>
      ))}
    </div>
  );
}

function ClickThroughDemo() {
  const { theme } = useTheme();
  const [phase, setPhase] = useState<Phase>('drift');
  const [open, setOpen] = useState(true);
  const [action, setAction] = useState<string | null>(null);
  const edgeVerified = phase === 'verified' || phase === 'drift';

  return (
    <div style={{ display: 'flex', height: '100vh', background: theme.colors.background }}>
      <div style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: 28, fontFamily: theme.fonts.monospace, color: theme.colors.text }}>
        <Heading
          title="Click the GitHub App"
          note="The panel opens beside the diagram. Once both ends are observed, the webhook edge can be checked too: the App's live webhook URL is the Worker's live URL."
        />
        <div style={{ display: 'flex', gap: 6, marginBottom: 30 }}>
          {PANEL_PHASES.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPhase(p)}
              style={{
                padding: '4px 9px',
                borderRadius: 4,
                fontFamily: theme.fonts.monospace,
                fontSize: 11,
                cursor: 'pointer',
                border: `1px solid ${p === phase ? theme.colors.primary : theme.colors.border}`,
                background: p === phase ? `color-mix(in srgb, ${theme.colors.primary} 18%, transparent)` : 'transparent',
                color: p === phase ? theme.colors.text : theme.colors.textTertiary,
              }}
            >
              {p}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'stretch', width: 'max-content' }}>
          <C4NodeCard node={PERSON} />
          <Connector rows={[{ label: 'installs', direction: 'right' }]} />
          <ResourceCard
            node={GITHUB_NODE}
            phase={phase}
            descriptor={DESCRIPTORS['github:app']!}
            selected={open}
            onClick={() => setOpen(true)}
          />
          <Connector
            rows={[
              {
                label: 'webhooks',
                direction: 'right',
                verified: edgeVerified ? 'Webhook URL matches the Worker’s live URL' : undefined,
              },
              { label: 'REST', direction: 'left' },
            ]}
          />
          <C4NodeCard
            node={REVIEW_API}
            deploymentView={REVIEW_API_VIEW}
            onOpenDeployment={(kind, url) => setAction(`open ${kind} ${url}`)}
          />
        </div>
      </div>
      {open && (
        <ResourcePanel
          resource={GITHUB_APP}
          phase={phase}
          description={GITHUB_DESCRIPTION}
          usedBy={USED_BY}
          onAction={setAction}
          onClose={() => setOpen(false)}
        />
      )}
      <ActionLog action={action} />
    </div>
  );
}

export const ClickThrough: Story = { render: () => <ClickThroughDemo /> };

// --- 4. the same resource from a subsystem model ---------------------------

const PURL = 'pkg:github/acme/review-api';

const MODEL_COMPONENTS: SubsystemComponent[] = [
  {
    alias: 'github-app',
    name: 'acme-review-bot',
    construct: 'external',
    role: 'service',
    file: '',
    purl: 'external',
    purpose: 'GitHub App — delivers repository events, accepts reviews and check runs',
    declaration: {
      kind: 'external',
      label: 'acme-review-bot',
      // Real API as of core 0.54: the node draws the mark, the kind and the
      // open button from this alone.
      resource: {
        resourceKey: 'github:app:acme-review-bot',
        provider: 'github',
        resourceType: 'app',
        name: 'acme-review-bot',
      },
      attributes: [
        { key: 'resource', value: 'github:app:acme-review-bot' },
        { key: 'declared in', value: 'app.yml' },
      ],
    },
  } as SubsystemComponent,
  {
    alias: 'webhook',
    name: 'handleGithubWebhook',
    construct: 'function',
    role: 'entry',
    file: 'src/webhooks/github.ts',
    purl: PURL,
    symbol: 'handleGithubWebhook',
    process: 'review-api/worker',
    purpose: 'verifies the signature and routes the event',
    layer: 1,
  },
  {
    alias: 'reviewer',
    name: 'reviewPullRequest',
    construct: 'function',
    file: 'src/review/reviewPullRequest.ts',
    purl: PURL,
    symbol: 'reviewPullRequest',
    process: 'review-api/worker',
    purpose: 'builds the review for one pull request',
    layer: 2,
  },
  {
    alias: 'tokens',
    name: 'installationTokens',
    construct: 'store',
    file: 'src/github/tokens.ts',
    purl: PURL,
    symbol: 'installationTokens',
    process: 'review-api/worker',
    purpose: 'cached installation access tokens',
    layer: 2,
  },
  {
    alias: 'client',
    name: 'GithubClient',
    construct: 'class',
    file: 'src/github/client.ts',
    purl: PURL,
    symbol: 'GithubClient',
    process: 'review-api/worker',
    purpose: 'exchanges the App JWT for a token and calls the REST API',
    layer: 3,
  },
];

const MODEL_TRAILS = graphSpecFromSteps([
  ['github-app', 'webhook', 'feeds'],
  ['webhook', 'reviewer', 'calls'],
  ['reviewer', 'client', 'calls'],
  ['client', 'tokens', 'reads'],
  ['client', 'github-app', 'calls'],
]).trails;

function SubsystemModelDemo() {
  const [selected, setSelected] = useState<string | null>('github-app');
  const [action, setAction] = useState<string | null>(null);
  return (
    <div style={{ display: 'flex', width: '100%', height: '100vh' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <SubsystemComponentGraph
          title="Review API — GitHub App integration"
          description="The same App as an `external` in a subsystem model. Its code side is ordinary constructs; select the external to open the resource panel."
          hideSidebar
          components={MODEL_COMPONENTS}
          trails={MODEL_TRAILS}
          onSelect={setSelected}
          onOpenExternal={(request) => setAction(`open ${request.url}`)}
        />
      </div>
      {selected === 'github-app' && (
        <ResourcePanel
          resource={GITHUB_APP}
          phase="drift"
          description={GITHUB_DESCRIPTION}
          usedBy={[
            { label: 'handleGithubWebhook', how: 'fed by webhooks' },
            { label: 'GithubClient', how: 'calls REST' },
          ]}
          onAction={setAction}
          onClose={() => setSelected(null)}
        />
      )}
      <ActionLog action={action} />
    </div>
  );
}

export const SubsystemModel: Story = { render: () => <SubsystemModelDemo /> };

// --- 5. the node on a subsystem diagram ------------------------------------
//
// The component node already has a slot for each thing a resource adds, so
// nothing new is invented here:
//
//   primary row   — a framework stereotype already swaps the construct glyph
//                   for a brand mark; a resource does the same with its
//                   provider's mark and names its kind ("GITHUB APP").
//                   Unchecked, the mark is dimmed; found live, it is full
//                   and an open button follows the kind — it goes straight
//                   to the resource at its provider. No state badge.
//   badge row     — unchanged: the role badge only.
//   issue marker  — what is wrong with it is an issue, not a badge. Each
//                   drift line, and "not found", rides the marker a
//                   diagnostics finding already uses and lists in Issues.
//
// `ResourceNode` redraws the node with those slots filled, because the real
// one cannot be handed a mark or a badge yet. Its metrics are the real node's.

const EXTERNAL_COMPONENT: SubsystemComponent = {
  alias: 'github-app',
  name: 'acme-review-bot',
  construct: 'external',
  role: 'service',
  file: '',
  purl: 'external',
};

function realNodeProps(
  component: SubsystemComponent,
  width: number,
): NodeProps<Node<SubsystemGraphNodeData, 'subsystem-component'>> {
  return {
    data: { component },
    selected: false,
    width,
    height: componentNodeHeight(component, width),
  } as unknown as NodeProps<Node<SubsystemGraphNodeData, 'subsystem-component'>>;
}

const RESOURCE_NODE_W = 250;

function ResourceNode({
  component,
  phase,
  descriptor,
  issueCount,
  selected,
  onClick,
  onOpenLink,
}: {
  /** Leaves the diagram for the resource's page at its provider. */
  onOpenLink?: (url: string) => void;
  component: SubsystemComponent;
  phase: Exclude<Phase, 'authored'>;
  descriptor: ResourceDescriptor;
  /** Drift lines, shown on the node's issue marker. */
  issueCount?: number;
  selected?: boolean;
  onClick?: () => void;
}) {
  const { theme, mode } = useTheme();
  const color = componentColor(component, resolvePierreSyntaxThemeName(mode));
  const nodeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  // No state badge. Found live reads from the mark and a tick; anything wrong
  // is an issue on the marker.
  const live = phase === 'verified' || phase === 'drift';
  const openLink = descriptor.links(component.name)[0];
  const roleColor = rightBadgeColor(component);
  const RoleIcon = component.role ? ROLE_ICON[component.role] : undefined;
  const markerColor = phase === 'not-found' ? theme.colors.error : theme.colors.warning;
  const showMarker = phase === 'drift' || phase === 'not-found';
  const badge: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    gap: 5,
    height: SECONDARY_BADGE_HEIGHT,
    padding: '0 8px',
    fontFamily: theme.fonts.monospace,
    fontSize: theme.fontSizes[1],
    fontWeight: 700,
    letterSpacing: 0.5,
    lineHeight: '17px',
    textTransform: 'uppercase',
    whiteSpace: 'nowrap',
    border: '1px solid currentColor',
    borderRadius: 0,
  };
  return (
    <div
      onClick={onClick}
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        boxSizing: 'border-box',
        width: RESOURCE_NODE_W,
        gap: 8,
        padding: '14px 16px 14px',
        borderRadius: 0,
        background: nodeBg,
        borderWidth: selected ? 4 : 2,
        borderStyle: 'solid',
        borderColor: color,
        boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
        cursor: onClick ? 'pointer' : 'default',
        fontFamily: theme.fonts.body,
      }}
    >
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, height: 24, color, lineHeight: 1 }}>
        {descriptor.svg ? <Mark descriptor={descriptor} size={22} dim={!live} /> : null}
        <span
          style={{
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[1],
            fontWeight: 600,
            letterSpacing: 0.25,
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
          }}
        >
          {descriptor.noun}
        </span>
        {live && openLink ? (
          <button
            type="button"
            title={`Open ${openLink.label} at ${descriptor.providerName}`}
            aria-label={`Open ${openLink.label}`}
            onClick={(event) => {
              // The node's own click opens the panel; this one leaves the diagram.
              event.stopPropagation();
              onOpenLink?.(openLink.url);
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 22,
              height: 22,
              marginLeft: 1,
              padding: 0,
              cursor: 'pointer',
              color: 'inherit',
              background: `color-mix(in srgb, ${color} 14%, transparent)`,
              border: `1px solid color-mix(in srgb, ${color} 45%, transparent)`,
              borderRadius: 4,
            }}
          >
            <ExternalLink size={13} strokeWidth={2.25} aria-hidden />
          </button>
        ) : null}
      </div>
      <div style={{ fontSize: theme.fontSizes[2], fontWeight: 600, color: theme.colors.text, lineHeight: 1.2, textAlign: 'center' }}>
        {component.name}
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 6 }}>
        {RoleIcon && roleColor && (
          <span style={{ ...badge, color: roleColor }}>
            <RoleIcon size={14} strokeWidth={2} aria-hidden />
            <span>{component.role}</span>
          </span>
        )}
      </div>
      {showMarker && (
        <div
          title={phase === 'drift' ? `${issueCount} issues` : '1 issue'}
          style={{
            position: 'absolute',
            bottom: -8,
            right: -8,
            zIndex: 2,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            minWidth: 26,
            height: 26,
            boxSizing: 'border-box',
            padding: (issueCount ?? 0) > 1 ? '0 5px' : 0,
            border: `2px solid ${markerColor}`,
            borderRadius: 5,
            background: nodeBg,
            color: markerColor,
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[1],
            fontWeight: 700,
            lineHeight: 1.1,
          }}
        >
          <TriangleAlert size={14} strokeWidth={2} aria-hidden />
          {(issueCount ?? 0) > 1 ? <span>{issueCount}</span> : null}
        </div>
      )}
    </div>
  );
}

const NODE_STATES: Array<{ phase: Exclude<Phase, 'authored'>; caption: string }> = [
  { phase: 'declared', caption: 'Anchored, not checked. The mark is dimmed and there is nothing to open yet.' },
  { phase: 'verified', caption: 'Found live, every declared fact matches. Full mark, and a button that opens it on GitHub.' },
  { phase: 'drift', caption: 'Found live, so it keeps the open button. The 2 facts that differ are 2 issues on the marker.' },
  { phase: 'not-found', caption: 'Looked for and absent: dimmed mark, nothing to open, one error issue on the marker.' },
];

interface ResourceIssue {
  severity: 'warning' | 'error';
  title: string;
  detail: string;
}

/** One issue per drift line, or a single error when the resource is absent. */
function resourceIssues(
  resource: MockResource,
  descriptor: ResourceDescriptor,
  phase: Phase,
): ResourceIssue[] {
  const where = resource.source ? `${resource.source.file} ${resource.source.pointer}` : 'the model';
  if (phase === 'not-found') {
    return [
      {
        severity: 'error',
        title: `${descriptor.noun} “${resource.name}” was not found`,
        detail: `Declared in ${where}, but the provider has no ${descriptor.noun} by that name.`,
      },
    ];
  }
  const observation = OBSERVATIONS[phase];
  if (phase !== 'drift' || !observation) return [];
  return descriptor.facts.flatMap((fact) =>
    compareFact(resource.declared[fact.key] ?? [], observation.observed[fact.key])
      .filter((row) => row.status === 'missing-live' || row.status === 'undeclared')
      .map((row): ResourceIssue => ({
        severity: 'warning',
        title:
          row.status === 'undeclared'
            ? `${fact.label}: “${row.value}” is live but not declared`
            : `${fact.label}: “${row.value}” is declared but not live`,
        detail:
          row.status === 'undeclared'
            ? `Add it to ${where}, or remove it from the ${descriptor.noun}.`
            : `Remove it from ${where}, or turn it on for the ${descriptor.noun}.`,
      })),
  );
}

function IssuesList({ issues, name, onOpen }: { issues: ResourceIssue[]; name: string; onOpen: () => void }) {
  const { theme } = useTheme();
  return (
    <div style={{ width: 640, border: `1px solid ${theme.colors.border}`, borderRadius: 6, overflow: 'hidden' }}>
      <div
        style={{
          padding: '8px 12px',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: 0.5,
          textTransform: 'uppercase',
          color: theme.colors.textSecondary,
          background: theme.colors.backgroundSecondary ?? theme.colors.background,
          borderBottom: issues.length ? `1px solid ${theme.colors.border}` : 'none',
        }}
      >
        Issues · {issues.length}
      </div>
      {issues.length === 0 && (
        <div style={{ padding: '10px 12px', fontSize: 12, color: theme.colors.textTertiary }}>
          No issues for {name}.
        </div>
      )}
      {issues.map((issue, index) => {
        const color = issue.severity === 'error' ? theme.colors.error : theme.colors.warning;
        return (
          <button
            key={issue.title}
            type="button"
            onClick={onOpen}
            style={{
              display: 'flex',
              gap: 10,
              width: '100%',
              padding: '10px 12px',
              textAlign: 'left',
              cursor: 'pointer',
              background: 'transparent',
              border: 'none',
              borderTop: index ? `1px solid ${theme.colors.border}` : 'none',
              fontFamily: theme.fonts.body,
              color: theme.colors.text,
            }}
          >
            <TriangleAlert size={15} strokeWidth={2} color={color} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden />
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 600, lineHeight: 1.35 }}>{issue.title}</span>
              <span style={{ display: 'block', marginTop: 2, fontSize: 12, lineHeight: 1.4, color: theme.colors.textSecondary }}>
                {name} · {issue.detail}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function NodeCaption({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <span style={{ display: 'block', width: RESOURCE_NODE_W, marginTop: 14, fontSize: 10, lineHeight: 1.45, color: theme.colors.textTertiary }}>
      {children}
    </span>
  );
}

const WEBHOOK_COMPONENT = MODEL_COMPONENTS.find((c) => c.alias === 'webhook')!;
const CLIENT_COMPONENT = MODEL_COMPONENTS.find((c) => c.alias === 'client')!;

function SubsystemNodeDemo() {
  const { theme } = useTheme();
  const [phase, setPhase] = useState<Exclude<Phase, 'authored'>>('drift');
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<string | null>(null);
  const descriptor = DESCRIPTORS['github:app']!;
  const drift = driftCount(GITHUB_APP, OBSERVATIONS.drift);
  const issues = resourceIssues(GITHUB_APP, descriptor, phase);

  return (
    <ReactFlowProvider>
      <div style={{ display: 'flex', height: '100vh', background: theme.colors.background }}>
        <div style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: 28, fontFamily: theme.fonts.monospace, color: theme.colors.text }}>
          <Heading
            title="An external with a resource, on a subsystem diagram"
            note="The node keeps its construct — square corners, the external colour, its role. The resource fills three slots the node already has: the provider's mark and kind on the top row, an open button once it is found live, and anything wrong with it as issues on the marker. No new badge."
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 26, alignItems: 'flex-start', marginBottom: 44 }}>
            <div>
              <SubsystemComponentNode {...realNodeProps(EXTERNAL_COMPONENT, 230)} />
              <NodeCaption>
                <strong style={{ fontWeight: 600 }}>today</strong> — the real node. It says “external” and “service”, and nothing about what it is.
              </NodeCaption>
            </div>
            {NODE_STATES.map(({ phase: p, caption }) => (
              <div key={p}>
                <ResourceNode
                  component={EXTERNAL_COMPONENT}
                  phase={p}
                  descriptor={descriptor}
                  issueCount={p === 'drift' ? drift : undefined}
                  onOpenLink={(url) => setAction(`open ${url}`)}
                />
                <NodeCaption>
                  <strong style={{ fontWeight: 600 }}>{p}</strong> — {caption}
                </NodeCaption>
              </div>
            ))}
          </div>

          <Heading
            title="Beside the code that talks to it"
            note="The handler and the client are the real node. Click the App to open the same panel the C4 card opens; click its open button to go straight to GitHub."
          />
          <div style={{ display: 'flex', gap: 6, marginBottom: 26 }}>
            {NODE_STATES.map(({ phase: p }) => (
              <button
                key={p}
                type="button"
                onClick={() => setPhase(p)}
                style={{
                  padding: '4px 9px',
                  borderRadius: 4,
                  fontFamily: theme.fonts.monospace,
                  fontSize: 11,
                  cursor: 'pointer',
                  border: `1px solid ${p === phase ? theme.colors.primary : theme.colors.border}`,
                  background: p === phase ? `color-mix(in srgb, ${theme.colors.primary} 18%, transparent)` : 'transparent',
                  color: p === phase ? theme.colors.text : theme.colors.textTertiary,
                }}
              >
                {p}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', width: 'max-content', paddingBottom: 44 }}>
            <SubsystemComponentNode {...realNodeProps(WEBHOOK_COMPONENT, 240)} />
            <Connector rows={[{ label: 'feeds', direction: 'left' }]} />
            <ResourceNode
              component={EXTERNAL_COMPONENT}
              phase={phase}
              descriptor={descriptor}
              issueCount={phase === 'drift' ? drift : undefined}
              onOpenLink={(url) => setAction(`open ${url}`)}
              selected={open}
              onClick={() => setOpen(true)}
            />
            <Connector rows={[{ label: 'calls', direction: 'left' }]} />
            <SubsystemComponentNode {...realNodeProps(CLIENT_COMPONENT, 200)} />
          </div>

          <Heading
            title="What the marker counts"
            note="The same rows the Issues list would hold for this model. Each one opens the App's panel, where the differing line is marked."
          />
          <div style={{ paddingBottom: 50 }}>
            <IssuesList issues={issues} name={GITHUB_APP.name} onOpen={() => setOpen(true)} />
          </div>
        </div>
        {open && (
          <ResourcePanel
            resource={GITHUB_APP}
            phase={phase}
            description={GITHUB_DESCRIPTION}
            usedBy={[
              { label: 'handleGithubWebhook', how: 'fed by webhooks' },
              { label: 'GithubClient', how: 'calls REST' },
            ]}
            onAction={setAction}
            onClose={() => setOpen(false)}
          />
        )}
        <ActionLog action={action} />
      </div>
    </ReactFlowProvider>
  );
}

export const SubsystemNode: Story = { render: () => <SubsystemNodeDemo /> };
