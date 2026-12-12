import React, { useState } from 'react';
import '@xyflow/react/dist/style.css';
import type { Meta, StoryObj } from '@storybook/react';
import { ThemeProvider, defaultEditorTheme, useTheme } from '@principal-ade/industry-theme';
import { Check, CircleDashed, Database, ExternalLink, FileCode, FileKey, Hash, KeyRound, Signature, TriangleAlert, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ReactFlowProvider, type Node, type NodeProps } from '@xyflow/react';
import { SubsystemComponentGraph } from '../../../subsystem/SubsystemComponentGraph';
import { SubsystemComponentNode } from '../../../subsystem/nodes';
import { componentNodeHeight, edgeColor } from '../../../subsystem/model';
import type { SubsystemComponent, SubsystemGraphNodeData } from '../../../subsystem/model';
import { EDGE_LABEL_FONT_SIZE, EDGE_LABEL_HEIGHT, EDGE_LABEL_WIDTH } from '../../../utils/edgeLabel';
import { graphSpecFromSteps } from './fixtures';

// ---------------------------------------------------------------------------
// PROPOSAL MOCK — nothing here is production API.
//
// A path between two components can need a credential: the client signs with
// the App's private key, the webhook handler checks a signing secret. The
// model would name what the path needs — never the value — so a reader can
// see it, and a check can say whether the code reads it and whether it is set
// where the code runs.
//
// The nodes and the graph are real. The chip's key, the panel and every fact
// in it are local to this file and invented, to decide what is worth showing.
// ---------------------------------------------------------------------------

