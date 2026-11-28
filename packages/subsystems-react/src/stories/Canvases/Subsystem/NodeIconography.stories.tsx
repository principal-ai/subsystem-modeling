import React, { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  Bot,
  Archive,
  CirclePlus,
  Database,
  HardDrive,
  List,
  LogIn,
  Layers3,
  MemoryStick,
  Network,
  Server,
  SquareFunction,
  Type,
  Unplug,
  UserRound,
  WandSparkles,
  TriangleAlert,
  CircleX,
  Workflow,
  type LucideIcon,
  createLucideIcon,
} from 'lucide-react';
import { ThemeProvider, defaultEditorTheme, useTheme } from '@principal-ade/industry-theme';
import { componentColor } from '../../../pierre/constructColors';
import { TechMark, technologyBrand } from '../../../subsystem/techIcons';
import {
  constructBadgeLabel,
  DEPRECATED_COLOR,
  ROLE_COLOR,
  STORAGE_COLOR,
} from '../../../subsystem/model';
import type {
  SubsystemComponent,
  SubsystemComponentConstruct,
  SubsystemGraphNodeData,
  SubsystemNodeIssue,
} from '../../../subsystem/model';

const meta = {
  title: 'Canvases/Subsystem/UI Isolation/NodeIconography',
  parameters: { layout: 'fullscreen' },
  tags: ['autodocs'],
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

type IconChoice = {
  construct: SubsystemComponentConstruct;
  label: string;
  name: string;
  Icon: LucideIcon;
};

const FunctionLetter = createLucideIcon('FunctionLetter', [
  ['path', { d: 'M9 17c2 0 2.8-1 2.8-2.8V10c0-2 1-3.3 3.2-3', key: 'f-stem' }],
  ['path', { d: 'M9 11.2h5.7', key: 'f-crossbar' }],
]);

const ClassGlyph = createLucideIcon('ClassGlyph', [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2', key: 'class-box' }],
  ['path', { d: 'M16 7.5a5.5 5.5 0 1 0 0 9', key: 'class-c' }],
]);

const ICON_CHOICES: IconChoice[] = [
  { construct: 'function', label: 'function', name: 'submitOrder', Icon: FunctionLetter },
  { construct: 'class', label: 'class', name: 'OrderService', Icon: ClassGlyph },
  { construct: 'method', label: 'method', name: 'OrderService.submit', Icon: SquareFunction },
  { construct: 'external', label: 'external', name: 'PaymentProvider', Icon: Network },
  { construct: 'store', label: 'store', name: 'orderStore', Icon: Layers3 },
  { construct: 'custom_entity', label: 'custom entity', name: 'Customer', Icon: UserRound },
  { construct: 'interface', label: 'interface', name: 'OrderRepository', Icon: Unplug },
  { construct: 'type_alias', label: 'type alias', name: 'OrderId', Icon: Type },
  { construct: 'enum', label: 'enum', name: 'OrderStatus', Icon: List },
];

type PrimaryOverrideChoice = {
  label: string;
  iconLabel: string;
  name: string;
  color: string;
  Icon?: LucideIcon;
  brand?: string;
};

const PRIMARY_OVERRIDE_CHOICES: PrimaryOverrideChoice[] = [
  {
    label: 'framework stereotype · React',
    iconLabel: 'REACT COMPONENT',
    name: 'CheckoutButton',
    color: '#61dafb',
    brand: 'React',
  },
  { label: 'custom entity · Person', iconLabel: 'PERSON', name: 'Customer', color: '#ff7b72', Icon: UserRound },
  { label: 'custom entity · agent', iconLabel: 'AGENT', name: 'ReviewAgent', color: '#ff7b72', Icon: Bot },
  { label: 'custom entity · service', iconLabel: 'SERVICE', name: 'NotificationService', color: '#ff7b72', Icon: Server },
  { label: 'custom entity · queue', iconLabel: 'QUEUE', name: 'WorkQueue', color: '#ff7b72', Icon: List },
];

type NodeStateChoice = {
  label: string;
  component: SubsystemComponent;
  state: Partial<Pick<SubsystemGraphNodeData, 'working' | 'issue' | 'proposed' | 'removed'>>;
};

const STORY_PURL = 'pkg:github/story/subsystem-node-iconography';

const NODE_STATE_CHOICES: NodeStateChoice[] = [
  {
    label: 'working',
    component: {
      alias: 'review-agent',
      name: 'ReviewAgent',
      construct: 'class',
      file: 'src/agents/review.ts',
      purl: STORY_PURL,
    },
    state: { working: true },
  },
  {
    label: 'issue',
    component: {
      alias: 'order-repository',
      name: 'OrderRepository',
      construct: 'interface',
      file: 'src/orders/repository.ts',
      purl: STORY_PURL,
    },
    state: { issue: { severity: 'error', rung: 'type', count: 1 } satisfies SubsystemNodeIssue },
  },
  {
    label: 'proposed',
    component: {
      alias: 'new-order-flow',
      name: 'newOrderFlow',
      construct: 'function',
      file: 'src/orders/flow.ts',
      purl: STORY_PURL,
    },
    state: { proposed: true },
  },
  {
    label: 'removed',
    component: {
      alias: 'legacy-checkout',
      name: 'legacyCheckout',
      construct: 'function',
      file: 'src/checkout/legacy.ts',
      purl: STORY_PURL,
    },
    state: { removed: true },
  },
];

const SECONDARY_BADGES = {
  entry: { label: 'ENTRY', color: ROLE_COLOR.entry, Icon: LogIn },
  service: { label: 'SERVICE', color: ROLE_COLOR.service, Icon: Workflow },
  memory: { label: 'MEMORY', color: STORAGE_COLOR.memory, Icon: MemoryStick },
  disk: { label: 'DISK', color: STORAGE_COLOR.disk, Icon: HardDrive },
  external: { label: 'DB', color: STORAGE_COLOR.external, Icon: Database },
  deprecated: { label: 'DEPRECATED', color: DEPRECATED_COLOR, Icon: Archive },
} satisfies Record<string, { label: string; color: string; Icon: LucideIcon }>;

type SecondaryBadgeKind = keyof typeof SECONDARY_BADGES;
type SecondaryBadgePlacement = 'bottom-center' | 'top-right' | 'bottom-right';
const SECONDARY_BADGE_PLACEMENTS: Array<[SecondaryBadgePlacement, string]> = [
  ['bottom-center', 'Bottom center'],
  ['top-right', 'Top right'],
  ['bottom-right', 'Bottom right'],
];

const SECONDARY_BADGE_CASES: Array<{
  label: string;
  name: string;
  construct: 'function' | 'store' | 'class';
  badges: SecondaryBadgeKind[];
  primaryLabel: string;
  primaryIcon?: LucideIcon;
  primaryBrand?: string;
}> = [
  {
    label: 'role · entry',
    name: 'CheckoutButton',
    construct: 'function',
    badges: ['entry'],
    primaryLabel: 'REACT · COMPONENT',
    primaryBrand: 'React',
  },
  {
    label: 'role · service',
    name: 'OrderService',
    construct: 'class',
    badges: ['service'],
    primaryLabel: 'CLASS',
    primaryIcon: ClassGlyph,
  },
  { label: 'store backing · memory', name: 'sessionStore', construct: 'store', badges: ['memory'], primaryLabel: 'STORE', primaryIcon: Layers3 },
  { label: 'store backing · disk', name: 'modelStore', construct: 'store', badges: ['disk'], primaryLabel: 'STORE', primaryIcon: Layers3 },
  { label: 'store backing · external', name: 'ordersDb', construct: 'store', badges: ['external'], primaryLabel: 'STORE', primaryIcon: Layers3 },
  {
    label: 'combined · store + role',
    name: 'orderStore',
    construct: 'store',
    badges: ['memory', 'service'],
    primaryLabel: 'STORE',
    primaryIcon: Layers3,
  },
  {
    label: 'deprecated · removal details',
    name: 'legacyCheckout',
    construct: 'function',
    badges: ['deprecated'],
    primaryLabel: 'FUNCTION',
    primaryIcon: FunctionLetter,
  },
];

function NodeSpecimen({
  choice,
  showIconLabel,
}: {
  choice: IconChoice;
  showIconLabel: boolean;
}) {
  const { theme } = useTheme();
  const color = componentColor(
    { construct: choice.construct } as Pick<SubsystemComponent, 'construct'>,
    'pierre-dark',
  );
  const { Icon } = choice;
  const nodeBg = theme.colors.backgroundSecondary ?? theme.colors.background;

  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        width: 250,
        height: 96,
        boxSizing: 'border-box',
        gap: 8,
        padding: '14px 16px 0',
        border: `2px solid ${color}`,
        borderRadius: choice.construct === 'external' ? 0 : 8,
        background: nodeBg,
        color: theme.colors.text,
        fontFamily: theme.fonts.body,
        fontSize: theme.fontSizes[2],
        fontWeight: 600,
        textAlign: 'center',
        overflow: 'visible',
      }}
    >
      <span
        title={choice.label}
        aria-label={choice.label}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: showIconLabel ? 6 : 0,
          width: showIconLabel ? undefined : 24,
          height: 24,
          flex: '0 0 auto',
          overflow: 'visible',
          color,
          lineHeight: 0,
        }}
      >
        <Icon
          size={choice.construct === 'function' ? 34 : 24}
          strokeWidth={2}
          aria-hidden="true"
        />
        {showIconLabel && (
          <span
            style={{
              fontFamily: theme.fonts.monospace,
              fontSize: theme.fontSizes[1],
              fontWeight: 600,
              lineHeight: '16px',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
            }}
          >
            {choice.label}
          </span>
        )}
      </span>
      <span style={{ overflowWrap: 'anywhere' }}>{choice.name}</span>
    </div>
  );
}

