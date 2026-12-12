import { describe, expect, test } from 'bun:test';
import {
  githubPurlFromRepository,
  npmExternalInfo,
  npmRangeAccepts,
  packageGraphFromNpmManifests,
} from './index';

const manifest = (path: string, json: unknown) => ({ path, text: JSON.stringify(json) });

describe('npmRangeAccepts', () => {
  const cases: Array<[range: string, version: string, expected: boolean | undefined]> = [
    ['^0.54.0', '0.54.0', true],
    ['^0.54.0', '0.54.9', true],
    ['^0.51.5', '0.54.0', false],
    ['^0.56.37', '0.59.0', false],
    ['^1.2.3', '1.9.0', true],
    ['^1.2.3', '2.0.0', false],
    ['^0.0.3', '0.0.4', false],
    ['^19', '19.2.8', true],
    ['~1.2.3', '1.2.9', true],
    ['~1.2.3', '1.3.0', false],
    ['~1', '1.9.0', true],
    ['1.2.3', '1.2.3', true],
    ['1.2.3', '1.2.4', false],
    ['0.3.46', '0.3.46', true],
    ['1.x', '1.4.0', true],
    ['1.2.x', '1.3.0', false],
    ['*', '9.9.9', true],
    ['', '9.9.9', true],
    ['>=1.2.0', '1.2.0', true],
    ['>=1.2.0 <2.0.0', '1.9.9', true],
    ['>=1.2.0 <2.0.0', '2.0.0', false],
    ['>1.2.3', '1.2.3', false],
    ['>1.2', '1.2.9', false],
    ['>1.2', '1.3.0', true],
    ['<=1.2', '1.2.9', true],
    ['>= 1.2.0', '1.5.0', true],
    ['^18.0.0 || ^19.0.0', '19.0.0', true],
    ['^18.0.0 || ^19.0.0', '17.0.2', false],
    ['1.2.3 - 2.3.4', '2.0.0', true],
    ['1.2.3 - 2.3.4', '2.3.5', false],
    ['^1.0.0', '1.0.0-beta.1', false],
    ['^1.0.0-beta.1', '1.0.0-beta.2', true],
    ['latest', '1.0.0', undefined],
    ['git+https://github.com/a/b.git', '1.0.0', undefined],
    ['^1.0.0', 'not-a-version', undefined],
  ];
  for (const [range, version, expected] of cases) {
    test(`${JSON.stringify(range)} vs ${version} → ${expected}`, () => {
      expect(npmRangeAccepts(range, version)).toBe(expected);
    });
  }
});

describe('githubPurlFromRepository', () => {
  test('reads the forms a manifest uses', () => {
    const purl = 'pkg:github/facebook/react';
    expect(githubPurlFromRepository('facebook/react')).toBe(purl);
    expect(githubPurlFromRepository('github:facebook/react')).toBe(purl);
    expect(githubPurlFromRepository('https://github.com/facebook/react')).toBe(purl);
    expect(githubPurlFromRepository('git@github.com:facebook/react.git')).toBe(purl);
    expect(
      githubPurlFromRepository({ type: 'git', url: 'git+https://github.com/facebook/react.git', directory: 'packages/react' }),
    ).toBe(purl);
    expect(githubPurlFromRepository('https://github.com/facebook/react/tree/main/packages/react')).toBe(purl);
  });

  test('is undefined for other hosts and for nothing', () => {
    expect(githubPurlFromRepository('gitlab:a/b')).toBeUndefined();
    expect(githubPurlFromRepository('https://gitlab.com/a/b.git')).toBeUndefined();
    expect(githubPurlFromRepository(undefined)).toBeUndefined();
    expect(githubPurlFromRepository({})).toBeUndefined();
  });
});

test('npmExternalInfo reads version and repo from an installed manifest', () => {
  expect(
    npmExternalInfo(JSON.stringify({ name: 'elkjs', version: '0.12.0', repository: 'kieler/elkjs' })),
  ).toEqual({ version: '0.12.0', repository: 'pkg:github/kieler/elkjs' });
  expect(npmExternalInfo('{ not json')).toBeUndefined();
});

