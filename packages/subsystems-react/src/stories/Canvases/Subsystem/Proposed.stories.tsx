import React from 'react';
import '@xyflow/react/dist/style.css';
import type { Meta, StoryObj } from '@storybook/react';
import { ReactFlowProvider, type Node, type NodeProps } from '@xyflow/react';
import { ThemeProvider, defaultEditorTheme, useTheme } from '@principal-ade/industry-theme';
import { SubsystemComponentGraph } from '../../../subsystem/SubsystemComponentGraph';
import { SubsystemComponentNode } from '../../../subsystem/nodes';
import { componentNodeHeight } from '../../../subsystem/model';
import type { SubsystemComponent, SubsystemGraphNodeData } from '../../../subsystem/model';
import type { GraphifyComponentDetail } from '../../../graphify';
import { trailFromSteps } from './fixtures';

/**
 * Proposed — components that are planned but not built yet.
 *
 * Today a model can only say "proposed" by authoring a custom entity whose
 * kind is the text "Proposed function". That loses the real construct: the
 * card wears the generic entity glyph, no `()`, no storage badge.
 *
 * Natively, the component keeps its real construct and carries a `status`
 * naming what the proposal does to it. It draws exactly like the built thing —
 * same icon, colour and badges — with a badge astride the top edge:
 *
 *  - `proposed-add` — green PROPOSED, dashed border. Not built, so
 *    verification skips it.
 *  - `proposed-change` — yellow PROPOSED CHANGE on the built node.
 *  - `proposed-remove` — red PROPOSED REMOVAL, name struck through.
 *
 * A trail step follows its ends (into an added component it is an addition,
 * touching a removed one a removal) or says so itself with the same `status`.
 */
