/**
 * Storybook fixtures for the package graph.
 *
 * `SUBSYSTEM_MODELING_PACKAGES` is this repo's own manifests, copied by hand at
 * the versions on disk when the fixture was written — including the two ranges
 * in `site` that had fallen behind. `LAYERED_WORKSPACE_PACKAGES` is invented,
 * to show a workspace root and a deeper tree.
 */

import type {
  PackageDependencyKind,
  PackageGraphDependency,
  PackageGraphModel,
  PackageGraphPackage,
} from '../packageGraphModel';

const npm = (name: string) => `pkg:npm/${name.replace('@', '%40')}`;

const ours = (
  name: string,
  version: string,
  path: string,
  description: string,
  extra: Partial<PackageGraphPackage> = {},
): PackageGraphPackage => ({ id: npm(name), name, version, ecosystem: 'npm', path, description, ...extra });

const external = (name: string, version: string, repo?: string): PackageGraphPackage => ({
  id: npm(name),
  name,
  version,
  ecosystem: 'npm',
  external: true,
  ...(repo ? { repository: `pkg:github/${repo}` } : {}),
});

const THIS_REPO = { repository: 'pkg:github/principal-ai/subsystem-modeling' };

const dep = (
  from: string,
  to: string,
  kind: PackageDependencyKind,
  range: string,
  drift = false,
): PackageGraphDependency => ({ from: npm(from), to: npm(to), kind, range, ...(drift ? { drift } : {}) });

const CORE = '@principal-ai/subsystems-core';
const REACT = '@principal-ai/subsystems-react';
const STUDIO = '@principal-ai/subsystems-studio';
const CLI = '@principal-ai/principal-studio-cli';
const MCP = '@principal-ai/studio-mcp';
const THEME = '@principal-ade/industry-theme';
const MONITORING = '@principal-ai/agent-monitoring';
const COMPOSITION = '@principal-ai/codebase-composition';

export const SUBSYSTEM_MODELING_PACKAGES: PackageGraphModel = {
  title: 'subsystem-modeling',
  packages: [
    ours(CORE, '0.54.0', 'packages/subsystems-core', 'Model types, validation, audits and the infra read side.', THIS_REPO),
    ours(REACT, '0.59.0', 'packages/subsystems-react', 'Graph views: component graph, C4, sidebars.', THIS_REPO),
    ours(STUDIO, '0.20.57', 'packages/subsystems-studio', 'The desktop Studio: host stores and renderer.', THIS_REPO),
    ours(CLI, '0.52.19', 'packages/principal-studio-cli', 'CLI that creates models and launches Studio.', THIS_REPO),
    ours(MCP, '0.1.0', 'packages/studio-mcp', 'MCP server showing C4 sketches in MCP Apps hosts.', {
      private: true,
      ...THIS_REPO,
    }),
    ours('site', '0.0.0', 'site', 'Marketing site.', { private: true, ...THIS_REPO }),
    external(MONITORING, '0.3.46', 'principal-ai/agent-monitoring'),
    external(COMPOSITION, '0.2.58', 'principal-ai/codebase-composition'),
    external(THEME, '0.1.28', 'principal-ade/industry-theme'),
    external('@xyflow/react', '12.11.3', 'xyflow/xyflow'),
    external('elkjs', '0.12.0', 'kieler/elkjs'),
    external('react', '19.0.0', 'facebook/react'),
    external('@modelcontextprotocol/server', '2.4.0'),
  ],
  dependencies: [
    dep(REACT, CORE, 'peer', '^0.54.0'),
    dep(REACT, CORE, 'development', '^0.54.0'),
    dep(STUDIO, CORE, 'production', '^0.54.0'),
    dep(STUDIO, REACT, 'production', '^0.59.0'),
    dep(CLI, CORE, 'production', '^0.54.0'),
    dep(CLI, STUDIO, 'optional', '^0.20.17'),
    dep(MCP, CORE, 'development', '^0.54.0'),
    dep(MCP, REACT, 'development', '^0.59.0'),
    dep('site', CORE, 'production', '^0.51.5', true),
    dep('site', REACT, 'production', '^0.56.37', true),

    dep(CORE, MONITORING, 'peer', '^0.3.43'),
    dep(REACT, MONITORING, 'development', '^0.3.38'),
    dep(STUDIO, MONITORING, 'production', '^0.3.43'),
    dep(CLI, MONITORING, 'production', '0.3.46'),
    dep(STUDIO, COMPOSITION, 'production', '0.2.58'),
    dep(CLI, COMPOSITION, 'production', '^0.2.58'),
    dep(REACT, THEME, 'peer', '^0.1.7'),
    dep(STUDIO, THEME, 'development', '^0.1.25'),
    dep(MCP, THEME, 'development', '^0.1.28'),
    dep('site', THEME, 'production', '^0.1.28'),
    dep(REACT, '@xyflow/react', 'production', '^12.11.3'),
    dep(STUDIO, '@xyflow/react', 'production', '^12.11.3'),
    dep(MCP, '@xyflow/react', 'development', '^12.11.3'),
    dep('site', '@xyflow/react', 'production', '^12.11.3'),
    dep(REACT, 'elkjs', 'production', '^0.12.0'),
    dep(REACT, 'react', 'peer', '^18.0.0 || ^19.0.0'),
    dep(STUDIO, 'react', 'development', '19.0.0'),
    dep(MCP, 'react', 'development', '^19'),
    dep('site', 'react', 'production', '^19.2.8'),
    dep(MCP, '@modelcontextprotocol/server', 'production', '^2.4.0'),
  ],
};

