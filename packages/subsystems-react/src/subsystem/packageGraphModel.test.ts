import { describe, expect, test } from 'bun:test';
import {
  packageDegrees,
  packageReach,
  splitPackageName,
  visiblePackageGraph,
  type PackageDependencyKind,
  type PackageGraphModel,
} from './packageGraphModel';

const ALL = new Set<PackageDependencyKind>(['production', 'development', 'peer', 'optional']);

const MODEL: PackageGraphModel = {
  packages: [
    { id: 'app', name: 'app' },
    { id: 'ui', name: '@acme/ui' },
    { id: 'core', name: '@acme/core' },
    { id: 'react', name: 'react', external: true },
  ],
  dependencies: [
    { from: 'app', to: 'ui', kind: 'production', range: '^2.0.0' },
    { from: 'ui', to: 'core', kind: 'development', range: '^1.1.0', drift: true },
    { from: 'ui', to: 'core', kind: 'peer', range: '^1.0.0' },
    { from: 'ui', to: 'react', kind: 'peer', range: '^19' },
    { from: 'core', to: 'core', kind: 'production' },
    { from: 'core', to: 'missing', kind: 'production' },
  ],
};

describe('visiblePackageGraph', () => {
  test('hides external packages and their lines unless asked for', () => {
    const hidden = visiblePackageGraph(MODEL, { kinds: ALL, showExternal: false });
    expect(hidden.packages.map((p) => p.id)).toEqual(['app', 'ui', 'core']);
    expect(hidden.edges.some((e) => e.to === 'react')).toBe(false);

    const shown = visiblePackageGraph(MODEL, { kinds: ALL, showExternal: true });
    expect(shown.edges.some((e) => e.to === 'react')).toBe(true);
  });

  test('folds two declarations between one pair, strongest kind drawing', () => {
    const { edges } = visiblePackageGraph(MODEL, { kinds: ALL, showExternal: false });
    const folded = edges.filter((e) => e.from === 'ui' && e.to === 'core');
    expect(folded).toHaveLength(1);
    expect(folded[0]!.kind).toBe('peer');
    expect(folded[0]!.kinds).toEqual(['peer', 'development']);
    expect(folded[0]!.range).toBe('^1.0.0');
    expect(folded[0]!.drift).toBe(true);
  });

  test('drops self-references and lines to packages not in the model', () => {
    const { edges } = visiblePackageGraph(MODEL, { kinds: ALL, showExternal: true });
    expect(edges.some((e) => e.from === 'core')).toBe(false);
  });

  test('a kind that is switched off stops contributing', () => {
    const { edges } = visiblePackageGraph(MODEL, {
      kinds: new Set<PackageDependencyKind>(['production', 'development']),
      showExternal: false,
    });
    const line = edges.find((e) => e.from === 'ui' && e.to === 'core')!;
    expect(line.kind).toBe('development');
    expect(line.range).toBe('^1.1.0');
  });
});

describe('packageReach', () => {
  const { edges } = visiblePackageGraph(MODEL, { kinds: ALL, showExternal: true });

  test('walks transitively in both directions', () => {
    expect([...packageReach(edges, 'core').dependents].sort()).toEqual(['app', 'ui']);
    expect([...packageReach(edges, 'app').dependencies].sort()).toEqual(['core', 'react', 'ui']);
  });

  test('terminates on a cycle and leaves the package out of its own reach', () => {
    const cyclic = [
      ...edges,
      { id: 'core→app', from: 'core', to: 'app', kind: 'production' as const, kinds: ['production' as const], drift: false },
    ];
    const reach = packageReach(cyclic, 'app');
    expect(reach.dependencies.has('app')).toBe(false);
    expect(reach.dependents.has('core')).toBe(true);
  });
});

test('packageDegrees counts direct lines', () => {
  const { edges } = visiblePackageGraph(MODEL, { kinds: ALL, showExternal: true });
  const degrees = packageDegrees(edges);
  expect(degrees.get('ui')).toEqual({ dependencies: 2, dependents: 1 });
  expect(degrees.get('core')).toEqual({ dependencies: 0, dependents: 1 });
});

test('splitPackageName separates an npm scope', () => {
  expect(splitPackageName('@acme/ui')).toEqual({ scope: '@acme', name: 'ui' });
  expect(splitPackageName('react')).toEqual({ name: 'react' });
  expect(splitPackageName('@broken')).toEqual({ name: '@broken' });
});