const meta = {
  title: 'Canvases/Subsystem/Proposals/PathCredentials',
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

type CredentialKind = 'api-key' | 'webhook-secret' | 'private-key' | 'connection-string' | 'identifier';

const KIND_LABEL: Record<CredentialKind, string> = {
  'api-key': 'API key',
  'webhook-secret': 'signing secret',
  'private-key': 'private key',
  'connection-string': 'connection string',
  identifier: 'identifier · not secret',
};

/** One icon per kind. Used on every card and issue row; on the chip only in the per-kind variant. */
const KIND_ICON: Record<CredentialKind, LucideIcon> = {
  'api-key': KeyRound,
  'webhook-secret': Signature,
  'private-key': FileKey,
  'connection-string': Database,
  identifier: Hash,
};

/** Kinds in a fixed order, so a mixed chip always reads the same way round. */
const KIND_ORDER: CredentialKind[] = ['private-key', 'api-key', 'webhook-secret', 'connection-string', 'identifier'];

const isSecret = (kind: CredentialKind) => kind !== 'identifier';

/**
 * How much is known.
 *   authored — named on the path, nothing checked
 *   checked  — the code reads it and it is set everywhere it runs
 *   problems — checked, and something is missing
 */
type Phase = 'authored' | 'checked' | 'problems';

type Status = 'ok' | 'bad' | 'unknown';

interface EnvFact {
  env: string;
  status: Status;
  /** When the provider says the value was last written. */
  changed?: string;
}

interface CredentialFacts {
  /** Where the code reads the name. `bad` = the path's code never reads it. */
  readAt: { status: Status; file?: string; line?: number; note?: string };
  /** Whether the name is listed in the repo's example env file. */
  example: { status: Status; file: string };
  /** Whether a value is set, per environment the holder runs in. */
  environments: EnvFact[];
}

interface MockCredential {
  /** The name code reads: `env.GITHUB_APP_PRIVATE_KEY`. */
  name: string;
  kind: CredentialKind;
  /** Authored: what the path uses it for. */
  purpose: string;
  /** Where a value is made or rotated. */
  issuedAt: { label: string; url: string };
  /** Other paths that need the same name. */
  alsoOn?: string[];
  facts: Record<Phase, CredentialFacts>;
}

interface MockPath {
  id: string;
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
  mechanism: 'calls' | 'feeds';
  /** The side that holds the credential — not always `from`. */
  heldBy: { label: string; platform: string; store: string };
  credentials: MockCredential[];
}

const UNKNOWN_ENVS: EnvFact[] = [
  { env: 'production', status: 'unknown' },
  { env: 'staging', status: 'unknown' },
];

function facts(
  file: string,
  line: number,
  over: { problems?: Partial<CredentialFacts>; changed?: string } = {},
): Record<Phase, CredentialFacts> {
  const checked: CredentialFacts = {
    readAt: { status: 'ok', file, line },
    example: { status: 'ok', file: '.dev.vars.example' },
    environments: [
      { env: 'production', status: 'ok', changed: over.changed },
      { env: 'staging', status: 'ok', changed: over.changed },
    ],
  };
  return {
    authored: {
      readAt: { status: 'unknown' },
      example: { status: 'unknown', file: '.dev.vars.example' },
      environments: UNKNOWN_ENVS,
    },
    checked,
    problems: { ...checked, ...over.problems },
  };
}

const HOLDER = { label: 'review-api', platform: 'Cloudflare Worker', store: 'Worker secret' };

const PATHS: MockPath[] = [
  {
    id: 'client->github-app',
    from: 'client',
    to: 'github-app',
    fromLabel: 'GithubClient',
    toLabel: 'acme-review-bot',
    mechanism: 'calls',
    heldBy: HOLDER,
    credentials: [
      {
        name: 'GITHUB_APP_PRIVATE_KEY',
        kind: 'private-key',
        purpose: 'Signs the App JWT that is exchanged for an installation token.',
        issuedAt: { label: 'App settings ·Private keys', url: 'https://github.com/organizations/acme/settings/apps/acme-review-bot' },
        facts: facts('src/github/client.ts', 42, {
          changed: '143 days ago',
          problems: {
            environments: [
              { env: 'production', status: 'ok', changed: '143 days ago' },
              { env: 'staging', status: 'bad' },
            ],
          },
        }),
      },
      {
        name: 'GITHUB_APP_ID',
        kind: 'identifier',
        purpose: 'Names the App in the JWT. Needed with the key, but not a secret.',
        issuedAt: { label: 'App settings ·About', url: 'https://github.com/organizations/acme/settings/apps/acme-review-bot' },
        facts: facts('src/github/client.ts', 38),
      },
    ],
  },
  {
    id: 'github-app->webhook',
    from: 'github-app',
    to: 'webhook',
    fromLabel: 'acme-review-bot',
    toLabel: 'handleGithubWebhook',
    mechanism: 'feeds',
    heldBy: HOLDER,
    credentials: [
      {
        name: 'GITHUB_WEBHOOK_SECRET',
        kind: 'webhook-secret',
        purpose: 'Checks the signature on every delivery before the event is routed.',
        issuedAt: { label: 'App settings ·Webhook', url: 'https://github.com/organizations/acme/settings/apps/acme-review-bot' },
        facts: facts('src/webhooks/github.ts', 17, { changed: '2 years ago' }),
      },
    ],
  },
  {
    id: 'reviewer->model-api',
    from: 'reviewer',
    to: 'model-api',
    fromLabel: 'reviewPullRequest',
    toLabel: 'model-api',
    mechanism: 'calls',
    heldBy: HOLDER,
    credentials: [
      {
        name: 'MODEL_API_KEY',
        kind: 'api-key',
        purpose: 'Authenticates the review request to the model provider.',
        issuedAt: { label: 'Provider console · API keys', url: 'https://console.example.com/keys' },
        alsoOn: ['summarizeDiff → model-api'],
        facts: facts('src/review/reviewPullRequest.ts', 61, {
          changed: '12 days ago',
          problems: {
            readAt: {
              status: 'bad',
              note: 'reviewPullRequest reads env.LLM_API_KEY, not this name',
            },
            example: { status: 'bad', file: '.dev.vars.example' },
          },
        }),
      },
    ],
  },
];

const PATH_BY_ID = new Map(PATHS.map((path) => [path.id, path]));

interface PathIssue {
  severity: 'error' | 'warning';
  title: string;
  detail: string;
  pathId: string;
  kind: CredentialKind;
}

/** What the Issues list would hold: one row per thing that is missing. */
function pathIssues(path: MockPath, phase: Phase): PathIssue[] {
  const where = `${path.fromLabel} → ${path.toLabel}`;
  const out: PathIssue[] = [];
  for (const credential of path.credentials) {
    const f = credential.facts[phase];
    if (f.readAt.status === 'bad') {
      out.push({
        severity: 'warning',
        title: `${credential.name} is not read on this path`,
        detail: `${where} · ${f.readAt.note ?? 'no read of this name at the call site'}`,
        pathId: path.id,
        kind: credential.kind,
      });
    }
    for (const env of f.environments) {
      if (env.status !== 'bad') continue;
      out.push({
        severity: 'error',
        title: `${credential.name} is not set in ${env.env}`,
        detail: `${where} · ${path.heldBy.label} (${path.heldBy.platform}) has no ${path.heldBy.store.toLowerCase()} by that name`,
        pathId: path.id,
        kind: credential.kind,
      });
    }
  }
  return out;
}

// --- the chip --------------------------------------------------------------

type Theme = ReturnType<typeof useTheme>['theme'];

function statusColor(status: Status, theme: Theme): string {
  if (status === 'ok') return theme.colors.success ?? '#3fb950';
  if (status === 'bad') return theme.colors.error ?? '#e5534b';
  return theme.colors.textTertiary ?? '#888';
}

/**
 * The real edge chip, redrawn with a key tab on its top-right corner, so the
 * verb stays centred. The tab takes the issue colour when a credential is
 * missing — one mark, not a key plus a badge.
 */
function PathChip({
  mechanism,
  credentials = 0,
  kinds,
  issues = 0,
  severity = 'error',
  selected,
  onClick,
}: {
  mechanism: string;
  /** How many secrets the path needs. Identifiers are not counted. */
  credentials?: number;
  /** Per-kind variant: draw one icon per kind in place of the key and count. */
  kinds?: CredentialKind[];
  issues?: number;
  severity?: 'error' | 'warning';
  selected?: boolean;
  onClick?: () => void;
}) {
  const { theme } = useTheme();
  const color = edgeColor({ mechanism } as Parameters<typeof edgeColor>[0]);
  const issueColor = severity === 'error' ? (theme.colors.error ?? '#e5534b') : (theme.colors.warning ?? '#d4a017');
  const surface = theme.colors.backgroundSecondary ?? theme.colors.background;
  return (
    <div
      onClick={onClick}
      title={credentials ? `Needs ${credentials} secret${credentials > 1 ? 's' : ''}` : undefined}
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        width: EDGE_LABEL_WIDTH,
        height: EDGE_LABEL_HEIGHT,
        boxSizing: 'border-box',
        padding: '7px 8px',
        borderRadius: 4,
        border: `${selected ? 1.5 : 0.5}px solid ${color}`,
        background: surface,
        cursor: onClick ? 'pointer' : 'default',
        flexShrink: 0,
      }}
    >
      <span style={{ fontSize: EDGE_LABEL_FONT_SIZE, lineHeight: 1, fontFamily: theme.fonts.monospace, fontWeight: 500, color }}>
        {mechanism}
      </span>
      {credentials > 0 && (() => {
        // One mark, pinned to the corner so the verb stays centred. It is the
        // edge's own colour when nothing is wrong, and the issue colour when
        // a credential is missing.
        const tab = issues > 0 ? issueColor : color;
        return (
          <span
            style={{
              position: 'absolute',
              right: -7,
              top: -8,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              minWidth: 18,
              boxSizing: 'border-box',
              padding: '2px 4px',
              borderRadius: 4,
              border: `${issues > 0 ? 1.5 : 0.5}px solid ${tab}`,
              background: surface,
            }}
          >
            {kinds ? (
              KIND_ORDER.filter((kind) => kinds.includes(kind)).map((kind) => {
                const KindIcon = KIND_ICON[kind];
                return <KindIcon key={kind} size={12} color={tab} aria-hidden />;
              })
            ) : (
              <>
                <KeyRound size={12} color={tab} aria-hidden />
                {credentials > 1 && (
                  <span style={{ color: tab, fontFamily: theme.fonts.monospace, fontSize: 10, fontWeight: 700, lineHeight: 1 }}>{credentials}</span>
                )}
              </>
            )}
          </span>
        );
      })()}
    </div>
  );
}