const meta = {
  title: 'Canvases/Subsystem/Views/Proposed',
  parameters: { layout: 'fullscreen' },
  tags: ['autodocs'],
  decorators: [
    (Story) => (
      <ThemeProvider theme={defaultEditorTheme}>
        <ReactFlowProvider>
          <Story />
        </ReactFlowProvider>
      </ThemeProvider>
    ),
  ],
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const PURL = 'pkg:github/storybook/fixture';
const NODE_W = 230;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

const externalStore = {
  kind: 'store',
  storage: 'external',
  properties: [],
} as unknown as GraphifyComponentDetail;

function customEntity(alias: string, name: string, entityKind: string): SubsystemComponent {
  return {
    alias,
    name,
    construct: 'custom_entity',
    entityKind,
    file: '',
    purl: PURL,
  };
}

// ---------------------------------------------------------------------------
// Side by side: the custom-entity workaround, the native proposed card, and
// the same component once it is built.
// ---------------------------------------------------------------------------

type Row = {
  label: string;
  today: SubsystemComponent;
  native: SubsystemComponent;
};

const ROWS: Row[] = [
  {
    label: 'function',
    today: customEntity('today-fn', 'indexTrail', 'Proposed function'),
    native: {
      alias: 'native-fn',
      name: 'indexTrail',
      construct: 'function',
      file: 'src/worker/search.ts',
      purl: PURL,
      symbol: 'indexTrail',
    },
  },
  {
    label: 'store',
    today: customEntity('today-store', 'Trail search index', 'Proposed store'),
    native: {
      alias: 'native-store',
      name: 'Trail search index',
      construct: 'store',
      file: '',
      purl: PURL,
      declaration: externalStore,
    },
  },
  {
    label: 'entry function',
    today: { ...customEntity('today-entry', 'MCP endpoint', 'Proposed function'), role: 'entry' },
    native: {
      alias: 'native-entry',
      name: 'handleMcpRequest',
      construct: 'function',
      file: 'src/worker/mcp.ts',
      purl: PURL,
      symbol: 'handleMcpRequest',
      role: 'entry',
    },
  },
  {
    label: 'custom entity (Bot)',
    today: { ...customEntity('today-bot', 'Ask about trails Bot', 'Proposed Bot'), role: 'entry' },
    native: { ...customEntity('native-bot', 'Ask about trails Bot', 'Bot'), role: 'entry' },
  },
];

function NodeCell({ component }: { component: SubsystemComponent }) {
  const height = componentNodeHeight(component, NODE_W);
  const props = {
    data: { component },
    selected: false,
    width: NODE_W,
    height,
  } as unknown as NodeProps<Node<SubsystemGraphNodeData, 'subsystem-component'>>;
  return (
    <div style={{ position: 'relative', width: NODE_W, height }}>
      <SubsystemComponentNode {...props} />
    </div>
  );
}

function Comparison() {
  const { theme } = useTheme();
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const head: React.CSSProperties = {
    fontFamily: MONO,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    color: muted,
  };
  return (
    <div style={{ padding: 32, minHeight: '100vh', boxSizing: 'border-box' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '150px repeat(3, 260px)',
          columnGap: 28,
          rowGap: 36,
          alignItems: 'center',
        }}
      >
        <span />
        <span style={head}>today — custom entity</span>
        <span style={head}>native — status: proposed-add</span>
        <span style={head}>once built</span>
        {ROWS.map((row) => (
          <React.Fragment key={row.label}>
            <span style={{ fontFamily: MONO, fontSize: 11, color: theme.colors.text }}>
              {row.label}
            </span>
            <NodeCell component={row.today} />
            <NodeCell component={{ ...row.native, status: 'proposed-add' }} />
            <NodeCell component={row.native} />
          </React.Fragment>
        ))}
      </div>
      <div style={{ marginTop: 32, maxWidth: 720, fontSize: 12, color: muted, lineHeight: 1.6 }}>
        The native card keeps the real construct, so its icon, colour, name decoration and badges
        match the built component. Only the proposal treatment differs. A proposed component is
        not verified — there is no code to check yet.
      </div>
    </div>
  );
}

/** One function and one store under each action, beside the built original. */
function ActionsGrid() {
  const { theme } = useTheme();
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const head: React.CSSProperties = {
    fontFamily: MONO,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    color: muted,
  };
  const fn: SubsystemComponent = {
    alias: 'fn',
    name: 'writeTrail',
    construct: 'function',
    file: 'src/worker/trails.ts',
    purl: PURL,
    symbol: 'writeTrail',
    role: 'entry',
  };
  const store: SubsystemComponent = {
    alias: 'store',
    name: 'TRAILS bucket',
    construct: 'store',
    file: 'src/worker/trails.ts',
    purl: PURL,
    declaration: externalStore,
  };
  const statuses = [undefined, 'proposed-add', 'proposed-change', 'proposed-remove'] as const;
  return (
    <div style={{ padding: 32, minHeight: '100vh', boxSizing: 'border-box' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '90px repeat(4, 250px)',
          columnGap: 28,
          rowGap: 40,
          alignItems: 'center',
        }}
      >
        <span />
        <span style={head}>built</span>
        <span style={head}>proposed-add</span>
        <span style={head}>proposed-change</span>
        <span style={head}>proposed-remove</span>
        {[fn, store].map((base) => (
          <React.Fragment key={base.alias}>
            <span style={{ fontFamily: MONO, fontSize: 11, color: theme.colors.text }}>
              {base.construct}
            </span>
            {statuses.map((status) => (
              <NodeCell
                key={status ?? 'built'}
                component={status ? { ...base, status } : base}
              />
            ))}
          </React.Fragment>
        ))}
      </div>
      <div style={{ marginTop: 32, maxWidth: 760, fontSize: 12, color: muted, lineHeight: 1.6 }}>
        Only an addition is dashed and unverified — it is not there yet. A change or a removal is
        drawn on the built node, which is still verified until the proposal lands.
      </div>
    </div>
  );
}

/** What each proposal action looks like on a function and a store. */
export const Actions: Story = {
  render: () => <ActionsGrid />,
};

/** The workaround, the native proposed card, and the built component, per kind. */
export const TodayVsNative: Story = {
  render: () => <Comparison />,
};

// ---------------------------------------------------------------------------
// Full graph: built components and proposed ones wired by the same trails.
// ---------------------------------------------------------------------------

const WORKER = 'dev-feed/worker';

const graphComponents: SubsystemComponent[] = [
  {
    alias: 'push',
    name: 'trails push',
    construct: 'function',
    file: 'tools/trails/main.ts',
    purl: PURL,
    symbol: 'main',
    process: 'trail-builder/shell',
    role: 'entry',
  },
  {
    alias: 'worker',
    name: 'Worker fetch',
    construct: 'function',
    file: 'src/worker/index.ts',
    purl: PURL,
    symbol: 'fetch',
    process: WORKER,
  },
  {
    // Built, and the plan changes it: it will also build the search record.
    alias: 'write-trail',
    status: 'proposed-change',
    name: 'writeTrail',
    construct: 'function',
    file: 'src/worker/trails.ts',
    purl: PURL,
    symbol: 'writeTrail',
    process: WORKER,
  },
  {
    // Built, and the plan removes it: search replaces the bucket scan.
    alias: 'list-all',
    status: 'proposed-remove',
    name: 'listAllTrails',
    construct: 'function',
    file: 'src/worker/trails.ts',
    purl: PURL,
    symbol: 'listAllTrails',
    process: WORKER,
  },
  {
    alias: 'bucket',
    name: 'TRAILS bucket',
    construct: 'store',
    file: 'src/worker/trails.ts',
    purl: PURL,
    symbol: 'TRAILS',
    process: WORKER,
    declaration: externalStore,
  },
  {
    alias: 'index-trail',
    status: 'proposed-add',
    name: 'indexTrail',
    construct: 'function',
    file: 'src/worker/search.ts',
    purl: PURL,
    symbol: 'indexTrail',
    process: WORKER,
  },
  {
    alias: 'trail-index',
    status: 'proposed-add',
    name: 'Trail search index',
    construct: 'store',
    file: '',
    purl: PURL,
    process: WORKER,
    declaration: externalStore,
  },
  {
    alias: 'search',
    status: 'proposed-add',
    name: 'searchTrails',
    construct: 'function',
    file: 'src/worker/search.ts',
    purl: PURL,
    symbol: 'searchTrails',
    process: WORKER,
  },
  {
    alias: 'mcp',
    status: 'proposed-add',
    name: 'handleMcpRequest',
    construct: 'function',
    file: 'src/worker/mcp.ts',
    purl: PURL,
    symbol: 'handleMcpRequest',
    process: WORKER,
  },
  {
    alias: 'call-tool',
    name: 'callTool',
    construct: 'function',
    file: 'server/src/plugins/mcp.ts',
    purl: PURL,
    symbol: 'callTool',
    process: 'openbot/server',
  },
  {
    ...customEntity('ask-bot', 'Ask about trails Bot', 'Bot'),
    status: 'proposed-add',
    process: 'openbot/server',
    role: 'entry',
  },
];


const graphTrails = [
  trailFromSteps('tr-index-on-push', 'A pushed trail becomes searchable', [
    ['push', 'worker', 'calls', 'tools/trails/main.ts', 120],
    ['worker', 'write-trail', 'calls', 'src/worker/index.ts', 412],
    ['write-trail', 'bucket', 'writes', 'src/worker/trails.ts', 88],
    ['write-trail', 'index-trail', 'calls', 'src/worker/trails.ts', 92],
    ['index-trail', 'trail-index', 'writes', 'src/worker/search.ts', 1],
  ]),
  trailFromSteps('tr-ask', 'A person asks about trails and gets cited answers', [
    ['ask-bot', 'call-tool', 'uses', 'server/src/plugins/tools.ts', 40],
    ['call-tool', 'mcp', 'calls', 'server/src/plugins/mcp.ts', 61],
    ['mcp', 'search', 'uses', 'src/worker/mcp.ts', 1],
    ['search', 'trail-index', 'reads', 'src/worker/search.ts', 1],
  ]),
  trailFromSteps('tr-list', 'The feed lists every trail', [
    ['worker', 'list-all', 'calls', 'src/worker/index.ts', 388],
    ['list-all', 'bucket', 'reads', 'src/worker/trails.ts', 140],
  ]),
];

/**
 * One plan drawn on the model it changes: new components (green), a function
 * the plan alters (yellow) and one it deletes (red), each wearing its real
 * construct. Nothing is passed by the host — badges and edge colours come from
 * `status`, and a step takes its colour from the components it joins.
 */
export const Graph: Story = {
  render: () => (
    <div style={{ width: '100%', height: '100vh' }}>
      <SubsystemComponentGraph
        components={graphComponents}
        trails={graphTrails}
        defaultFramesCollapsed={false}
      />
    </div>
  ),
};

/**
 * The same graph with one trail open, so the Trails panel shows each step's
 * mark: + for a step the plan adds, a dot for a step that runs through a
 * component the plan changes, and a plain number for a step left as it is.
 */
export const GraphTrailOpen: Story = {
  render: () => (
    <div style={{ width: '100%', height: '100vh' }}>
      <SubsystemComponentGraph
        components={graphComponents}
        trails={graphTrails}
        initialTrailId={graphTrails[0].id}
        defaultFramesCollapsed={false}
      />
    </div>
  ),
};