const LAYERS: Array<{ dir: string; names: string[]; dependsOn: number[] }> = [
  { dir: 'apps', names: ['web', 'admin', 'mobile', 'docs'], dependsOn: [1, 2] },
  { dir: 'features', names: ['checkout', 'catalog', 'accounts', 'search', 'notifications'], dependsOn: [2, 3] },
  { dir: 'ui', names: ['design-system', 'charts', 'forms'], dependsOn: [3, 4] },
  { dir: 'services', names: ['api-client', 'auth', 'analytics', 'feature-flags'], dependsOn: [4] },
  { dir: 'foundation', names: ['types', 'config', 'logger', 'utils'], dependsOn: [] },
];

/** An invented workspace: a root, five layers, 21 packages. */
export const LAYERED_WORKSPACE_PACKAGES: PackageGraphModel = (() => {
  const scoped = (name: string) => `@acme/${name}`;
  const packages: PackageGraphPackage[] = [
    ours('acme-workspace', '0.0.0', '.', 'Workspace root.', { root: true, private: true }),
  ];
  const dependencies: PackageGraphDependency[] = [];
  LAYERS.forEach((layer, layerIndex) => {
    layer.names.forEach((name, i) => {
      const isApp = layer.dir === 'apps';
      packages.push(
        ours(scoped(name), `${layerIndex + 1}.${i}.0`, `${layer.dir}/${name}`, `${layer.dir} / ${name}`, {
          ...(isApp ? { private: true } : {}),
        }),
      );
      if (isApp) dependencies.push(dep('acme-workspace', scoped(name), 'development', 'workspace:*'));
      for (const targetLayer of layer.dependsOn) {
        const targets = LAYERS[targetLayer]!.names;
        // Two deterministic picks per lower layer, so the tree is dense but not total.
        for (const pick of [i % targets.length, (i + layerIndex + 1) % targets.length]) {
          dependencies.push(dep(scoped(name), scoped(targets[pick]!), 'production', 'workspace:*'));
        }
      }
    });
  });
  dependencies.push(dep(scoped('design-system'), scoped('charts'), 'peer', 'workspace:^'));
  dependencies.push(dep(scoped('forms'), scoped('design-system'), 'peer', 'workspace:^'));
  dependencies.push(dep(scoped('logger'), scoped('config'), 'production', 'workspace:*'));
  return { title: 'acme-workspace', packages, dependencies };
})();