function Wire({ direction }: { direction: 'right' | 'left' | 'none' }) {
  const { theme } = useTheme();
  const line = theme.colors.textTertiary ?? '#999';
  return (
    <svg width="44" height="10" viewBox="0 0 44 10" aria-hidden style={{ flexShrink: 0 }}>
      <line x1="0" y1="5" x2="44" y2="5" stroke={line} strokeWidth="1.5" />
      {direction === 'right' && <path d="M36 1 L43 5 L36 9" fill="none" stroke={line} strokeWidth="1.5" />}
      {direction === 'left' && <path d="M8 1 L1 5 L8 9" fill="none" stroke={line} strokeWidth="1.5" />}
    </svg>
  );
}

// --- the panel -------------------------------------------------------------

function StatusIcon({ status }: { status: Status }) {
  const { theme } = useTheme();
  const color = statusColor(status, theme);
  const Icon = status === 'ok' ? Check : status === 'bad' ? TriangleAlert : CircleDashed;
  return <Icon size={12} strokeWidth={2.5} color={color} style={{ flexShrink: 0 }} aria-hidden />;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 12, lineHeight: 1.45 }}>
      <span style={{ width: 62, flexShrink: 0, fontSize: 10, letterSpacing: 0.4, textTransform: 'uppercase', color: theme.colors.textTertiary }}>
        {label}
      </span>
      <span style={{ minWidth: 0, flex: 1, color: theme.colors.textSecondary }}>{children}</span>
    </div>
  );
}