function SecondaryBadgeSpecimen({
  name,
  construct,
  badges,
  primaryLabel,
  primaryIcon,
  primaryBrand,
  mode,
  placement,
  showIconLabels = false,
}: {
  name: string;
  construct: 'function' | 'store' | 'class';
  badges: SecondaryBadgeKind[];
  primaryLabel: string;
  primaryIcon?: LucideIcon;
  primaryBrand?: string;
  mode: 'text' | 'icon';
  showIconLabels?: boolean;
  placement: SecondaryBadgePlacement;
}) {
  const { theme } = useTheme();
  const nodeColor = componentColor({ construct } as Pick<SubsystemComponent, 'construct'>, 'pierre-dark');
  const nodeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  const BrandIcon = primaryBrand ? technologyBrand(primaryBrand) : undefined;
  const PrimaryIcon = primaryIcon;
  const badgePosition: React.CSSProperties =
    placement === 'top-right'
      ? { top: -11, right: -2 }
      : placement === 'bottom-right'
        ? { bottom: -8, right: -8 }
        : { bottom: -11, left: '50%', transform: 'translateX(-50%)' };

  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        width: 250,
        height: 96,
        boxSizing: 'border-box',
        gap: 8,
        padding: '14px 16px 0',
        border: `2px solid ${nodeColor}`,
        borderRadius: 8,
        background: nodeBg,
        color: theme.colors.text,
        fontFamily: theme.fonts.body,
        fontSize: theme.fontSizes[2],
        fontWeight: 600,
        textAlign: 'center',
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          width: 'auto',
          height: 24,
          flex: '0 0 auto',
          color: nodeColor,
          lineHeight: 1,
        }}
      >
        {BrandIcon ? (
          <TechMark brand={BrandIcon} size={24} showTitle={false} />
        ) : PrimaryIcon ? (
          <PrimaryIcon size={24} strokeWidth={2} aria-hidden="true" />
        ) : null}
        <span
          style={{
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[1],
            fontWeight: 600,
            letterSpacing: 0.25,
            whiteSpace: 'nowrap',
          }}
        >
          {primaryLabel}
        </span>
      </span>
      <span style={{ overflowWrap: 'anywhere' }}>{name}</span>
      <div
        style={{
          position: 'absolute',
          ...badgePosition,
          display: 'flex',
          gap: 6,
          whiteSpace: 'nowrap',
        }}
      >
        {badges.map((kind) => {
          const badge = SECONDARY_BADGES[kind];
          const Icon = badge.Icon;
          return (
            <span
              key={kind}
              title={badge.label}
              aria-label={badge.label}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxSizing: 'border-box',
                minWidth: mode === 'icon' && !showIconLabels ? 26 : undefined,
                height: 26,
                gap: mode === 'icon' && showIconLabels ? 5 : 0,
                padding: mode === 'text' || showIconLabels ? '2px 8px' : 0,
                border: `2px solid ${badge.color}`,
                borderRadius: 4,
                background: nodeBg,
                color: badge.color,
                fontFamily: theme.fonts.monospace,
                fontSize: theme.fontSizes[1],
                fontWeight: 700,
                letterSpacing: 0.5,
                lineHeight: '17px',
              }}
            >
              {mode === 'text' ? (
                badge.label
              ) : (
                <>
                  <Icon size={14} strokeWidth={2} aria-hidden="true" />
                  {showIconLabels && <span>{badge.label}</span>}
                </>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function PrimaryOverrideSpecimen({
  choice,
  showIconLabel,
}: {
  choice: PrimaryOverrideChoice;
  showIconLabel: boolean;
}) {
  const { theme } = useTheme();
  const nodeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  const BrandIcon = choice.brand ? technologyBrand(choice.brand) : undefined;
  const Icon = choice.Icon;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        width: 250,
        height: 96,
        boxSizing: 'border-box',
        gap: 8,
        padding: '14px 16px 0',
        border: `2px solid ${choice.color}`,
        borderRadius: 8,
        background: nodeBg,
        color: theme.colors.text,
        fontFamily: theme.fonts.body,
        fontSize: theme.fontSizes[2],
        fontWeight: 600,
        textAlign: 'center',
      }}
    >
      <span
        title={choice.label}
        aria-label={choice.iconLabel}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: showIconLabel ? 6 : 0,
          width: showIconLabel ? undefined : 24,
          height: 24,
          flex: '0 0 auto',
          color: choice.color,
          lineHeight: 0,
        }}
      >
        {BrandIcon ? (
          <TechMark brand={BrandIcon} size={24} showTitle={false} />
        ) : Icon ? (
          <Icon size={24} strokeWidth={2} aria-hidden="true" />
        ) : null}
        {showIconLabel && (
          <span
            style={{
              fontFamily: theme.fonts.monospace,
              fontSize: theme.fontSizes[1],
              fontWeight: 600,
              lineHeight: '16px',
              whiteSpace: 'nowrap',
            }}
          >
            {choice.iconLabel}
          </span>
        )}
      </span>
      <span style={{ overflowWrap: 'anywhere' }}>{choice.name}</span>
    </div>
  );
}

