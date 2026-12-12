import { afterEach, describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { Window } from 'happy-dom';
import { cleanup, fireEvent, render } from '@testing-library/react/pure';
import { ThemeProvider, defaultEditorTheme } from '@principal-ade/industry-theme';
import { C4NodeCard, deploymentSummary } from './C4NodeCard';
import { elementDeployment, elementStanding, resolveDeploymentView, safeExternalUrl } from './c4Deployment';
import type { C4DeploymentLinkKind } from './c4Deployment';
import type { C4Container, C4Deployment, C4DeploymentObservation } from './c4';

// Bun's happy-dom test environment isn't registered, so wire the DOM
// primitives React DOM needs before rendering.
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

const DEPLOYMENT: C4Deployment = {
  resourceKey: 'cloudflare:worker:topic-share',
  provider: 'cloudflare',
  resourceType: 'worker',
  name: 'topic-share',
  source: { tool: 'wrangler', file: 'wrangler.jsonc', pointer: '' },
};

const OBSERVED: C4DeploymentObservation = {
  resourceKey: DEPLOYMENT.resourceKey,
  status: 'deployed',
  liveUrls: ['https://topic-share.example.workers.dev'],
  consoleUrl: 'https://dash.cloudflare.com/example',
  observedAt: '2026-11-29T00:00:00.000Z',
  source: 'cloudflare-api',
};

describe('safeExternalUrl', () => {
  test('passes http(s) and rejects everything else', () => {
    expect(safeExternalUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeExternalUrl('http://localhost:8787')).toBe('http://localhost:8787/');
    expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('file:///etc/passwd')).toBeUndefined();
    expect(safeExternalUrl('not a url')).toBeUndefined();
    expect(safeExternalUrl(undefined)).toBeUndefined();
  });
});

describe('resolveDeploymentView', () => {
  test('no observation is configured-only, with nowhere to go', () => {
    const view = resolveDeploymentView(DEPLOYMENT, undefined);
    expect(view.phase).toBe('configured');
    expect(view.liveUrl).toBeUndefined();
    expect(view.consoleUrl).toBeUndefined();
  });

  test('a failed check reads as configured, never as not-found', () => {
    const view = resolveDeploymentView(DEPLOYMENT, { ...OBSERVED, status: 'unknown' });
    expect(view.phase).toBe('configured');
    // No live link for something we could not confirm; the console still helps.
    expect(view.liveUrl).toBeUndefined();
    expect(view.consoleUrl).toBe('https://dash.cloudflare.com/example');
  });

  test('deployed offers the first usable live URL', () => {
    const view = resolveDeploymentView(DEPLOYMENT, {
      ...OBSERVED,
      liveUrls: ['javascript:alert(1)', 'https://share.example.com'],
    });
    expect(view.phase).toBe('deployed');
    expect(view.liveUrl).toBe('https://share.example.com/');
  });

  test('not-found drops the live URL', () => {
    const view = resolveDeploymentView(DEPLOYMENT, { ...OBSERVED, status: 'not-found' });
    expect(view.phase).toBe('not-found');
    expect(view.liveUrl).toBeUndefined();
  });
});

describe('deploymentSummary', () => {
  test('says which of the three states the badge is in', () => {
    expect(deploymentSummary(resolveDeploymentView(DEPLOYMENT, undefined))).toBe(
      'Configured for Cloudflare in wrangler.jsonc · worker topic-share · live state not checked',
    );
    expect(deploymentSummary(resolveDeploymentView(DEPLOYMENT, OBSERVED))).toContain(
      'Deployed on Cloudflare',
    );
    expect(
      deploymentSummary(resolveDeploymentView(DEPLOYMENT, { ...OBSERVED, status: 'not-found' })),
    ).toContain('not found');
  });
});

const NODE: C4Container = {
  kind: 'container',
  id: 'container:topic-share',
  label: 'topic-share',
  containerKind: 'application',
  technology: 'Cloudflare Worker',
  state: 'proposed',
  deployment: DEPLOYMENT,
};

function renderCard(
  observation: C4DeploymentObservation | undefined,
  onOpen?: (kind: C4DeploymentLinkKind, url: string) => void,
  onClick?: () => void,
) {
  return render(
    createElement(
      ThemeProvider,
      { theme: defaultEditorTheme },
      createElement(C4NodeCard, {
        node: NODE,
        onClick,
        deploymentView: resolveDeploymentView(DEPLOYMENT, observation),
        onOpenDeployment: onOpen,
      }),
    ),
  );
}