function LinkButton({ children, icon: Icon, onClick }: { children: React.ReactNode; icon: typeof ExternalLink; onClick: () => void }) {
  const { theme } = useTheme();
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'inline',
        padding: 0,
        border: 'none',
        background: 'transparent',
        cursor: 'pointer',
        font: 'inherit',
        textAlign: 'left',
        color: theme.colors.primary,
      }}
    >
      {children}
      <Icon size={11} strokeWidth={2} style={{ marginLeft: 5, verticalAlign: '-1px' }} aria-hidden />
    </button>
  );
}

function CredentialCard({
  credential,
  path,
  phase,
  onAction,
}: {
  credential: MockCredential;
  path: MockPath;
  phase: Phase;
  onAction: (action: string) => void;
}) {
  const { theme } = useTheme();
  const f = credential.facts[phase];
  const secret = isSecret(credential.kind);
  const KindIcon = KIND_ICON[credential.kind];
  return (
    <div style={{ border: `1px solid ${theme.colors.border}`, borderRadius: 6, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 7 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
        <KindIcon size={14} strokeWidth={2} color={secret ? theme.colors.text : theme.colors.textTertiary} style={{ flexShrink: 0 }} aria-hidden />
        <span style={{ fontFamily: theme.fonts.monospace, fontSize: 12.5, fontWeight: 600, color: theme.colors.text, overflowWrap: 'anywhere' }}>
          {credential.name}
        </span>
      </div>
      <div style={{ fontSize: 10, letterSpacing: 0.5, textTransform: 'uppercase', color: theme.colors.textTertiary }}>
        {KIND_LABEL[credential.kind]}
      </div>
      <p style={{ margin: '0 0 3px', fontSize: 12, lineHeight: 1.45, fontFamily: theme.fonts.body, color: theme.colors.textSecondary }}>
        {credential.purpose}
      </p>

      <Row label="Held by">
        {path.heldBy.label} <span style={{ color: theme.colors.textTertiary }}>· {path.heldBy.platform}</span>
      </Row>

      <Row label="Read at">
        <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6 }}>
          <span style={{ alignSelf: 'center', display: 'inline-flex' }}><StatusIcon status={f.readAt.status} /></span>
          {f.readAt.status === 'ok' && (
            <LinkButton icon={FileCode} onClick={() => onAction(`open ${f.readAt.file}:${f.readAt.line}`)}>
              <span style={{ fontFamily: theme.fonts.monospace, fontSize: 11.5 }}>{f.readAt.file}:{f.readAt.line}</span>
            </LinkButton>
          )}
          {f.readAt.status === 'bad' && <span style={{ color: theme.colors.text }}>{f.readAt.note}</span>}
          {f.readAt.status === 'unknown' && <span style={{ color: theme.colors.textTertiary }}>not checked</span>}
        </span>
      </Row>

      <Row label="Set in">
        <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {f.environments.map((env) => (
            <span key={env.env} style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
              <span style={{ alignSelf: 'flex-start', display: 'inline-flex', marginTop: 3 }}><StatusIcon status={env.status} /></span>
              <span style={{ flexShrink: 0, color: env.status === 'bad' ? theme.colors.text : theme.colors.textSecondary }}>{env.env}</span>
              <span style={{ color: theme.colors.textTertiary }}>
                {env.status === 'ok' && (env.changed ? `· set ${env.changed}` : '· set')}
                {env.status === 'bad' && `· no ${path.heldBy.store.toLowerCase()} by this name`}
                {env.status === 'unknown' && '· not checked'}
              </span>
            </span>
          ))}
        </span>
      </Row>

      <Row label="Local">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <StatusIcon status={f.example.status} />
          <span style={{ fontFamily: theme.fonts.monospace, fontSize: 11.5 }}>{f.example.file}</span>
          <span style={{ color: theme.colors.textTertiary }}>
            {f.example.status === 'ok' && '· listed'}
            {f.example.status === 'bad' && '· not listed'}
            {f.example.status === 'unknown' && '· not checked'}
          </span>
        </span>
      </Row>

      <Row label={secret ? 'Rotate at' : 'Found at'}>
        <LinkButton icon={ExternalLink} onClick={() => onAction(`open ${credential.issuedAt.url}`)}>
          {credential.issuedAt.label}
        </LinkButton>
      </Row>

      {credential.alsoOn && (
        <Row label="Also on">
          {credential.alsoOn.map((other) => (
            <span key={other} style={{ display: 'block', fontFamily: theme.fonts.monospace, fontSize: 11.5 }}>{other}</span>
          ))}
        </Row>
      )}
    </div>
  );
}

