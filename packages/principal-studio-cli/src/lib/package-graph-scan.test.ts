/**
 * Scanning a working tree on disk: which manifests are found, and what the
 * installed copies under node_modules add about external packages.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findManifests, scanPackageGraph } from './package-graph-scan.js';

let repo: string;

const write = (path: string, json: unknown) => {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(json));
};

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'cli-package-graph-'));
  write('package.json', { name: 'widgets', private: true, workspaces: ['packages/*'] });
  write('packages/core/package.json', { name: '@acme/core', version: '2.1.0' });
  write('packages/ui/package.json', {
    name: '@acme/ui',
    version: '1.0.0',
    dependencies: { '@acme/core': '^1.0.0', react: '^19.0.0', leftpad: '^1.0.0' },
  });
  // A fixture deeper in the tree reusing a real package's name.
  write('packages/ui/test/fixtures/core/package.json', { name: '@acme/core', version: '0.0.1' });
  // Installed copies: one hoisted to the root, and things that must be ignored.
  write('node_modules/react/package.json', {
    name: 'react',
    version: '19.2.0',
    repository: { type: 'git', url: 'git+https://github.com/facebook/react.git' },
  });
  write('dist/package.json', { name: 'built-output', version: '9.9.9' });
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe('findManifests', () => {
  test('lists manifests shallowest first and never looks inside node_modules or build output', () => {
    expect(findManifests(repo)).toEqual([
      'package.json',
      'packages/core/package.json',
      'packages/ui/package.json',
      'packages/ui/test/fixtures/core/package.json',
    ]);
  });
});

describe('scanPackageGraph', () => {
  test('builds the graph, with the real package winning over the fixture', () => {
    const scan = scanPackageGraph(repo);
    expect(scan.manifestCount).toBe(4);
    const core = scan.model.packages.find((p) => p.name === '@acme/core')!;
    expect(core.version).toBe('2.1.0');
    expect(scan.skipped.map((s) => s.path)).toEqual(['packages/ui/test/fixtures/core/package.json']);
    const drift = scan.model.dependencies.filter((d) => d.drift);
    expect(drift).toHaveLength(1);
    expect(drift[0]!.to).toBe(core.id);
  });

  test('an external gets its version and repo from the installed copy, found by walking up', () => {
    const scan = scanPackageGraph(repo);
    expect(scan.model.packages.find((p) => p.name === 'react')).toMatchObject({
      external: true,
      version: '19.2.0',
      repository: 'pkg:github/facebook/react',
    });
    // Declared but not installed: still drawn, with nothing known about it.
    const leftpad = scan.model.packages.find((p) => p.name === 'leftpad')!;
    expect(leftpad.external).toBe(true);
    expect(leftpad.version).toBeUndefined();
  });

  test('internalOnly leaves externals out', () => {
    const scan = scanPackageGraph(repo, { internalOnly: true });
    expect(scan.model.packages.map((p) => p.name).sort()).toEqual(['@acme/core', '@acme/ui', 'widgets']);
  });
});
