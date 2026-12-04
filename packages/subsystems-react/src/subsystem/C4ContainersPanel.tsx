/**
 * C4ContainersPanel — sidebar overview of a C4 diagram's containers.
 *
 * The C4 counterpart to the subsystem graph's `ContainersPanel`: one row per
 * container and a bulk open/close header. A row behaves as a dropdown —
 * selecting it toggles the container's internals on the canvas and frames it,
 * with a chevron showing the open state. A container with no components is
 * select-only: it frames the box without a dropdown.
 *
 * The panel is pure chrome — the view owns the open set and the camera focus,
 * exactly as `SubsystemComponentGraph` owns its frame state.
 */

import { useTheme } from '@principal-ade/industry-theme';
import { ChevronRight, Component, Database, AppWindow, Unplug } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { C4Component, C4Container, C4DeploymentObservation } from './c4';
import { elementStanding, formatCheckedAgo } from './c4Deployment';
import type { C4ProviderControls, C4ProviderStatus } from './c4Deployment';
import { nodeKindIcon, nodeStyle, nodeTechnology } from './C4NodeCard';
import { TechMark, providerBrand, technologyBrand } from './techIcons';

/** One row height for containers and their members, so the dropdown stays tabular. */
const ROW_HEIGHT = 38;
/** A container row that also states its technology: two stacked lines. */
const STACKED_ROW_HEIGHT = 50;

export interface C4ContainerListItem {
  /** Element id — the container the canvas toggles and frames. */
  container: C4Container;
  /** Drawn with its internals laid out. */
  open: boolean;
  /** The authored C4 components inside this container, in model order. */
  members: readonly C4Component[];
}

export interface C4ContainersPanelProps {
  containers: readonly C4ContainerListItem[];
  /** The container last activated from this list. */
  activeId?: string | null;
  /** Toggle a container's internals and frame it. */
  onActivate: (id: string) => void;
  /** Frame a container that has nothing to expand. */
  onSelect: (id: string) => void;
  onOpenAll: () => void;
  onCloseAll: () => void;
  /**
   * Live-deployment observations keyed by `resourceKey`. Containers observed
   * running are grouped under the provider they run on.
   */
  deployments?: ReadonlyMap<string, C4DeploymentObservation>;
  /**
   * Connect / re-check controls, one strip per provider these containers are
   * declared on. Omit and no strip is drawn.
   */
  providers?: C4ProviderControls;
}

/** The providers these containers are declared on, in first-seen order. */
export function declaredProviders(containers: readonly C4ContainerListItem[]): string[] {
  const seen = new Set<string>();
  for (const item of containers) {
    const provider = item.container.deployment?.provider;
    if (provider) seen.add(provider);
  }
  return [...seen];
}

/**
 * One section of the list.
 *
 *   - `provider` — containers observed running there. Where it runs is the
 *     heading, so the rows need no per-row tag.
 *   - `proposed` — unconfirmed hypotheses running nowhere we have observed.
 *   - `settled`  — accepted (or rejected) and not observed running. Drawn
 *     first and without a heading: nothing about it needs calling out.
 */
export interface C4ContainerGroup {
  key: string;
  kind: 'settled' | 'provider' | 'proposed';
  /** The provider id, on a `provider` group. */
  provider?: string;
  items: C4ContainerListItem[];
}

/**
 * Group containers by where they are deployed.
 *
 * Only an observation that says `deployed` places a container under a
 * provider: one that is merely configured for Cloudflare is still a
 * hypothesis and stays under `proposed`. Order within a group is the caller's;
 * provider groups appear in first-seen order.
 */