function NodeStateSpecimen({ choice }: { choice: NodeStateChoice }) {
  const { theme } = useTheme();
  const nodeBg = theme.colors.backgroundSecondary ?? theme.colors.background;
  const component = choice.component;
  const primaryIcon = ICON_CHOICES.find((item) => item.construct === component.construct)?.Icon;
  const PrimaryIcon = primaryIcon;
  const constructColor = componentColor(component, 'pierre-dark');
  const issue = choice.state.issue;
  const proposed = choice.state.proposed === true;
  const removed = choice.state.removed === true;
  const working = choice.state.working === true;
  const proposalColor = theme.colors.warning ?? '#d4a017';
  const removedColor = '#6b7280';
  const workingColor = theme.colors.accent ?? theme.colors.primary ?? '#a78bfa';
  const issueColor =
    issue?.severity === 'error'
      ? (theme.colors.error ?? '#e5534b')
      : (theme.colors.warning ?? '#d4a017');
  const borderColor = removed
    ? removedColor
    : constructColor;
  const borderStyle = removed || proposed ? 'dashed' : 'solid';

  const stateMarker = (
    markerColor: string,
    Icon: LucideIcon,
    anchor: 'top-right' | 'bottom-right',
  ) => (
    <div
      title={choice.label}
      aria-label={choice.label}
      style={{
        position: 'absolute',
        zIndex: 2,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 26,
        height: 26,
        boxSizing: 'border-box',
        border: `2px solid ${markerColor}`,
        borderRadius: 5,
        background: nodeBg,
        color: markerColor,
        pointerEvents: 'none',
        ...(anchor === 'top-right'
          ? { top: -10, right: -8 }
          : { bottom: -8, right: -8 }),
      }}
    >
      <Icon size={14} strokeWidth={2} aria-hidden="true" />
    </div>
  );

  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        width: 250,
        height: 96,
        boxSizing: 'border-box',
        gap: 8,
        padding: '14px 16px 0',
        border: `${proposed ? 3 : 2}px ${borderStyle} ${borderColor}`,
        borderRadius: component.construct === 'external' ? 0 : 8,
        background: nodeBg,
        color: theme.colors.text,
        fontFamily: theme.fonts.body,
        fontSize: theme.fontSizes[2],
        fontWeight: 600,
        textAlign: 'center',
        opacity: removed ? 0.45 : 1,
        boxShadow: working
          ? `0 0 0 3px ${workingColor}55, 0 0 18px ${workingColor}44`
          : '0 1px 4px rgba(0,0,0,0.25)',
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 'auto',
          height: 24,
          flex: '0 0 auto',
          gap: 6,
          overflow: 'visible',
          color: constructColor,
          lineHeight: 1,
        }}
      >
        {PrimaryIcon && (
          <PrimaryIcon
            size={component.construct === 'function' ? 34 : 24}
            strokeWidth={2}
            aria-hidden="true"
          />
        )}
        <span
          style={{
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[1],
            fontWeight: 600,
            letterSpacing: 0.25,
            whiteSpace: 'nowrap',
          }}
        >
          {constructBadgeLabel(component).toUpperCase()}
        </span>
      </span>
      <span
        style={{
          color: proposed ? proposalColor : theme.colors.text,
          textDecoration: removed ? 'line-through' : undefined,
          overflowWrap: 'anywhere',
        }}
      >
        {component.name}
      </span>
      {working && <>{stateMarker(workingColor, WandSparkles, 'top-right')}</>}
      {issue && <>{stateMarker(issueColor, TriangleAlert, 'bottom-right')}</>}
      {proposed && <>{stateMarker(proposalColor, CirclePlus, 'top-right')}</>}
      {removed && <>{stateMarker(removedColor, CircleX, 'top-right')}</>}
    </div>
  );
}

