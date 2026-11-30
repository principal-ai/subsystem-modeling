import { afterEach, describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react/pure';
import { ReactFlowProvider, type Node, type NodeProps } from '@xyflow/react';
import { ThemeProvider, defaultEditorTheme } from '@principal-ade/industry-theme';
import { Window } from 'happy-dom';
import { HOST_PROPOSAL_COLOR, type SubsystemComponent, type SubsystemGraphNodeData } from './model';
import { SubsystemCallbacksProvider, SubsystemComponentNode } from './nodes';

const dom = new Window();
const globals = globalThis as unknown as Record<string, unknown>;
globals.window = dom;
globals.document = dom.document;
globals.navigator = dom.navigator;
globals.HTMLElement = dom.HTMLElement;
globals.Node = dom.Node;
globals.Element = dom.Element;
globals.Event = dom.Event;
globals.getComputedStyle = dom.getComputedStyle.bind(dom);
globals.requestAnimationFrame = dom.requestAnimationFrame.bind(dom);
globals.cancelAnimationFrame = dom.cancelAnimationFrame.bind(dom);
globals.localStorage = dom.localStorage;
globals.matchMedia = dom.matchMedia.bind(dom);

afterEach(cleanup);

const PURL = 'pkg:github/story/node-iconography';

function component(overrides: Partial<SubsystemComponent> = {}): SubsystemComponent {
  return {
    alias: 'entry',
    name: 'submitOrder',
    construct: 'function',
    file: 'src/orders/submit.ts',
    purl: PURL,
    symbol: 'submitOrder',
    ...overrides,
  };
}

function renderNode(
  c: SubsystemComponent,
  data: Partial<SubsystemGraphNodeData> = {},
) {
  const props = {
    data: { component: c, ...data },
    selected: false,
    width: 250,
    height: 96,
  } as unknown as NodeProps<Node<SubsystemGraphNodeData, 'subsystem-component'>>;
  return render(
    createElement(
      ReactFlowProvider,
      null,
      createElement(
        ThemeProvider,
        { theme: defaultEditorTheme },
        createElement(
          SubsystemCallbacksProvider,
          { value: {} },
          createElement(SubsystemComponentNode, props),
        ),
      ),
    ),
  );
}

describe('SubsystemComponentNode iconography', () => {
  test('renders the construct icon and uppercase label above the name', () => {
    const { container, getByText } = renderNode(component({ construct: 'class', name: 'OrderService', symbol: undefined }));
    expect(getByText('CLASS')).not.toBeNull();
    expect(container.textContent?.replace(/\u200b/g, '')).toContain('OrderService');
    expect(container.querySelector('.lucide-class-glyph')).not.toBeNull();
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.justifyContent).toBe('flex-start');
    expect(root.style.padding).toContain('14px');
    expect(root.style.gap).toBe('8px');
  });

  test('uses the reviewed glyphs for function, interface, store, and external', () => {
    const fn = renderNode(component());
    expect(fn.container.querySelector('.lucide-function-letter')).not.toBeNull();
    cleanup();

    const iface = renderNode(component({ construct: 'interface', name: 'OrderRepository' }));
    expect(iface.container.querySelector('.lucide-unplug')).not.toBeNull();
    cleanup();

    const store = renderNode(component({ construct: 'store', name: 'orderStore' }));
    expect(store.container.querySelector('.lucide-layers')).not.toBeNull();
    cleanup();

    const external = renderNode(component({ construct: 'external', name: 'PaymentProvider', file: '' }));
    expect(external.container.querySelector('.lucide-network')).not.toBeNull();
    expect((external.container.firstElementChild as HTMLElement).style.borderRadius).toBe('0px');
  });

  test('framework stereotypes use the official mark and authored label', () => {
    const { container, getByText } = renderNode(component({
      name: 'CheckoutButton',
      framework: 'react',
      stereotype: 'component',
    }));
    expect(container.querySelector('[aria-label="React"]')).not.toBeNull();
    expect(getByText('REACT · COMPONENT')).not.toBeNull();
  });

  test('custom entities use their kind glyph and label', () => {
    const { container, getByText } = renderNode(component({
      name: 'ReviewAgent',
      construct: 'custom_entity',
      entityKind: 'agent',
      file: '',
    }));
    expect(container.querySelector('.lucide-bot')).not.toBeNull();
    expect(getByText('AGENT')).not.toBeNull();
  });

  test('secondary role and storage badges keep icon plus label on the bottom cluster', () => {
    const { getByLabelText } = renderNode(component({
      name: 'orderStore',
      construct: 'store',
      role: 'service',
      declaration: { kind: 'store', storage: 'memory', properties: [] },
    }));
    const memory = getByLabelText('memory');
    const service = getByLabelText('service');
    expect(memory.querySelector('.lucide-memory-stick')).not.toBeNull();
    expect(service.querySelector('.lucide-workflow')).not.toBeNull();
    expect(memory.parentElement).toBe(service.parentElement);
    expect((memory.parentElement as HTMLElement).style.transform).toBe('translateX(-50%)');
  });

  test('working, proposed, and removed markers sit above the top-right corner', () => {
    const working = renderNode(component(), { working: true });
    const workingMarker = working.getByLabelText('working') as HTMLElement;
    expect(workingMarker.style.top).toBe('-10px');
    expect(workingMarker.style.right).toBe('-8px');
    expect(workingMarker.style.width).toBe('26px');
    cleanup();

    const proposed = renderNode(component({ name: 'newOrderFlow', symbol: undefined }), { proposed: true });
    // A proposed component reads as added: the same green + badge a new trail carries.
    const proposedMarker = proposed.getByLabelText('Added component') as HTMLElement;
    expect(proposedMarker.querySelector('.lucide-plus')).not.toBeNull();
    expect(proposedMarker.style.top).toBe('-10px');
    const root = proposed.container.firstElementChild as HTMLElement;
    const primary = proposed.getByLabelText('function') as HTMLElement;
    expect(root.style.border).toContain(primary.style.color);
    expect(root.style.border).not.toContain(HOST_PROPOSAL_COLOR);
    const proposedName = root.children[2] as HTMLElement;
    expect(proposedName.textContent?.replace(/\u200b/g, '')).toBe('newOrderFlow()');
    expect(proposedName.style.color).toBe(HOST_PROPOSAL_COLOR);
    cleanup();

    const removed = renderNode(component({ name: 'legacyCheckout' }), { removed: true });
    const removedMarker = removed.getByLabelText('Removed component') as HTMLElement;
    expect(removedMarker.querySelector('.lucide-minus')).not.toBeNull();
    expect(removedMarker.style.top).toBe('-10px');
  });

  test('the change marker is the trail badge at node scale: + added, − removed, a dot for changed', () => {
    const added = renderNode(component(), { change: 'added' });
    const addedMarker = added.getByLabelText('Added component') as HTMLElement;
    expect(addedMarker.querySelector('.lucide-plus')).not.toBeNull();
    cleanup();
    const removed = renderNode(component(), { change: 'removed' });
    const removedMarker = removed.getByLabelText('Removed component') as HTMLElement;
    expect(removedMarker.querySelector('.lucide-minus')).not.toBeNull();
    cleanup();
    const changed = renderNode(component(), { change: 'changed' });
    const changedMarker = changed.getByLabelText('Changed component') as HTMLElement;
    expect(changedMarker.querySelector('svg')).toBeNull(); // a plain dot, no glyph
    // Three changes, three colours.
    expect(new Set([addedMarker, removedMarker, changedMarker].map((m) => m.style.background)).size).toBe(3);
  });

  test('an explicit change wins over the older flags, and moves left while the working marker holds the corner', () => {
    const { getByLabelText, queryByLabelText } = renderNode(component(), {
      proposed: true,
      working: true,
      change: 'removed',
    });
    expect(queryByLabelText('Added component')).toBeNull();
    const marker = getByLabelText('Removed component') as HTMLElement;
    expect(marker.style.left).toBe('-8px');
    expect(marker.style.right).toBe('');
  });

  test('a component with no change and no flags has no change marker', () => {
    const { queryByLabelText } = renderNode(component());
    for (const label of ['Added component', 'Removed component', 'Changed component']) {
      expect(queryByLabelText(label)).toBeNull();
    }
  });

  test('issue marker stays bottom-right without changing the border style', () => {
    const { container, getByLabelText } = renderNode(component({ construct: 'interface' }), {
      issue: { severity: 'error', rung: 'type', count: 1 },
    });
    const marker = getByLabelText('issue') as HTMLElement;
    expect(marker.style.bottom).toBe('-8px');
    expect(marker.style.right).toBe('-8px');
    expect(marker.querySelector('.lucide-triangle-alert')).not.toBeNull();
    expect((container.firstElementChild as HTMLElement).style.border).toContain('solid');
  });

  test('deprecated badge remains interactive and opens removal provenance', () => {
    const { getByRole } = renderNode(component({ deprecated: true, removedIn: { commit: 'abc1234' } }));
    fireEvent.click(getByRole('button', { name: /Deprecated/ }));
    expect(getByRole('dialog', { name: 'Removal provenance' })).not.toBeNull();
  });
});