const PANEL_W = 380;

function PathPanel({
  path,
  phase,
  onAction,
  onClose,
  inline,
}: {
  path: MockPath;
  phase: Phase;
  onAction: (action: string) => void;
  onClose?: () => void;
  /** Stand in a row of panels instead of filling the side of the page. */
  inline?: boolean;
}) {
  const { theme } = useTheme();
  const color = edgeColor({ mechanism: path.mechanism } as Parameters<typeof edgeColor>[0]);
  const secrets = path.credentials.filter((c) => isSecret(c.kind)).length;
  const identifiers = path.credentials.length - secrets;
  return (
    <aside
      style={{
        width: PANEL_W,
        flexShrink: 0,
        boxSizing: 'border-box',
        height: inline ? 'auto' : '100vh',
        overflowY: 'auto',
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        background: theme.colors.backgroundSecondary ?? theme.colors.background,
        border: inline ? `1px solid ${theme.colors.border}` : 'none',
        borderLeft: `1px solid ${theme.colors.border}`,
        borderRadius: inline ? 6 : 0,
        fontFamily: theme.fonts.body,
        color: theme.colors.text,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 10, letterSpacing: 0.5, textTransform: 'uppercase', color: theme.colors.textTertiary, marginBottom: 4 }}>
            Path · <span style={{ color }}>{path.mechanism}</span>
          </div>
          <div style={{ fontFamily: theme.fonts.monospace, fontSize: 13, fontWeight: 600, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
            {path.fromLabel} <span style={{ color: theme.colors.textTertiary }}>→</span> {path.toLabel}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: theme.colors.textTertiary, padding: 2 }}
          >
            <X size={15} />
          </button>
        )}
      </div>

      <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: 0.5, textTransform: 'uppercase', color: theme.colors.textSecondary }}>
        Needs {secrets} secret{secrets === 1 ? '' : 's'}
        {identifiers > 0 && ` · ${identifiers} identifier${identifiers === 1 ? '' : 's'}`}
      </div>

      {path.credentials.map((credential) => (
        <CredentialCard key={credential.name} credential={credential} path={path} phase={phase} onAction={onAction} />
      ))}

      <p style={{ margin: 0, fontSize: 11, lineHeight: 1.45, color: theme.colors.textTertiary }}>
        Names only. A value is never read, stored or shown here.
      </p>
    </aside>
  );
}