describe('C4NodeCard deployment badge', () => {
  test('a card with no deployment draws no badge', () => {
    const { container } = render(
      createElement(
        ThemeProvider,
        { theme: defaultEditorTheme },
        createElement(C4NodeCard, { node: { ...NODE, deployment: undefined } }),
      ),
    );
    expect(container.querySelector('[data-deployment-phase]')).toBeNull();
  });

  test('configured-only shows the provider mark and no links', () => {
    const { container } = renderCard(undefined, () => {});
    const badge = container.querySelector('[data-deployment-phase]')!;
    expect(badge.getAttribute('data-deployment-phase')).toBe('configured');
    expect(badge.querySelector('[aria-label="Cloudflare"]')).not.toBeNull();
    expect(badge.querySelectorAll('button')).toHaveLength(0);
  });

  test('deployed offers live and console links, and a click does not select the card', () => {
    const opened: Array<[string, string]> = [];
    let selected = 0;
    const { getByLabelText } = renderCard(
      OBSERVED,
      (kind, url) => opened.push([kind, url]),
      () => {
        selected += 1;
      },
    );
    fireEvent.click(getByLabelText('Open live deployment'));
    fireEvent.click(getByLabelText('Open in Cloudflare'));
    expect(opened).toEqual([
      ['live', 'https://topic-share.example.workers.dev/'],
      ['console', 'https://dash.cloudflare.com/example'],
    ]);
    expect(selected).toBe(0);
  });

  test('without a host opener the mark is drawn but nothing is clickable', () => {
    const { container } = renderCard(OBSERVED);
    const badge = container.querySelector('[data-deployment-phase="deployed"]')!;
    expect(badge.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('elementStanding', () => {
  test('a proposed container observed running is deployed, not proposed', () => {
    expect(elementStanding(NODE, OBSERVED)).toBe('deployed');
  });

  test('anything short of an observed deployment leaves it proposed', () => {
    expect(elementStanding(NODE, undefined)).toBe('proposed');
    expect(elementStanding(NODE, { ...OBSERVED, status: 'unknown' })).toBe('proposed');
    expect(elementStanding(NODE, { ...OBSERVED, status: 'not-found' })).toBe('proposed');
    // An observation of some other resource proves nothing about this one.
    expect(elementStanding(NODE, { ...OBSERVED, resourceKey: 'cloudflare:worker:other' })).toBe(
      'proposed',
    );
    expect(elementStanding({ ...NODE, deployment: undefined }, OBSERVED)).toBe('proposed');
  });

  test('a human decision is never overridden', () => {
    expect(elementStanding({ ...NODE, state: 'accepted' }, OBSERVED)).toBe('accepted');
    expect(elementStanding({ ...NODE, state: 'rejected' }, OBSERVED)).toBe('rejected');
  });
});

describe('C4NodeCard border', () => {
  const borderOf = (observation: C4DeploymentObservation | undefined) =>
    (renderCard(observation).container.firstElementChild as HTMLElement).style.border;

  test('dashed while proposed, solid once observed running', () => {
    expect(borderOf(undefined)).toContain('dashed');
    expect(borderOf({ ...OBSERVED, status: 'not-found' })).toContain('dashed');
    expect(borderOf(OBSERVED)).toContain('solid');
  });
});

describe('an external system that names a resource', () => {
  const RESOURCE = {
    resourceKey: 'github:app:acme-review-bot',
    provider: 'github',
    resourceType: 'app',
    name: 'acme-review-bot',
  };

  test('carries it as its anchor', () => {
    expect(
      elementDeployment({
        id: 'gh',
        kind: 'external-system',
        label: 'Review bot',
        state: 'accepted',
        rationale: '',
        resource: RESOURCE,
      } as Parameters<typeof elementDeployment>[0]),
    ).toEqual(RESOURCE);
  });

  test('offers the page its name determines, with no observation', () => {
    const view = resolveDeploymentView(RESOURCE, undefined);
    expect(view.phase).toBe('configured');
    expect(view.consoleUrl).toBe('https://github.com/apps/acme-review-bot');
    expect(view.liveUrl).toBeUndefined();
  });

  test('an observed page wins over the derived one', () => {
    const view = resolveDeploymentView(RESOURCE, {
      resourceKey: RESOURCE.resourceKey,
      status: 'deployed',
      consoleUrl: 'https://github.com/organizations/acme/settings/apps/acme-review-bot',
      observedAt: '2026-12-08T00:00:00Z',
      source: 'github-api',
    });
    expect(view.consoleUrl).toBe('https://github.com/organizations/acme/settings/apps/acme-review-bot');
  });
});