export function groupContainersByDeployment(
  containers: readonly C4ContainerListItem[],
  deployments?: ReadonlyMap<string, C4DeploymentObservation>,
): C4ContainerGroup[] {
  const settled: C4ContainerListItem[] = [];
  const proposed: C4ContainerListItem[] = [];
  const providers = new Map<string, C4ContainerListItem[]>();
  for (const item of containers) {
    const deployment = item.container.deployment;
    const observation = deployment ? deployments?.get(deployment.resourceKey) : undefined;
    if (deployment && observation?.status === 'deployed') {
      const list = providers.get(deployment.provider) ?? [];
      list.push(item);
      providers.set(deployment.provider, list);
    } else if (elementStanding(item.container, observation) === 'proposed') {
      proposed.push(item);
    } else {
      settled.push(item);
    }
  }
  return [
    ...(settled.length > 0 ? [{ key: 'settled', kind: 'settled' as const, items: settled }] : []),
    ...[...providers].map(([provider, items]) => ({
      key: `provider:${provider}`,
      kind: 'provider' as const,
      provider,
      items,
    })),
    ...(proposed.length > 0 ? [{ key: 'proposed', kind: 'proposed' as const, items: proposed }] : []),
  ];
}

export function C4ContainersPanel({
  containers,
  activeId,
  onActivate,
  onSelect,
  onOpenAll,
  onCloseAll,
  deployments,
  providers,
}: C4ContainersPanelProps) {
  const { theme } = useTheme();
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const anyOpen = containers.some((c) => c.open);
  const anyClosed = containers.some((c) => !c.open);
  const bulkStyle = (enabled: boolean): CSSProperties => ({
    padding: '2px 8px',
    border: `1px solid ${theme.colors.border}`,
    borderRadius: 4,
    background: 'transparent',
    color: enabled ? theme.colors.textSecondary : muted,
    fontFamily: theme.fonts.monospace,
    fontSize: theme.fontSizes[0],
    cursor: enabled ? 'pointer' : 'default',
    opacity: enabled ? 1 : 0.5,
  });

  if (containers.length === 0) {
    return (
      <div style={{ padding: 16, color: theme.colors.textSecondary }}>No containers.</div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <style>{`
        .c4-containers-row {
          background: transparent;
          transition: background 120ms ease;
        }
        .c4-containers-row:hover {
          background: color-mix(in srgb, currentColor 8%, transparent);
        }
        .c4-containers-row[data-active='true'] {
          background: color-mix(in srgb, currentColor 12%, transparent);
        }
        .c4-containers-row[data-active='true']:hover {
          background: color-mix(in srgb, currentColor 16%, transparent);
        }
      `}</style>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '8px 12px',
          borderBottom: `1px solid ${theme.colors.border}`,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            flex: 1,
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[0],
            color: muted,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
          }}
        >
          {containers.length} {containers.length === 1 ? 'container' : 'containers'}
        </span>
        <button type="button" onClick={onOpenAll} disabled={!anyClosed} style={bulkStyle(anyClosed)}>
          Open all
        </button>
        <button type="button" onClick={onCloseAll} disabled={!anyOpen} style={bulkStyle(anyOpen)}>
          Close all
        </button>
      </div>
      {providers &&
        declaredProviders(containers).map((provider) => {
          const status = providers.status.get(provider);
          return status ? (
            <ProviderStrip key={provider} provider={provider} status={status} controls={providers} />
          ) : null;
        })}
      <ul
        role="list"
        aria-label="Containers"
        style={{ listStyle: 'none', margin: 0, padding: '6px 0', overflow: 'auto', minHeight: 0 }}
      >
        {groupContainersByDeployment(containers, deployments).map((group) => (
          <Fragment key={group.key}>
            <GroupHeading group={group} />
            {group.items.map((item) => {
              const canToggle = item.members.length > 0;
              return (
                <Fragment key={item.container.id}>
                  <ContainerRow
                    item={item}
                    active={item.container.id === activeId}
                    canToggle={canToggle}
                    onActivate={() =>
                      canToggle ? onActivate(item.container.id) : onSelect(item.container.id)
                    }
                  />
                  {item.open &&
                    item.members.map((member) => (
                      <ContainerMemberRow key={member.id} component={member} />
                    ))}
                </Fragment>
              );
            })}
          </Fragment>
        ))}
      </ul>
    </div>
  );
}

