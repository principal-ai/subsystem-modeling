import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import { ThemeProvider, defaultEditorTheme } from '@principal-ade/industry-theme';
import { SubsystemComponentGraph, type SubsystemComponentGraphProps } from './SubsystemComponentGraph';
import { StackedTrailPanel, type StackedTrailPanelProps } from './StackedTrailPanel';

const components: SubsystemComponentGraphProps['components'] = [
  { alias: 'entry', name: 'Entry', construct: 'function', file: 'src/entry.ts', purl: 'pkg:github/test/app' },
  { alias: 'store', name: 'Store', construct: 'function', file: 'src/store.ts', purl: 'pkg:github/test/app' },
];
const step = { from: 'entry', to: 'store', mechanism: 'calls' as const, file: 'src/entry.ts', purl: 'pkg:github/test/app', symbol: 'Entry' };
const trails: NonNullable<SubsystemComponentGraphProps['trails']> = [
  { id: 'request', title: 'Request flow', steps: [{ ...step, annotation: 'The entry asks the store.' }, step] },
  { id: 'reply', title: 'Reply flow', steps: [step] },
];

function dom(markup: string) {
  const window = new Window();
  window.document.body.innerHTML = markup;
  return window.document.body;
}

function renderPanel(props: Partial<StackedTrailPanelProps>) {
  return dom(
    renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: defaultEditorTheme },
        createElement(StackedTrailPanel, {
          trails,
          trailId: 'request',
          stepIndex: null,
          componentByAlias: new Map(components.map((component) => [component.alias, component])),
          onShowTrail: () => {},
          onShowStep: () => {},
          ...props,
        }),
      ),
    ),
  );
}

const buttons = (body: ReturnType<typeof dom>) =>
  [...body.querySelectorAll('button')].map((button) => [button.textContent, button.hasAttribute('disabled')]);

describe('stacked trail panel', () => {
  test('opens on the trail as a whole, with nothing before it and Start to its first step', () => {
    const body = renderPanel({ description: 'What the model is about.' });
    expect(body.querySelector('h3')?.textContent).toBe('Request flow');
    expect(body.textContent).toContain('Trail 1 of 2 · 2 steps');
    expect(body.textContent).toContain('What the model is about.');
    expect(buttons(body)).toEqual([['Previous', true], ['Start', false]]);
  });

  test('shows one step: its note, the hop by component name, and where it is in the trail', () => {
    const body = renderPanel({ stepIndex: 0 });
    expect(body.textContent).toContain('Trail 1 of 2 · Step 1 of 2');
    expect(body.textContent).toContain('The entry asks the store.');
    expect(body.textContent).toContain('Entry calls Store');
    expect(buttons(body)).toEqual([['Previous', false], ['Next', false]]);
  });

  test('the last step of the last trail has nowhere to go next', () => {
    const body = renderPanel({ trailId: 'reply', stepIndex: 0 });
    expect(buttons(body)).toEqual([['Previous', false], ['Next', true]]);
  });
});

describe('subsystem graph, stacked', () => {
  const renderGraph = (props: Partial<SubsystemComponentGraphProps>) =>
    dom(
      renderToStaticMarkup(
        createElement(
          ThemeProvider,
          { theme: defaultEditorTheme },
          createElement(SubsystemComponentGraph, { components, trails, title: 'Request subsystem', ...props }),
        ),
      ),
    );

  test('puts the trail under the graph one stop at a time, and no sidebar beside it', () => {
    const body = renderGraph({ stacked: true, initialTrailId: 'request' });
    expect(body.querySelector('[data-stacked-panel] [aria-label="Trail steps"]')).not.toBeNull();
    expect(body.querySelector('[aria-label="Resize sidebar"]')).toBeNull();
  });

  test('keeps a host view mounted under the graph, hidden until it is chosen', () => {
    const body = renderGraph({
      stacked: true,
      sidebarViews: [{ id: 'chat', label: 'Chat', content: createElement('p', null, 'Ask here') }],
    });
    const view = body.querySelector('[data-stacked-panel] [data-sidebar-view="chat"]');
    expect(view?.textContent).toBe('Ask here');
    expect(view?.getAttribute('style')).toContain('display:none');
  });

  test('without the option the sidebar stays beside the graph', () => {
    const body = renderGraph({});
    expect(body.querySelector('[data-stacked-panel]')).toBeNull();
  });
});