// --- story chrome ----------------------------------------------------------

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
    <span style={{ display: 'block', width: 170, marginTop: 14, fontSize: 10, lineHeight: 1.45, color: theme.colors.textTertiary }}>
      {children}
    </span>
  );
}

function ActionLog({ action }: { action: string | null }) {
  const { theme } = useTheme();
  return (
    <div
      style={{
        position: 'fixed',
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

function PhaseToggle({ phase, onChange }: { phase: Phase; onChange: (phase: Phase) => void }) {
  const { theme } = useTheme();
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      {(['authored', 'checked', 'problems'] as Phase[]).map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onChange(p)}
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
  );
}

function IssuesList({ issues, onOpen }: { issues: PathIssue[]; onOpen: (pathId: string) => void }) {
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
        <div style={{ padding: '10px 12px', fontSize: 12, color: theme.colors.textTertiary }}>No credential issues.</div>
      )}
      {issues.map((issue, index) => {
        const color = issue.severity === 'error' ? theme.colors.error : theme.colors.warning;
        return (
          <button
            key={issue.title}
            type="button"
            onClick={() => onOpen(issue.pathId)}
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
            {React.createElement(KIND_ICON[issue.kind], { size: 15, strokeWidth: 2, color, style: { flexShrink: 0, marginTop: 1 }, 'aria-hidden': true })}
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 600, lineHeight: 1.35 }}>{issue.title}</span>
              <span style={{ display: 'block', marginTop: 2, fontSize: 12, lineHeight: 1.4, color: theme.colors.textSecondary }}>{issue.detail}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// --- the model -------------------------------------------------------------

const PURL = 'pkg:github/acme/review-api';

const COMPONENTS: SubsystemComponent[] = [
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
      resource: {
        resourceKey: 'github:app:acme-review-bot',
        provider: 'github',
        resourceType: 'app',
        name: 'acme-review-bot',
      },
    },
  } as SubsystemComponent,
  {
    alias: 'model-api',
    name: 'model-api',
    construct: 'external',
    role: 'service',
    file: '',
    purl: 'external',
    purpose: 'Hosted model that writes the review',
  },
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

const TRAILS = graphSpecFromSteps([
  ['github-app', 'webhook', 'feeds'],
  ['webhook', 'reviewer', 'calls'],
  ['reviewer', 'model-api', 'calls'],
  ['reviewer', 'client', 'calls'],
  ['client', 'github-app', 'calls'],
]).trails;

const byAlias = (alias: string) => COMPONENTS.find((c) => c.alias === alias)!;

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

// --- 1. on the path --------------------------------------------------------

function OnThePathDemo() {
  const { theme } = useTheme();
  const [phase, setPhase] = useState<Phase>('problems');
  const [openId, setOpenId] = useState<string | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const open = openId ? PATH_BY_ID.get(openId) : undefined;
  const issues = PATHS.flatMap((path) => pathIssues(path, phase));
  const issueCount = (id: string) => issues.filter((issue) => issue.pathId === id).length;
  const severity = (id: string) => (issues.some((i) => i.pathId === id && i.severity === 'error') ? 'error' : 'warning');
  const [perKind, setPerKind] = useState(false);
  const chip = (id: string) => {
    const path = PATH_BY_ID.get(id)!;
    const secretKinds = path.credentials.map((c) => c.kind).filter(isSecret);
    return (
      <PathChip
        mechanism={path.mechanism}
        credentials={secretKinds.length}
        kinds={perKind ? secretKinds : undefined}
        issues={issueCount(id)}
        severity={severity(id)}
        selected={openId === id}
        onClick={() => setOpenId(id)}
      />
    );
  };

  return (
    <ReactFlowProvider>
      <div style={{ display: 'flex', height: '100vh', background: theme.colors.background }}>
        <div style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: 28, fontFamily: theme.fonts.monospace, color: theme.colors.text }}>
          <Heading
            title="A path that needs a credential"
            note="The chip keeps its verb, centred, and its colour. A key on the corner says the path needs something to work; a number says how many. When one is missing the same key takes the issue colour — no second mark."
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 30, alignItems: 'flex-start', marginBottom: 44 }}>
            <div>
              <PathChip mechanism="calls" />
              <Caption><strong style={{ fontWeight: 600 }}>today</strong> — the verb only.</Caption>
            </div>
            <div>
              <PathChip mechanism="feeds" credentials={1} />
              <Caption><strong style={{ fontWeight: 600 }}>one</strong> — needs a credential. Says nothing about its state.</Caption>
            </div>
            <div>
              <PathChip mechanism="calls" credentials={2} />
              <Caption><strong style={{ fontWeight: 600 }}>several</strong> — the count sits beside the key. Secrets only; identifiers are not counted.</Caption>
            </div>
            <div>
              <PathChip mechanism="calls" credentials={1} issues={1} severity="warning" />
              <Caption><strong style={{ fontWeight: 600 }}>not read</strong> — the code on this path never reads that name.</Caption>
            </div>
            <div>
              <PathChip mechanism="calls" credentials={2} issues={1} />
              <Caption><strong style={{ fontWeight: 600 }}>not set</strong> — named and read, but missing where the code runs.</Caption>
            </div>
          </div>

          <Heading
            title="Or: a mark per kind"
            note="The alternative. The tab shows what kind of secret the path needs instead of a key and a count. A path with two kinds shows both, always in the same order. The same icons lead each card in the panel and each row in Issues either way."
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 30, alignItems: 'flex-start', marginBottom: 44 }}>
            <div>
              <PathChip mechanism="calls" credentials={1} kinds={['api-key']} />
              <Caption><strong style={{ fontWeight: 600 }}>API key</strong> — a bearer token for someone else's API.</Caption>
            </div>
            <div>
              <PathChip mechanism="calls" credentials={1} kinds={['private-key']} />
              <Caption><strong style={{ fontWeight: 600 }}>private key</strong> — signs a request or a token.</Caption>
            </div>
            <div>
              <PathChip mechanism="feeds" credentials={1} kinds={['webhook-secret']} />
              <Caption><strong style={{ fontWeight: 600 }}>signing secret</strong> — checks that an inbound delivery is genuine.</Caption>
            </div>
            <div>
              <PathChip mechanism="reads" credentials={1} kinds={['connection-string']} />
              <Caption><strong style={{ fontWeight: 600 }}>connection string</strong> — a database URL with its password.</Caption>
            </div>
            <div>
              <PathChip mechanism="calls" credentials={2} kinds={['private-key', 'webhook-secret']} />
              <Caption><strong style={{ fontWeight: 600 }}>mixed</strong> — two kinds, two icons. Three would start to crowd the tab.</Caption>
            </div>
            <div>
              <PathChip mechanism="calls" credentials={1} kinds={['api-key']} issues={1} />
              <Caption><strong style={{ fontWeight: 600 }}>not set</strong> — the issue colour works the same way.</Caption>
            </div>
          </div>

          <Heading
            title="Between the real nodes"
            note="Click a chip to open what the path needs. The App sits between the two paths that reach it: one out with the private key, one in with the signing secret. Both are held by the Worker."
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 22 }}>
            <PhaseToggle phase={phase} onChange={setPhase} />
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: theme.colors.textSecondary, cursor: 'pointer' }}>
              <input type="checkbox" checked={perKind} onChange={(event) => setPerKind(event.target.checked)} />
              mark per kind
            </label>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 26, width: 'max-content', paddingBottom: 44 }}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <SubsystemComponentNode {...realNodeProps(byAlias('github-app'), 240)} />
              <Wire direction="none" />
              {chip('github-app->webhook')}
              <Wire direction="right" />
              <SubsystemComponentNode {...realNodeProps(byAlias('webhook'), 250)} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <SubsystemComponentNode {...realNodeProps(byAlias('client'), 240)} />
              <Wire direction="none" />
              {chip('client->github-app')}
              <Wire direction="right" />
              <SubsystemComponentNode {...realNodeProps(byAlias('github-app'), 240)} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <SubsystemComponentNode {...realNodeProps(byAlias('reviewer'), 240)} />
              <Wire direction="none" />
              {chip('reviewer->model-api')}
              <Wire direction="right" />
              <SubsystemComponentNode {...realNodeProps(byAlias('model-api'), 200)} />
            </div>
          </div>

          <Heading
            title="What the marker counts"
            note="The rows the Issues list would hold. Each opens the path's panel, where the missing line is marked."
          />
          <div style={{ paddingBottom: 60 }}>
            <IssuesList issues={issues} onOpen={setOpenId} />
          </div>
        </div>
        {open && <PathPanel path={open} phase={phase} onAction={setAction} onClose={() => setOpenId(null)} />}
        <ActionLog action={action} />
      </div>
    </ReactFlowProvider>
  );
}