/**
 * The line above a group: the provider's mark and name for a deployed group,
 * or "Proposed". A settled group has none.
 */
/**
 * One provider's connection, above the list: connect when the host holds no
 * credential, otherwise when it last looked and a way to look again.
 */
function ProviderStrip({
  provider,
  status,
  controls,
}: {
  provider: string;
  status: C4ProviderStatus;
  controls: C4ProviderControls;
}) {
  const { theme } = useTheme();
  const [hover, setHover] = useState(false);
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const brand = providerBrand(provider);
  const name = brand?.name ?? provider;
  const ago = formatCheckedAgo(status.checkedAt);
  const detail = status.error
    ? status.error
    : !status.connected
      ? 'Not connected'
      : status.checking
        ? 'Checking…'
        : ago
          ? `Checked ${ago}`
          : 'Connected';
  const action = status.connected ? controls.onCheck : controls.onConnect;
  const actionLabel = status.connected ? 'Check now' : 'Connect';
  // Disconnecting throws the credential away, so it takes two clicks: the
  // first arms the button, and it disarms by itself if left alone.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  const onDisconnect = status.connected ? controls.onDisconnect : undefined;
  return (
    <div
      data-provider-strip={provider}
      data-provider-connected={status.connected}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 12px',
        borderBottom: `1px solid ${theme.colors.border}`,
        flexShrink: 0,
        fontFamily: theme.fonts.monospace,
        fontSize: theme.fontSizes[0],
      }}
    >
      {brand && <TechMark brand={brand} size={16} showTitle={false} />}
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <span style={{ color: theme.colors.text }}>
          {name}
          {status.connected && status.account ? (
            <span style={{ color: muted }}> · {status.account}</span>
          ) : null}
        </span>
        <span
          title={detail}
          style={{
            color: status.error ? theme.colors.error : muted,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {detail}
        </span>
      </span>
      {onDisconnect && (
        <button
          type="button"
          onClick={() => {
            if (!armed) return setArmed(true);
            setArmed(false);
            onDisconnect(provider);
          }}
          onBlur={() => setArmed(false)}
          aria-label={armed ? `Confirm disconnect: ${name}` : `Disconnect: ${name}`}
          title={armed ? 'Click again to remove the stored token' : `Disconnect ${name}`}
          style={{
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: armed ? '3px 8px' : 3,
            borderRadius: 4,
            border: `1px solid ${armed ? theme.colors.error : 'transparent'}`,
            background: 'transparent',
            color: armed ? theme.colors.error : muted,
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[0],
            cursor: 'pointer',
          }}
        >
          <Unplug size={13} aria-hidden="true" />
          {armed ? 'Remove?' : null}
        </button>
      )}
      {action && (
        <button
          type="button"
          disabled={status.checking}
          onClick={() => action(provider)}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          onFocus={() => setHover(true)}
          onBlur={() => setHover(false)}
          aria-label={`${actionLabel}: ${name}`}
          style={{
            flexShrink: 0,
            padding: '3px 10px',
            borderRadius: 4,
            border: `1px solid ${status.connected ? theme.colors.border : theme.colors.primary}`,
            background:
              hover && !status.checking
                ? `color-mix(in srgb, ${status.connected ? 'currentColor' : theme.colors.primary} 14%, transparent)`
                : 'transparent',
            color: status.connected ? theme.colors.textSecondary : theme.colors.primary,
            fontFamily: theme.fonts.monospace,
            fontSize: theme.fontSizes[0],
            cursor: status.checking ? 'default' : 'pointer',
            opacity: status.checking ? 0.5 : 1,
            transition: 'background 120ms ease',
          }}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

function GroupHeading({ group }: { group: C4ContainerGroup }) {
  const { theme } = useTheme();
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  if (group.kind === 'settled') return null;
  const brand = group.kind === 'provider' ? providerBrand(group.provider) : undefined;
  const label = group.kind === 'provider' ? brand?.name ?? group.provider! : 'Proposed';
  return (
    <li
      data-container-group={group.key}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '10px 12px 4px',
        fontFamily: theme.fonts.monospace,
        fontSize: theme.fontSizes[0],
        letterSpacing: 0.5,
        textTransform: 'uppercase',
        color: group.kind === 'proposed' ? '#e3b341' : theme.colors.textSecondary,
      }}
    >
      {brand && <TechMark brand={brand} size={16} showTitle={false} />}
      <span style={{ flex: 1 }}>{label}</span>
      <span style={{ color: muted }}>{group.items.length}</span>
    </li>
  );
}

function ContainerRow({
  item,
  active,
  canToggle,
  onActivate,
}: {
  item: C4ContainerListItem;
  active: boolean;
  canToggle: boolean;
  onActivate: () => void;
}) {
  const { theme } = useTheme();
  const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
  const { container, open } = item;
  const Icon = nodeKindIcon(container) ?? (container.containerKind === 'data-store' ? Database : AppWindow);
  const brand = technologyBrand(nodeTechnology(container) ?? container.containerKind);
  const technology = nodeTechnology(container)?.trim();

  return (
    <li
      className="c4-containers-row"
      data-active={active || undefined}
      style={
        {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          height: technology ? STACKED_ROW_HEIGHT : ROW_HEIGHT,
          boxSizing: 'border-box',
          padding: '0 12px',
        } as CSSProperties
      }
    >
      <button
        type="button"
        onClick={onActivate}
        aria-current={active || undefined}
        aria-expanded={canToggle ? open : undefined}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'grid',
          gridTemplateColumns: '18px minmax(0, 1fr) 12px',
          columnGap: 8,
          alignItems: 'center',
          padding: 0,
          border: 'none',
          background: 'transparent',
          color: theme.colors.text,
          textAlign: 'left',
          cursor: 'pointer',
          fontFamily: theme.fonts.body,
        }}
      >
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gridColumn: 1,
            gridRow: 1,
          }}
        >
          {brand ? (
            <span aria-hidden style={{ display: 'inline-flex', transform: 'translateY(2px)' }}>
              <TechMark brand={brand} size={16} showTitle={false} />
            </span>
          ) : (
            <Icon size={16} color={theme.colors.textSecondary} aria-hidden />
          )}
        </span>
        <span
          style={{
            gridColumn: 2,
            gridRow: 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 2,
            fontSize: theme.fontSizes[2],
            fontWeight: 600,
            lineHeight: 1.35,
            minWidth: 0,
          }}
        >
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {container.label}
          </span>
          {technology && (
            // The technology under the name, as on the card's top row. It is what
            // tells apart two containers that share a label (a Worker and the
            // bucket named after it).
            <span
              data-container-technology
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                lineHeight: 1.2,
                color: muted,
                fontFamily: theme.fonts.monospace,
                fontSize: theme.fontSizes[0],
                fontWeight: 400,
                letterSpacing: 0.4,
                textTransform: 'uppercase',
              }}
            >
              {technology}
            </span>
          )}
        </span>
        {canToggle && (
          <ChevronRight
            size={12}
            aria-hidden
            style={{
              gridColumn: 3,
              gridRow: 1,
              justifySelf: 'center',
              color: muted,
              transform: open ? 'rotate(90deg)' : undefined,
              transition: 'transform 120ms ease',
            }}
          />
        )}
      </button>
    </li>
  );
}

/** One authored component under an opened container — the dropdown's rows. */
function ContainerMemberRow({ component }: { component: C4Component }) {
  const { theme } = useTheme();
  const style = nodeStyle(component, theme);
  return (
    <li
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 7,
        height: ROW_HEIGHT,
        boxSizing: 'border-box',
        padding: '0 12px 0 28px',
        color: theme.colors.textSecondary,
      }}
    >
      <Component size={12} color={style.color} aria-hidden />
      <span
        style={{
          minWidth: 0,
          fontSize: theme.fontSizes[1],
          fontFamily: theme.fonts.body,
          lineHeight: 1.4,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {component.label}
      </span>
    </li>
  );
}
