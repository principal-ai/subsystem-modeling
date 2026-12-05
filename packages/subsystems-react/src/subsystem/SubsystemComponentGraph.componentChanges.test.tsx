import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { cleanup, render, waitFor } from '@testing-library/react/pure';
import { ThemeProvider, defaultEditorTheme } from '@principal-ade/industry-theme';
import { SubsystemComponentGraph, type SubsystemComponentGraphProps } from './SubsystemComponentGraph';

// Bun has no DOM of its own; wire the primitives React DOM + React Flow need before rendering.
const dom = new Window();
const globals = globalThis as unknown as Record<string, unknown>;
Object.assign(globals, {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  HTMLElement: dom.HTMLElement,
  Node: dom.Node,
  Element: dom.Element,
  Event: dom.Event,
  MouseEvent: dom.MouseEvent,
  SVGElement: dom.SVGElement,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  localStorage: dom.localStorage,
  sessionStorage: dom.sessionStorage,
  matchMedia: dom.matchMedia.bind(dom),
  DOMMatrixReadOnly: class {
    m22 = 1;
  },
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

const components: SubsystemComponentGraphProps['components'] = [
  { alias: 'a', name: 'Alpha', construct: 'function', file: 'src/a.ts', purl: 'pkg:github/t/x', symbol: 'Alpha' },
  { alias: 'b', name: 'Beta', construct: 'function', file: 'src/b.ts', purl: 'pkg:github/t/x', symbol: 'Beta' },
];
const trails: SubsystemComponentGraphProps['trails'] = [
  {
    id: 't',
    title: 'T',
    steps: [{ from: 'a', to: 'b', mechanism: 'calls', file: 'src/a.ts', purl: 'pkg:github/t/x', symbol: 'Alpha', annotation: 'x' }],
  },
];

afterEach(cleanup);

/** Render the real graph, wait for React Flow to lay a node out, and return the badge labels shown. */
async function badgesFor(props: Partial<SubsystemComponentGraphProps>) {
  const { container } = render(
    <ThemeProvider theme={defaultEditorTheme}>
      <div style={{ width: 800, height: 600 }}>
        <SubsystemComponentGraph components={components} trails={trails} title="t" {...props} />
      </div>
    </ThemeProvider>,
  );
  await waitFor(() => expect(container.querySelectorAll('.react-flow__node').length).toBeGreaterThan(0), { timeout: 4000 });
  return ['Added component', 'Removed component', 'Changed component'].filter(
    (label) => container.querySelectorAll(`[aria-label="${label}"]`).length > 0,
  );
}

describe('SubsystemComponentGraph componentChanges', () => {
  test('a component the host marks gets that badge on its node', async () => {
    expect(await badgesFor({ componentChanges: new Map([['b', 'added']]) })).toEqual(['Added component']);
    cleanup();
    expect(await badgesFor({ componentChanges: new Map([['b', 'removed']]) })).toEqual(['Removed component']);
    cleanup();
    expect(await badgesFor({ componentChanges: new Map([['b', 'changed']]) })).toEqual(['Changed component']);
  });

  test('the removed flag still shows as its badge; a proposed component wears PROPOSED, not a + marker', async () => {
    expect(await badgesFor({ proposedComponentAliases: new Set(['b']) })).toEqual([]);
    expect(document.querySelector('[aria-label="proposed"]')).not.toBeNull();
    cleanup();
    expect(await badgesFor({ removedComponentAliases: new Set(['b']) })).toEqual(['Removed component']);
  });

  test('nothing marked, no badge', async () => {
    expect(await badgesFor({})).toEqual([]);
  });
});

describe('SubsystemComponentGraph model statuses in the Trails panel', () => {
  async function trailMark(status: 'proposed-add' | 'proposed-change' | 'proposed-remove' | undefined) {
    const { container } = render(
      <ThemeProvider theme={defaultEditorTheme}>
        <div style={{ width: 800, height: 600 }}>
          <SubsystemComponentGraph
            components={components.map((c) => (c.alias === 'b' ? { ...c, status } : c))}
            trails={trails}
            title="t"
          />
        </div>
      </ThemeProvider>,
    );
    await waitFor(() => expect(container.querySelectorAll('.react-flow__node').length).toBeGreaterThan(0), { timeout: 4000 });
    return ['Added trail', 'Removed trail', 'Changed trail'].filter(
      (label) => container.querySelectorAll(`[aria-label="${label}"]`).length > 0,
    );
  }

  test('a trail takes the mark of what the plan does to its steps', async () => {
    expect(await trailMark('proposed-add')).toEqual(['Added trail']);
    cleanup();
    expect(await trailMark('proposed-remove')).toEqual(['Removed trail']);
    cleanup();
    // A step that runs through a component the plan changes counts as changed.
    expect(await trailMark('proposed-change')).toEqual(['Changed trail']);
    cleanup();
    expect(await trailMark(undefined)).toEqual([]);
  });
});