function IconographyGallery() {
  const { theme } = useTheme();
  const [showConstructIconLabels, setShowConstructIconLabels] = useState(true);
  const [showOverrideIconLabels, setShowOverrideIconLabels] = useState(true);
  const [showSecondaryIconLabels, setShowSecondaryIconLabels] = useState(true);
  const [secondaryBadgePlacement, setSecondaryBadgePlacement] =
    useState<SecondaryBadgePlacement>('bottom-center');
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const border = theme.colors.border;

  return (
    <main
      style={{
        minHeight: '100vh',
        boxSizing: 'border-box',
        padding: 32,
        background: theme.colors.background,
        color: theme.colors.text,
      }}
    >
      <header style={{ maxWidth: 880, marginBottom: 28 }}>
        <h1 style={{ margin: '0 0 8px', fontSize: 22 }}>Subsystem node iconography</h1>
        <p style={{ margin: 0, color: muted, lineHeight: 1.55 }}>
          A visual-only study of replacing node labels with glyphs above the
          node name. Construct kinds and special node states are shown; the
          production node is unchanged.
        </p>
      </header>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          margin: '0 0 6px',
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16 }}>Construct kinds</h2>
        <button
          type="button"
          aria-pressed={showConstructIconLabels}
          aria-label="Toggle labels beside construct icons"
          onClick={() => setShowConstructIconLabels((visible) => !visible)}
          style={{
            padding: '6px 10px',
            border: `1px solid ${theme.colors.border}`,
            borderRadius: 6,
            background: theme.colors.backgroundSecondary ?? theme.colors.background,
            color: theme.colors.textSecondary,
            fontFamily: theme.fonts.monospace,
            fontSize: 11,
            cursor: 'pointer',
          }}
        >
          {showConstructIconLabels ? 'Icon + label' : 'Icon only'}
        </button>
      </div>
      <p style={{ maxWidth: 760, margin: '0 0 18px', color: muted, lineHeight: 1.5, fontSize: 12 }}>
        Toggle construct names inline with the icons; the node name stays below.
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
          gap: '24px 18px',
          alignItems: 'start',
          overflowX: 'auto',
          padding: '4px 8px 18px',
        }}
      >
        {ICON_CHOICES.map((choice) => (
          <div key={choice.construct}>
            <div
              style={{
                marginBottom: 10,
                color: muted,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 10,
              }}
            >
              {choice.label.toUpperCase()}
            </div>
          <NodeSpecimen choice={choice} showIconLabel={showConstructIconLabels} />
        </div>
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          margin: '28px 0 6px',
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16 }}>Primary badge overrides</h2>
        <button
          type="button"
          aria-pressed={showOverrideIconLabels}
          aria-label="Toggle labels beside primary override icons"
          onClick={() => setShowOverrideIconLabels((visible) => !visible)}
          style={{
            padding: '6px 10px',
            border: `1px solid ${theme.colors.border}`,
            borderRadius: 6,
            background: theme.colors.backgroundSecondary ?? theme.colors.background,
            color: theme.colors.textSecondary,
            fontFamily: theme.fonts.monospace,
            fontSize: 11,
            cursor: 'pointer',
          }}
        >
          {showOverrideIconLabels ? 'Icon + label' : 'Icon only'}
        </button>
      </div>
      <p style={{ maxWidth: 760, margin: '0 0 18px', color: muted, lineHeight: 1.5, fontSize: 12 }}>
        Framework stereotypes and custom entity kinds override the normal
        construct label. These candidates use the primary icon slot above the
        title.
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
          gap: '24px 18px',
          alignItems: 'start',
          padding: '4px 8px 18px',
        }}
      >
        {PRIMARY_OVERRIDE_CHOICES.map((choice) => (
          <div key={choice.label}>
            <div
              style={{
                marginBottom: 10,
                color: muted,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 10,
              }}
            >
              {choice.label}
            </div>
            <PrimaryOverrideSpecimen
              choice={choice}
              showIconLabel={showOverrideIconLabels}
            />
          </div>
        ))}
      </div>

      <h2 style={{ margin: '28px 0 6px', fontSize: 16 }}>Node state markers</h2>
      <p style={{ maxWidth: 760, margin: '0 0 18px', color: muted, lineHeight: 1.5, fontSize: 12 }}>
        These are state indicators, separate from both the primary construct
        label and secondary role/storage badges. Selection and file-match remain
        border-only.
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
          gap: '24px 18px',
          alignItems: 'start',
          padding: '4px 8px 18px',
        }}
      >
        {NODE_STATE_CHOICES.map((choice) => (
          <div key={choice.label}>
            <div
              style={{
                marginBottom: 10,
                color: muted,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 10,
              }}
            >
              {choice.label}
            </div>
            <NodeStateSpecimen choice={choice} />
          </div>
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          margin: '28px 0 6px',
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16 }}>Secondary badges</h2>
        <button
          type="button"
          aria-pressed={showSecondaryIconLabels}
          aria-label="Toggle labels beside secondary badge icons"
          onClick={() => setShowSecondaryIconLabels((visible) => !visible)}
          style={{
            padding: '6px 10px',
            border: `1px solid ${theme.colors.border}`,
            borderRadius: 6,
            background: theme.colors.backgroundSecondary ?? theme.colors.background,
            color: theme.colors.textSecondary,
            fontFamily: theme.fonts.monospace,
            fontSize: 11,
            cursor: 'pointer',
          }}
        >
          {showSecondaryIconLabels ? 'Icon + label' : 'Icon only'}
        </button>
      </div>
      <p style={{ maxWidth: 760, margin: '0 0 18px', color: muted, lineHeight: 1.5, fontSize: 12 }}>
        Compare icon treatments and placements for secondary signals. The
        combined store row shows how two badges sit together.
      </p>
      <div
        role="group"
        aria-label="Secondary badge placement"
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 18 }}
      >
        <span style={{ color: muted, fontSize: 11, marginRight: 4 }}>Placement</span>
        {SECONDARY_BADGE_PLACEMENTS.map(([placement, label]) => (
          <button
            key={placement}
            type="button"
            aria-pressed={secondaryBadgePlacement === placement}
            onClick={() => setSecondaryBadgePlacement(placement)}
            style={{
              padding: '5px 8px',
              border: `1px solid ${secondaryBadgePlacement === placement ? theme.colors.primary : theme.colors.border}`,
              borderRadius: 5,
              background:
                secondaryBadgePlacement === placement
                  ? `${theme.colors.primary}18`
                  : theme.colors.backgroundSecondary ?? theme.colors.background,
              color: secondaryBadgePlacement === placement ? theme.colors.primary : theme.colors.textSecondary,
              fontFamily: theme.fonts.monospace,
              fontSize: 10,
              cursor: 'pointer',
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 26, padding: '4px 8px 18px' }}>
        {SECONDARY_BADGE_CASES.map((item) => (
          <div key={item.label}>
            <div
              style={{
                marginBottom: 10,
                color: muted,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 10,
              }}
            >
              {item.label}
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
                gap: '18px 24px',
              }}
            >
              <div>
                <div style={{ marginBottom: 8, color: muted, fontSize: 10 }}>Current text</div>
                <SecondaryBadgeSpecimen
                  {...item}
                  mode="text"
                  placement={secondaryBadgePlacement}
                />
              </div>
              <div>
                <div style={{ marginBottom: 8, color: muted, fontSize: 10 }}>Icon candidate</div>
                <SecondaryBadgeSpecimen
                  {...item}
                  mode="icon"
                  showIconLabels={showSecondaryIconLabels}
                  placement={secondaryBadgePlacement}
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      <footer
        style={{
          marginTop: 12,
          paddingTop: 14,
          borderTop: `1px solid ${border}`,
          color: muted,
          fontSize: 11,
          lineHeight: 1.5,
        }}
      >
        Icon mapping is intentionally provisional. Each node name stays visible
        so the glyphs can be judged for recognition, not just visual polish.
      </footer>
    </main>
  );
}

/** Compare construct glyphs and special-case glyph ideas for subsystem nodes. */
export const CompareTreatments: Story = {
  render: () => <IconographyGallery />,
};