export const OnThePath: Story = { render: () => <OnThePathDemo /> };

// --- 2. the panel, in each state -------------------------------------------

const PANEL_NOTES: Record<Phase, string> = {
  authored: 'Named on the path, nothing checked. Still says what it is for, who holds it and where to get one.',
  checked: 'The code reads it and every environment has it. Each line shows where that was seen.',
  problems: 'Set in production, missing in staging. The missing line is the issue.',
};

function PanelStatesDemo() {
  const { theme } = useTheme();
  const [action, setAction] = useState<string | null>(null);
  const path = PATH_BY_ID.get('client->github-app')!;
  return (
    <div style={{ minHeight: '100vh', boxSizing: 'border-box', padding: 28, background: theme.colors.background, color: theme.colors.text, fontFamily: theme.fonts.monospace }}>
      <Heading
        title="What a path's panel says"
        note="One card per credential. Authored: the name, its kind, what the path uses it for. Checked against source: where it is read, whether the example env file lists it. Checked live: whether it is set in each environment, and when. Plus where to rotate it."
      />
      <div style={{ display: 'flex', gap: 22, alignItems: 'flex-start', flexWrap: 'wrap', paddingBottom: 60 }}>
        {(['authored', 'checked', 'problems'] as Phase[]).map((phase) => (
          <div key={phase} style={{ width: PANEL_W }}>
            <PathPanel path={path} phase={phase} onAction={setAction} inline />
            <span style={{ display: 'block', marginTop: 8, fontSize: 10, lineHeight: 1.45, color: theme.colors.textTertiary }}>
              <strong style={{ fontWeight: 600 }}>{phase}</strong> — {PANEL_NOTES[phase]}
            </span>
          </div>
        ))}
      </div>
      <ActionLog action={action} />
    </div>
  );
}