describe('packageGraphFromNpmManifests', () => {
  const REPO = 'pkg:github/acme/widgets';
  const manifests = [
    manifest('package.json', { name: 'widgets', private: true, workspaces: ['packages/*'] }),
    manifest('packages/core/package.json', { name: '@acme/core', version: '2.1.0', description: 'The core.' }),
    manifest('packages/ui/package.json', {
      name: '@acme/ui',
      version: '1.4.0',
      repository: { url: 'https://github.com/acme/ui.git' },
      dependencies: { react: '^19.0.0', '@acme/core': '^2.0.0' },
      peerDependencies: { '@acme/core': '^2.0.0' },
      devDependencies: { typescript: '~5.9.0' },
    }),
    manifest('apps/site/package.json', {
      name: 'site',
      version: '0.0.0',
      private: true,
      dependencies: {
        '@acme/core': '^1.9.0',
        '@acme/ui': 'workspace:*',
        lodash: 'npm:lodash-es@^4.17.0',
        patched: 'file:../patched',
      },
      optionalDependencies: { fsevents: 'latest' },
    }),
  ];
  const scan = packageGraphFromNpmManifests(manifests, {
    title: 'widgets',
    repository: REPO,
    externals: {
      react: { version: '19.2.0', repository: 'pkg:github/facebook/react' },
      typescript: { version: '6.0.0' },
      fsevents: { version: '2.3.3' },
      patched: { version: '1.0.0' },
    },
  });
  const pkg = (name: string) => scan.model.packages.find((p) => p.name === name)!;
  const dep = (from: string, to: string, kind?: string) =>
    scan.model.dependencies.find(
      (d) => d.from === pkg(from).id && d.to === pkg(to).id && (!kind || d.kind === kind),
    )!;

  test('local packages keep their manifest facts', () => {
    expect(pkg('widgets')).toEqual({
      id: 'pkg:npm/widgets',
      name: 'widgets',
      ecosystem: 'npm',
      path: '.',
      root: true,
      private: true,
      repository: REPO,
    });
    expect(pkg('@acme/core')).toMatchObject({
      id: 'pkg:npm/@acme/core',
      version: '2.1.0',
      path: 'packages/core',
      description: 'The core.',
      repository: REPO,
    });
    // A manifest's own repository wins over the enclosing repo.
    expect(pkg('@acme/ui').repository).toBe('pkg:github/acme/ui');
    expect(pkg('@acme/core').external).toBeUndefined();
  });

  test('undeclared names become externals, described only by what the host supplied', () => {
    expect(pkg('react')).toEqual({
      id: 'pkg:npm/react',
      name: 'react',
      ecosystem: 'npm',
      external: true,
      version: '19.2.0',
      repository: 'pkg:github/facebook/react',
    });
    // An alias is the package actually installed, not the local name for it.
    expect(pkg('lodash-es')).toMatchObject({ external: true });
    expect(scan.model.packages.some((p) => p.name === 'lodash')).toBe(false);
    expect(pkg('lodash-es').version).toBeUndefined();
  });

  test('each manifest field is its own dependency, with the range verbatim', () => {
    expect(dep('@acme/ui', '@acme/core', 'production').range).toBe('^2.0.0');
    expect(dep('@acme/ui', '@acme/core', 'peer').range).toBe('^2.0.0');
    expect(dep('@acme/ui', 'typescript').kind).toBe('development');
    expect(dep('site', 'fsevents').kind).toBe('optional');
    expect(dep('site', 'lodash-es').range).toBe('npm:lodash-es@^4.17.0');
  });

  test('drift is set only when a range is known not to accept a sibling on disk', () => {
    expect(dep('site', '@acme/core').drift).toBe(true);
    // An external is never judged, even when the one version reported for it
    // is outside the range: another copy may be what this dependent resolves.
    expect(dep('@acme/ui', 'typescript').drift).toBeUndefined();
    expect(dep('@acme/ui', '@acme/core', 'production').drift).toBeUndefined();
    expect(dep('@acme/ui', 'react').drift).toBeUndefined();
    // Cannot tell: a workspace ref, a tag, a path, and an external with no version.
    expect(dep('site', '@acme/ui').drift).toBeUndefined();
    expect(dep('site', 'fsevents').drift).toBeUndefined();
    expect(dep('site', 'patched').drift).toBeUndefined();
    expect(dep('site', 'lodash-es').drift).toBeUndefined();
  });

  test('internalOnly leaves third-party packages out', () => {
    const internal = packageGraphFromNpmManifests(manifests, { internalOnly: true });
    expect(internal.model.packages.every((p) => !p.external)).toBe(true);
    expect(internal.model.dependencies).toHaveLength(4);
  });

  test('a caller can supply its own range check', () => {
    const strict = packageGraphFromNpmManifests(manifests, {
      internalOnly: true,
      accepts: () => false,
    });
    // Still never judged: the workspace ref.
    expect(strict.model.dependencies.filter((d) => d.drift)).toHaveLength(3);
  });

  test('unusable manifests are skipped and reported, not fatal', () => {
    const result = packageGraphFromNpmManifests([
      manifest('packages/core/package.json', { name: '@acme/core', version: '2.1.0' }),
      { path: 'broken/package.json', text: '{ nope' },
      manifest('array/package.json', []),
      manifest('nameless/package.json', { version: '1.0.0' }),
      manifest('test/fixtures/core/package.json', { name: '@acme/core', version: '0.0.1' }),
    ]);
    expect(result.model.packages).toHaveLength(1);
    expect(result.model.packages[0]!.version).toBe('2.1.0');
    expect(result.skipped.map((s) => s.path)).toEqual([
      'broken/package.json',
      'array/package.json',
      'nameless/package.json',
      'test/fixtures/core/package.json',
    ]);
    expect(result.skipped[3]!.reason).toContain('already declared by packages/core/package.json');
  });
});
