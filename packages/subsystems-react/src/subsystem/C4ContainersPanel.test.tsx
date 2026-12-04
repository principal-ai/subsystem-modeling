import { afterEach, describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { Window } from 'happy-dom';
import { cleanup, fireEvent, render } from '@testing-library/react/pure';
import { ThemeProvider, defaultEditorTheme } from '@principal-ade/industry-theme';
import {
  C4ContainersPanel,
  groupContainersByDeployment,
  type C4ContainerListItem,
} from './C4ContainersPanel';
import type { C4DeploymentObservation } from './c4';

// Bun's happy-dom test environment isn't registered (no @happy-dom/global-
// registrator), so wire the DOM primitives React DOM needs before rendering.
const dom = new Window();
const globals = globalThis as unknown as Record<string, unknown>;
globals.window = dom;
globals.document = dom.document;
globals.navigator = dom.navigator;
globals.HTMLElement = dom.HTMLElement;
globals.customElements = dom.customElements;
globals.Node = dom.Node;
globals.Element = dom.Element;
globals.Event = dom.Event;
globals.getComputedStyle = dom.getComputedStyle.bind(dom);
globals.requestAnimationFrame = dom.requestAnimationFrame.bind(dom);
globals.cancelAnimationFrame = dom.cancelAnimationFrame.bind(dom);
globals.localStorage = dom.localStorage;
globals.matchMedia = dom.matchMedia.bind(dom);

afterEach(cleanup);

const ITEMS: C4ContainerListItem[] = [
  {
    container: {
      kind: 'container',
      id: 'container:host',
      label: 'Host',
      containerKind: 'application',
      technology: 'Bun',
      state: 'accepted',
    },
    open: false,
    members: [
      {
        kind: 'component',
        id: 'component:host-api',
        label: 'Host API',
        container: 'container:host',
        technology: 'Bun',
        state: 'accepted',
      },
    ],
  },
  {
    container: {
      kind: 'container',
      id: 'container:store',
      label: 'Session store',
      containerKind: 'data-store',
      technology: 'SQLite',
      state: 'proposed',
    },
    open: true,
    members: [],
  },
];

function renderPanel(items: C4ContainerListItem[], handlers = {}) {
  const props = {
    containers: items,
    activeId: null,
    onActivate: () => {},
    onSelect: () => {},
    onOpenAll: () => {},
    onCloseAll: () => {},
    ...handlers,
  };
  return render(
    createElement(
      ThemeProvider,
      { theme: defaultEditorTheme },
      createElement(C4ContainersPanel as never, props as never),
    ),
  );
}

describe('C4ContainersPanel', () => {
  test('lists every container and its state', () => {
    const view = renderPanel(ITEMS);
    expect(view.getByText('2 containers')).toBeTruthy();
    expect(view.getByText('Host')).toBeTruthy();
    expect(view.getByText('Session store')).toBeTruthy();
    // The proposed container sits under a Proposed heading; the accepted one
    // needs no heading and is listed first.
    expect(view.getByText('Proposed')).toBeTruthy();
    const labels = [...view.container.querySelectorAll('li')].map((li) => li.textContent);
    expect(labels[0]).toContain('Host');
    expect(labels[1]).toContain('Proposed');
    expect(labels[2]).toContain('Session store');
    expect(view.queryByText('Host API')).toBeNull();
    const row = view.getByText('Host').closest('li');
    expect(row?.className).toContain('c4-containers-row');
    expect(row?.hasAttribute('title')).toBe(false);
    expect(row?.querySelector('button')?.hasAttribute('title')).toBe(false);
  });

  test('an open container lists its components', () => {
    const view = renderPanel([{ ...ITEMS[0]!, open: true }]);
    expect(view.getByText('Host API')).toBeTruthy();
    expect(view.queryByText('No components')).toBeNull();
  });

  test('activating a row opens/frames that container', () => {
    const activated: string[] = [];
    const view = renderPanel(ITEMS, { onActivate: (id: string) => activated.push(id) });
    fireEvent.click(view.getByRole('button', { name: /^Host/ }));
    expect(activated).toEqual(['container:host']);
  });

  test('rows with members are dropdowns; empty rows are select-only', () => {
    const view = renderPanel(ITEMS);
    const closed = view.getByRole('button', { name: /^Host/ });
    expect(closed.getAttribute('aria-expanded')).toBe('false');
    const empty = view.getByRole('button', { name: /^Session store/ });
    expect(empty.hasAttribute('aria-expanded')).toBe(false);
  });

  test('selecting an empty container frames it without toggling', () => {
    let selected = '';
    let activated = 0;
    const view = renderPanel(ITEMS, {
      onSelect: (id: string) => {
        selected = id;
      },
      onActivate: () => {
        activated += 1;
      },
    });
    fireEvent.click(view.getByRole('button', { name: /^Session store/ }));
    expect(selected).toBe('container:store');
    expect(activated).toBe(0);
  });

  test('bulk controls reflect the open set and invoke their handlers', () => {
    const opened: string[] = [];
    const closed: string[] = [];
    const view = renderPanel(ITEMS, {
      onOpenAll: () => opened.push('open'),
      onCloseAll: () => closed.push('close'),
    });
    fireEvent.click(view.getByRole('button', { name: 'Open all' }));
    fireEvent.click(view.getByRole('button', { name: 'Close all' }));
    expect(opened).toEqual(['open']);
    expect(closed).toEqual(['close']);
  });

  test('an empty model says so instead of drawing an empty list', () => {
    const view = renderPanel([]);
    expect(view.getByText('No containers.')).toBeTruthy();
  });
});

describe('groupContainersByDeployment', () => {
  const worker = (name: string, state: 'proposed' | 'accepted' = 'proposed'): C4ContainerListItem => ({
    container: {
      kind: 'container',
      id: `container:${name}`,
      label: name,
      containerKind: 'application',
      technology: 'Cloudflare Worker',
      state,
      deployment: {
        resourceKey: `cloudflare:worker:${name}`,
        provider: 'cloudflare',
        resourceType: 'worker',
        name,
      },
    },
    open: false,
    members: [],
  });
  const observed = (name: string, status: C4DeploymentObservation['status']) =>
    [
      `cloudflare:worker:${name}`,
      {
        resourceKey: `cloudflare:worker:${name}`,
        status,
        observedAt: '2026-11-29T00:00:00.000Z',
        source: 'cloudflare-api',
      },
    ] as const;

  test('observed-running containers group under their provider; the rest are proposed', () => {
    const groups = groupContainersByDeployment(
      [worker('live'), worker('declared'), worker('missing'), worker('unchecked')],
      new Map([observed('live', 'deployed'), observed('missing', 'not-found'), observed('unchecked', 'unknown')]),
    );
    expect(groups.map((g) => [g.kind, g.provider, g.items.map((i) => i.container.label)])).toEqual([
      ['provider', 'cloudflare', ['live']],
      ['proposed', undefined, ['declared', 'missing', 'unchecked']],
    ]);
  });

  test('an accepted container that is running still groups by where it runs', () => {
    const groups = groupContainersByDeployment(
      [worker('live', 'accepted'), worker('idle', 'accepted')],
      new Map([observed('live', 'deployed')]),
    );
    expect(groups.map((g) => [g.kind, g.items.map((i) => i.container.label)])).toEqual([
      ['settled', ['idle']],
      ['provider', ['live']],
    ]);
  });

  test('with no observations nothing is under a provider', () => {
    expect(groupContainersByDeployment([worker('a')]).map((g) => g.kind)).toEqual(['proposed']);
  });

  test('the panel draws the provider heading with its mark, and no per-row tags', () => {
    const view = renderPanel([worker('live'), worker('declared')], {
      deployments: new Map([observed('live', 'deployed')]),
    });
    const heading = view.container.querySelector('[data-container-group="provider:cloudflare"]')!;
    expect(heading.textContent).toContain('Cloudflare');
    expect(heading.querySelector('[aria-label="Cloudflare"]')).not.toBeNull();
    expect(view.queryByText('deployed')).toBeNull();
    expect(view.queryByText('proposed')).toBeNull();
    expect(view.getByText('Proposed')).toBeTruthy();
  });
});

describe('C4ContainersPanel provider strip', () => {
  const worker: C4ContainerListItem = {
    container: {
      kind: 'container',
      id: 'container:api',
      label: 'api',
      containerKind: 'application',
      technology: 'Cloudflare Worker',
      state: 'proposed',
      deployment: {
        resourceKey: 'cloudflare:worker:api',
        provider: 'cloudflare',
        resourceType: 'worker',
        name: 'api',
      },
    },
    open: false,
    members: [],
  };

  test('offers Connect for a declared provider the host holds no credential for', () => {
    const calls: string[] = [];
    const view = renderPanel([worker], {
      providers: {
        status: new Map([['cloudflare', { connected: false }]]),
        onConnect: (provider: string) => calls.push(provider),
      },
    });
    const strip = view.container.querySelector('[data-provider-strip="cloudflare"]')!;
    expect(strip.textContent).toContain('Not connected');
    fireEvent.click(view.getByLabelText('Connect: Cloudflare'));
    expect(calls).toEqual(['cloudflare']);
  });

  test('once connected it shows the account and re-checks instead', () => {
    const calls: string[] = [];
    const view = renderPanel([worker], {
      providers: {
        status: new Map([
          ['cloudflare', { connected: true, account: 'Acme', checkedAt: new Date().toISOString() }],
        ]),
        onConnect: () => calls.push('connect'),
        onCheck: (provider: string) => calls.push(`check:${provider}`),
      },
    });
    const strip = view.container.querySelector('[data-provider-strip="cloudflare"]')!;
    expect(strip.textContent).toContain('Acme');
    expect(strip.textContent).toContain('Checked just now');
    fireEvent.click(view.getByLabelText('Check now: Cloudflare'));
    expect(calls).toEqual(['check:cloudflare']);
  });

  test('disconnect takes two clicks and is only offered when connected', () => {
    const calls: string[] = [];
    const controls = (connected: boolean) => ({
      providers: {
        status: new Map([['cloudflare', { connected }]]),
        onDisconnect: (provider: string) => calls.push(provider),
      },
    });
    const off = renderPanel([worker], controls(false));
    expect(off.queryByLabelText('Disconnect: Cloudflare')).toBeNull();
    cleanup();
    const view = renderPanel([worker], controls(true));
    fireEvent.click(view.getByLabelText('Disconnect: Cloudflare'));
    expect(calls).toEqual([]);
    fireEvent.click(view.getByLabelText('Confirm disconnect: Cloudflare'));
    expect(calls).toEqual(['cloudflare']);
  });

  test('draws nothing for a provider the host cannot check, or with no controls', () => {
    const none = renderPanel([worker]);
    expect(none.container.querySelector('[data-provider-strip]')).toBeNull();
    cleanup();
    const unsupported = renderPanel([worker], { providers: { status: new Map() } });
    expect(unsupported.container.querySelector('[data-provider-strip]')).toBeNull();
  });
});

describe('C4ContainersPanel technology', () => {
  test('each row names its technology under the label', () => {
    const view = renderPanel(ITEMS);
    const row = view.getByText('Host').closest('li')!;
    expect(row.querySelector('[data-container-technology]')?.textContent).toBe('Bun');
  });
});