export const PanelStates: Story = { render: () => <PanelStatesDemo /> };

// --- 3. in the real graph --------------------------------------------------

function InGraphDemo() {
  const [phase, setPhase] = useState<Phase>('problems');
  const [openId, setOpenId] = useState<string | null>('client->github-app');
  const [action, setAction] = useState<string | null>(null);
  const open = openId ? PATH_BY_ID.get(openId) : undefined;
  return (
    <div style={{ display: 'flex', width: '100%', height: '100vh' }}>
      <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
        <SubsystemComponentGraph
          title="Review API — what each path needs"
          description="The real graph. Its chips cannot draw the key yet, so three edges carry credentials without showing it: App → handler, client → App, reviewer → model-api. Click one to open its panel."
          hideSidebar
          components={COMPONENTS}
          trails={TRAILS}
          onEdgeSelect={(edge) => setOpenId(PATH_BY_ID.has(`${edge.from}->${edge.to}`) ? `${edge.from}->${edge.to}` : null)}
          onOpenExternal={(request) => setAction(`open ${request.url}`)}
        />
        <div style={{ position: 'absolute', top: 12, left: 12, zIndex: 10 }}>
          <PhaseToggle phase={phase} onChange={setPhase} />
        </div>
      </div>
      {open && <PathPanel path={open} phase={phase} onAction={setAction} onClose={() => setOpenId(null)} />}
      <ActionLog action={action} />
    </div>
  );
}

export const InGraph: Story = { render: () => <InGraphDemo /> };
