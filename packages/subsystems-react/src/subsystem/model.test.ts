import { describe, expect, test } from 'bun:test';
import {
  convertSubsystemToNodes,
  convertSubsystemToEdges,
  deriveGraphEdges,
  edgeColor,
  edgeStrokeStyle,
  MECHANISM_COLOR,
  GRAPHIFY_RELATION_COLOR,
  GRAPHIFY_RELATION_FALLBACK_COLOR,
  GRAPHIFY_RELATION_STYLE,
  convertSubsystemToGroups,
  getSubsystemRegions,
  getSubsystemModuleRegions,
  getSubsystemPackageRegions,
  processGroupNodeId,
  moduleGroupNodeId,
  moduleBadgeLabel,
  moduleBadgeHoverLabel,
  moduleBadgeWidth,
  moduleMinWidthForBadge,
  boundaryMinWidthForBadge,
  MODULE_BADGE_INSET,
  packageGroupNodeId,
  directoryGroupNodeId,
  buildBoundaryLayoutGroups,
  buildBoundaryLayoutGroupsByPath,
  buildSubsystemGraph,
  unroutedEdgeIds,
  componentPackageKey,
  deriveNameFromSymbol,
  isConstructsOnlyModel,
  constructBadgeLabel,
  constructBadgeColor,
  FRAMEWORK_BADGE_COLOR,
  rightBadgeLabel,
  nodeMinWidthForBadges,
  estimateBadgeLabelWidth,
  COMPONENT_NODE_HEIGHT,
  componentNodeHeight,
  showsIdentityLine,
  formatPurl,
  packageColor,
  subsystemGraphLayoutKey,
  describeConstructBreakdown,
  reorderTrails,
  reorderTargetIndex,
  trailLayoutOrder,
} from './model';
import type { SubsystemComponent, SubsystemComponentEdge, SubsystemTrail } from './model';

const comps: SubsystemComponent[] = [
  { alias: 'reader', name: 'SessionReader', construct: 'class', file: 'SessionReader.ts', purl: 'pkg:github/principal-ai/agent-monitoring' },
  { alias: 'transcript', name: 'transcript', construct: 'function', file: 'transcript.ts', purl: 'pkg:github/principal-ai/agent-monitoring' },
];

// 'host' is NOT a component — this is the cross-package external case.
const trails: SubsystemTrail[] = [
  {
    id: 'wt',
    title: 'flow',
    steps: [
      {
        from: 'transcript',
        to: 'reader',
        mechanism: 'calls',
        file: 'transcript.ts',
        purl: 'pkg:github/principal-ai/agent-monitoring#transcript.ts',
        symbol: 'transcript',
      },
      {
        from: 'reader',
        to: 'host',
        mechanism: 'calls',
        file: 'SessionReader.ts',
        purl: 'pkg:github/principal-ai/agent-monitoring#SessionReader.ts',
        symbol: 'SessionReader',
      },
    ],
  },
];

const doc = { components: comps, trails };

describe('subsystem graph model', () => {
  test('converts all components to flat component nodes', () => {
    const nodes = convertSubsystemToNodes(doc);
    const components = nodes.filter((n) => n.type === 'subsystem-component');
    expect(components).toHaveLength(comps.length);
    expect(components.every((n) => n.type === 'subsystem-component')).toBe(true);
    expect(components.every((n) => n.height === COMPONENT_NODE_HEIGHT)).toBe(true);
  });

  test('converts edges with directed markers', () => {
    const converted = convertSubsystemToEdges(doc);
    expect(converted).toHaveLength(2);
    expect(converted[0].source).toBe('transcript');
    expect(converted[0].target).toBe('reader');
  });

  test('buildSubsystemGraph tolerates external components with no file', async () => {
    const withExternal: SubsystemComponent[] = [
      ...comps,
      {
        alias: "external-watcher",
        name: "watchDir",
        construct: "external",
        // Intentionally omit file/purl — agents often leave these off for externals.
        file: undefined as unknown as string,
        purl: undefined as unknown as string,
      },
    ];
    const { nodes } = await buildSubsystemGraph({
      components: withExternal,
      trails: [{
        id: 'w1',
        title: 'feed',
        steps: [{ from: 'reader', to: 'external-watcher', mechanism: 'feeds', file: 'x.ts' }],
      }],
    });
    expect(nodes.find((n) => n.id === 'external-watcher')).toBeDefined();
  });

  test('buildSubsystemGraph creates external stub nodes for non-component targets', async () => {
    const { nodes, edges: gEdges } = await buildSubsystemGraph(doc);
    const external = nodes.find((n) => n.id === 'external:host');
    expect(external).toBeDefined();
    expect(external!.data.component.construct).toBe('external');
    const crossEdge = gEdges.find((e) => e.target === 'external:host');
    expect(crossEdge).toBeDefined();
  });

  test('buildSubsystemGraph positions nodes via ELK (non-zero coords)', async () => {
    const { nodes } = await buildSubsystemGraph(doc);
    const placed = nodes.filter((n) => n.type === 'subsystem-component' && n.position);
    expect(placed.length).toBeGreaterThan(0);
    // ELK (or the grid fallback) gives finite coordinates.
    for (const n of placed) {
      expect(typeof n.position!.x).toBe('number');
      expect(typeof n.position!.y).toBe('number');
    }
  });

  test('packageColor is deterministic', () => {
    expect(packageColor('agent-monitoring')).toBe(packageColor('agent-monitoring'));
    expect(packageColor('a')).not.toBe(packageColor('b'));
  });

  test('deriveNameFromSymbol is consistent per kind', () => {
    // brace-bodied constructs wear {}; classes render bare.
    expect(deriveNameFromSymbol('SessionReader', 'class')).toBe('SessionReader');
    expect(deriveNameFromSymbol('SessionRecord', 'type_alias')).toBe('SessionRecord {}');
    expect(deriveNameFromSymbol('transcript', 'function')).toBe('transcript()');
    // falls back to existing name when no symbol (class stays bare).
    expect(deriveNameFromSymbol(undefined, 'class', 'SessionReader')).toBe('SessionReader');
    expect(deriveNameFromSymbol('', 'external', 'principal-studio-host')).toBe('principal-studio-host');
    // custom entities render bare — no decoration, name is the identity
    expect(deriveNameFromSymbol(undefined, 'custom_entity', 'FacilitiesTechnician')).toBe('FacilitiesTechnician');
  });

  test('executable constructs wear () on the node', () => {
    expect(deriveNameFromSymbol('createSubsystemGraph', 'function')).toBe('createSubsystemGraph()');
    // methods keep the dotted ownership symbol and wear the parens
    expect(deriveNameFromSymbol('SessionCache.put', 'method')).toBe('SessionCache.put()');
    // already-parenthesized labels don't double up
    expect(deriveNameFromSymbol('run()', 'function')).toBe('run()');
    // data-shaped constructs stay bare
    expect(deriveNameFromSymbol('ROOT', 'store')).toBe('ROOT');
    // brace bodies don't double up
    expect(deriveNameFromSymbol('Foo {}', 'interface')).toBe('Foo {}');
  });

  test('deriveNameFromSymbol renders component stereotype bare', () => {
    expect(deriveNameFromSymbol('AnalysisView', 'function', undefined, undefined, 'component')).toBe(
      'AnalysisView',
    );
    expect(deriveNameFromSymbol('useDrawingsHost', 'function', undefined, undefined, 'hook')).toBe(
      'useDrawingsHost()',
    );
  });

  test('constructBadgeLabel prefers framework · stereotype over construct', () => {
    expect(
      constructBadgeLabel({
        construct: 'function',
        framework: 'react',
        stereotype: 'component',
      }),
    ).toBe('UI component');
    // a hook is React but not UI, so it keeps the framework pair
    expect(
      constructBadgeLabel({ construct: 'function', framework: 'react', stereotype: 'hook' }),
    ).toBe('react · hook');
    expect(constructBadgeLabel({ construct: 'function', stereotype: 'hook' })).toBe('hook');
    expect(constructBadgeLabel({ construct: 'function' })).toBe('function');
    expect(constructBadgeLabel({ construct: 'type_alias' })).toBe('type alias');
    // custom entities wear their entityKind as the badge
    expect(
      constructBadgeLabel({ construct: 'custom_entity', entityKind: 'Person' }),
    ).toBe('Person');
    expect(
      constructBadgeLabel({ construct: 'custom_entity' }),
    ).toBe('custom entity');
  });

  test('constructBadgeColor uses React brand only for framework stereotype badges', () => {
    expect(
      constructBadgeColor({ framework: 'react', stereotype: 'component' }),
    ).toBe(FRAMEWORK_BADGE_COLOR.react);
    expect(constructBadgeColor({ framework: 'react' })).toBeNull();
    expect(constructBadgeColor({ stereotype: 'hook' })).toBeNull();
    expect(constructBadgeColor({ framework: 'vue', stereotype: 'component' })).toBeNull();
  });

  test('nodeMinWidthForBadges sizes primary and secondary rows independently', () => {
    const plain = nodeMinWidthForBadges({ construct: 'function' });
    expect(plain).toBe(200);

    const stereotype = nodeMinWidthForBadges({
      construct: 'function',
      framework: 'nestjs',
      stereotype: 'controller',
    });
    expect(stereotype).toBeGreaterThan(plain);

    const withRole = nodeMinWidthForBadges({
      construct: 'function',
      framework: 'nestjs',
      stereotype: 'controller',
      role: 'entry',
    });
    // The secondary role chip is narrower than the framework primary row, so it
    // must not widen the node merely by being present.
    expect(withRole).toBe(stereotype);

    const withSecondaryCluster = nodeMinWidthForBadges({
      construct: 'store',
      role: 'service',
      declaration: { kind: 'store', storage: 'memory', properties: [] },
    });
    expect(withSecondaryCluster).toBeGreaterThan(plain);
    expect(estimateBadgeLabelWidth('MEMORY')).toBeGreaterThan(estimateBadgeLabelWidth('DB'));
  });

  test('componentNodeHeight sizes a badged node to its rows', () => {
    expect(componentNodeHeight({ construct: 'function' })).toBe(COMPONENT_NODE_HEIGHT);
    // No badge, but a title that wraps: the node grows rather than letting the
    // second line sit against the bottom edge.
    expect(
      componentNodeHeight(
        { construct: 'function', symbol: 'auditSubsystemModel', name: 'auditSubsystemModel' },
        230,
      ),
    ).toBeGreaterThan(COMPONENT_NODE_HEIGHT);
    expect(
      componentNodeHeight({ construct: 'function', symbol: 'run', name: 'run' }, 230),
    ).toBe(COMPONENT_NODE_HEIGHT);
    // One title line and a badge: taller than a plain node, but no row is
    // reserved for a second line that is not there.
    const oneLine = componentNodeHeight(
      { construct: 'function', symbol: 'run', name: 'run', role: 'entry' },
      230,
    );
    expect(oneLine).toBeGreaterThan(COMPONENT_NODE_HEIGHT);
    // A title that wraps adds a line.
    const wrapped = componentNodeHeight(
      {
        construct: 'function',
        symbol: 'auditTopologyRelationsAcrossPackages',
        name: 'auditTopologyRelationsAcrossPackages',
        role: 'entry',
      },
      230,
    );
    expect(wrapped).toBeGreaterThan(oneLine);
    // So does an identity line, shown when the symbol differs from the bare title.
    const withIdentity = componentNodeHeight(
      { construct: 'function', symbol: 'run()', name: 'run', role: 'entry' },
      230,
    );
    expect(showsIdentityLine({ construct: 'function', symbol: 'run()', name: 'run' })).toBe(
      true,
    );
    expect(withIdentity).toBeGreaterThan(oneLine);

    const [node] = convertSubsystemToNodes({
      components: [{ ...comps[0], role: 'entry' }],
      trails: [],
    });
    expect(node.height).toBe(
      componentNodeHeight({ ...comps[0], role: 'entry' }, node.width),
    );
  });

  test('rightBadgeLabel reports the role', () => {
    expect(rightBadgeLabel({})).toBeNull();
    expect(rightBadgeLabel({ role: 'entry' })).toBe('entry');
    expect(rightBadgeLabel({ role: 'service' })).toBe('service');
  });

  test('deriveNameFromSymbol falls back to existing name when no symbol', () => {
    expect(deriveNameFromSymbol(undefined, 'class', undefined, 'transcript.ts')).toBe('untitled');
    expect(deriveNameFromSymbol(undefined, 'function', 'MyFn', 'x.ts')).toBe('MyFn()');
    // Symbol wins over a supplied name.
    expect(deriveNameFromSymbol('CodexRolloutRecord', 'function', undefined, 'transcript.ts')).toBe(
      'CodexRolloutRecord()',
    );
  });

  test('formatPurl renders the human identity', () => {
    expect(formatPurl('pkg:npm/@principal-ai/core')).toBe('@principal-ai/core');
    expect(formatPurl('pkg:github/principal-ai/agent-monitoring')).toBe('principal-ai/agent-monitoring');
    expect(formatPurl('pkg:npm/left-pad@1.3.0')).toBe('left-pad');
    expect(formatPurl('pkg:gitlab/group/proj?arch=amd64')).toBe('group/proj');
    expect(formatPurl('pkg:generic/local--Users-me-my-app')).toBe('Users-me-my-app (local)');
    // Malformed purls pass through untouched.
    expect(formatPurl('not-a-purl')).toBe('not-a-purl');
  });

  test('getSubsystemRegions groups by process, skipping process-less nodes', () => {
    const regions = getSubsystemRegions({
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'c', name: 'c', construct: 'function', file: 'c.ts', purl: 'pkg:github/acme/app', process: 'app/renderer' },
        { alias: 'd', name: 'd', construct: 'function', file: 'd.ts', purl: 'pkg:github/acme/app' },
      ],
    });
    expect(regions.map((r) => r.key)).toEqual(['app/host', 'app/renderer']);
    expect(regions.every((r) => r.kind === 'process')).toBe(true);
    expect(regions[0]!.memberAliases).toEqual(['a', 'b']);
  });

  test('getSubsystemModuleRegions groups by module, skipping module-less nodes', () => {
    const regions = getSubsystemModuleRegions({
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'transcript.ts', purl: 'pkg:github/acme/app', module: 'src/session/transcript.ts' },
        { alias: 'b', name: 'b', construct: 'type_alias', file: 'transcript.ts', purl: 'pkg:github/acme/app', module: 'src/session/transcript.ts' },
        { alias: 'c', name: 'c', construct: 'function', file: 'paths.ts', purl: 'pkg:github/acme/app', module: 'src/session/paths.ts' },
        { alias: 'd', name: 'd', construct: 'function', file: 'other.ts', purl: 'pkg:github/acme/app' },
      ],
    });
    expect(regions.map((r) => r.key)).toEqual([
      'src/session/transcript.ts',
      'src/session/paths.ts',
    ]);
    expect(regions.every((r) => r.kind === 'module')).toBe(true);
    expect(regions[0]!.memberAliases).toEqual(['a', 'b']);
  });

  test('convertSubsystemToNodes prefers module parentId over process', () => {
    const nodes = convertSubsystemToNodes({
      components: [
        {
          alias: 'a',
          name: 'a',
          construct: 'function',
          file: 'a.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/a.ts',
        },
        { alias: 'd', name: 'd', construct: 'function', file: 'd.ts', purl: 'pkg:github/acme/app' },
      ],
    });
    expect((nodes.find((n) => n.id === 'a') as { parentId?: string }).parentId).toBe(
      moduleGroupNodeId('src/a.ts'),
    );
    expect((nodes.find((n) => n.id === 'd') as { parentId?: string }).parentId).toBeUndefined();
  });

  test('convertSubsystemToNodes stamps parentId for process members only', () => {
    const nodes = convertSubsystemToNodes({
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'd', name: 'd', construct: 'function', file: 'd.ts', purl: 'pkg:github/acme/app' },
      ],
    });
    expect((nodes.find((n) => n.id === 'a') as { parentId?: string }).parentId).toBe(
      processGroupNodeId('app/host'),
    );
    expect((nodes.find((n) => n.id === 'd') as { parentId?: string }).parentId).toBeUndefined();
  });

  test('convertSubsystemToGroups emits one parent per process', () => {
    const groups = convertSubsystemToGroups({
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
      ],
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.id).toBe(processGroupNodeId('app/host'));
    expect(groups[0]!.type).toBe('subsystem-group');
  });

  test('convertSubsystemToGroups nests module frames under a shared process', () => {
    const groups = convertSubsystemToGroups({
      components: [
        {
          alias: 'a',
          name: 'a',
          construct: 'function',
          file: 'a.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/a.ts',
        },
        {
          alias: 'b',
          name: 'b',
          construct: 'function',
          file: 'a.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/a.ts',
        },
      ],
    });
    expect(groups.map((g) => g.id).sort()).toEqual(
      [moduleGroupNodeId('src/a.ts'), processGroupNodeId('app/host')].sort(),
    );
    const mod = groups.find((g) => g.id === moduleGroupNodeId('src/a.ts'));
    expect((mod as { parentId?: string }).parentId).toBe(processGroupNodeId('app/host'));
    const proc = groups.find((g) => g.id === processGroupNodeId('app/host'));
    expect((proc as { parentId?: string }).parentId).toBeUndefined();
  });

  test('buildSubsystemGraph nests module frames inside process frames', async () => {
    const { nodes, regions } = await buildSubsystemGraph({
      components: [
        {
          alias: 'boot',
          name: 'boot',
          construct: 'function',
          file: 'main.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/main.ts',
          symbol: 'boot',
        },
        {
          alias: 'create',
          name: 'createHost',
          construct: 'function',
          file: 'main.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/main.ts',
          symbol: 'createHost',
        },
        {
          alias: 'write',
          name: 'writeSession',
          construct: 'function',
          file: 'store.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/store.ts',
          symbol: 'writeSession',
        },
        {
          alias: 'store',
          name: 'SessionStore',
          construct: 'store',
          file: 'store.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/store.ts',
          symbol: 'SessionStore',
        },
      ],
    });
    expect(regions.map((r) => r.key).sort()).toEqual(
      ['app/host', 'src/main.ts', 'src/store.ts'].sort(),
    );
    const processNode = nodes.find((n) => n.id === processGroupNodeId('app/host'));
    const mainMod = nodes.find((n) => n.id === moduleGroupNodeId('src/main.ts'));
    const storeMod = nodes.find((n) => n.id === moduleGroupNodeId('src/store.ts'));
    expect(processNode).toBeDefined();
    expect(mainMod).toBeDefined();
    expect(storeMod).toBeDefined();
    expect((mainMod as { parentId?: string }).parentId).toBe(processGroupNodeId('app/host'));
    expect((storeMod as { parentId?: string }).parentId).toBe(processGroupNodeId('app/host'));
    expect((nodes.find((n) => n.id === 'boot') as { parentId?: string }).parentId).toBe(
      moduleGroupNodeId('src/main.ts'),
    );
    expect((nodes.find((n) => n.id === 'store') as { parentId?: string }).parentId).toBe(
      moduleGroupNodeId('src/store.ts'),
    );
  });

  test('buildSubsystemGraph drops singleton process frames (no parentId, no group)', async () => {
    const { nodes, regions } = await buildSubsystemGraph({
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'solo', name: 'solo', construct: 'function', file: 's.ts', purl: 'pkg:github/acme/app', process: 'app/lonely' },
      ],
      trails: [{
        id: 'w1',
        title: 'call',
        steps: [{ from: 'a', to: 'b', mechanism: 'calls', file: 'a.ts' }],
      }],
    });
    expect(regions.map((r) => r.key)).toEqual(['app/host']);
    expect((nodes.find((n) => n.id === 'solo') as { parentId?: string }).parentId).toBeUndefined();
    expect(nodes.find((n) => n.id === processGroupNodeId('app/lonely'))).toBeUndefined();
  });

  test('codeProcessKeys marks a process region for package chrome without changing its identity', async () => {
    const { regions, nodes } = await buildSubsystemGraph(
      {
        components: [
          { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
          { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
          // Singleton, kept — the component graph passes showSingletonFrames
          // true, and the fixture's real singleton (`subsystems-react/ui`)
          // is exactly the demotion case.
          { alias: 'solo', name: 'solo', construct: 'function', file: 's.ts', purl: 'pkg:github/acme/app', process: 'lib/ui' },
        ],
        trails: [],
      },
      { showSingletonFrames: true, codeProcessKeys: new Set(['lib/ui']) },
    );
    const lib = regions.find((r) => r.key === 'lib/ui');
    // Presentation only: kind stays 'process', so the group id and issue
    // targeting still read the claim.
    expect(lib?.kind).toBe('process');
    expect(lib?.chrome).toBe('package');
    expect(regions.find((r) => r.key === 'app/host')?.chrome).toBeUndefined();
    expect(nodes.some((n) => n.id === processGroupNodeId('lib/ui'))).toBe(true);
  });

  // NOTE: buildSubsystemGraph cannot assert ELK-built frames here — elkjs
  // constructs a Worker, which bun's test env lacks, so every call falls back
  // to manual positions. Frame existence is covered by planCompoundGroups
  // tests in utils/elkLayout.test.ts; these cover the grouping inputs.

  test('buildBoundaryLayoutGroups keeps singleton regions only when asked', () => {
    const doc = {
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'solo', name: 'solo', construct: 'function', file: 's.ts', purl: 'pkg:github/acme/app', process: 'app/lonely' },
      ],
    };
    const off = buildBoundaryLayoutGroups(doc as never);
    expect(off.map((g) => g.id)).not.toContain(processGroupNodeId('app/lonely'));

    const on = buildBoundaryLayoutGroups(doc as never, { showSingletonFrames: true });
    const lonely = on.find((g) => g.id === processGroupNodeId('app/lonely'));
    expect(lonely).toBeDefined();
    expect(lonely!.memberAliases).toEqual(['solo']);
  });

  test('subsystem component graph keeps singleton frames unless opted out', () => {
    // The component graph's default differs from buildBoundaryLayoutGroups'
    // own default: SubsystemComponentGraph passes showSingletonFrames=true so
    // a one-file process keeps its boundary, matching the aggregate graph.
    // Only an explicit false falls back to the 2+ member rule.
    const doc = {
      components: [
        { alias: 'solo', name: 'solo', construct: 'function', file: 's.ts', purl: 'pkg:github/acme/app', process: 'app/lonely' },
      ],
    };
    // Mirrors the Inner default: `showSingletonFrames = true`.
    const componentGraphDefault = true;
    const kept = buildBoundaryLayoutGroups(doc as never, { showSingletonFrames: componentGraphDefault });
    expect(kept.map((g) => g.id)).toContain(processGroupNodeId('app/lonely'));

    const optedOut = buildBoundaryLayoutGroups(doc as never, { showSingletonFrames: false });
    expect(optedOut.map((g) => g.id)).not.toContain(processGroupNodeId('app/lonely'));
  });

  test('buildBoundaryLayoutGroups parents every leaf to exactly one frame', () => {
    // The invariant that keeps ELK from throwing "value already present".
    // Singletons do not claim (see buildBoundaryLayoutGroups): they always
    // nest, so the enclosing frame's own filter has to exclude them. This
    // asserts the outcome rather than the mechanism.
    const doc = {
      components: [
        { alias: 'solo', name: 'solo', construct: 'function', file: 's.ts', purl: 'pkg:github/acme/app', process: 'app/lonely' },
        { alias: 'x', name: 'x', construct: 'function', file: 'x.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'y', name: 'y', construct: 'function', file: 'y.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'z', name: 'z', construct: 'function', file: 'z.ts', purl: 'pkg:github/acme/other', process: 'other/host' },
        { alias: 'w', name: 'w', construct: 'function', file: 'w.ts', purl: 'pkg:github/acme/other', process: 'other/host' },
        // module-less leaf in a multi-member process
        { alias: 'loose', name: 'loose', construct: 'function', file: 'l.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
      ],
    };
    const groups = buildBoundaryLayoutGroups(doc as never, { showSingletonFrames: true });
    const owners = new Map<string, string[]>();
    for (const g of groups) {
      for (const alias of g.memberAliases) {
        owners.set(alias, [...(owners.get(alias) ?? []), g.id]);
      }
    }
    for (const [alias, claimedBy] of owners) {
      expect(new Set(claimedBy).size, `leaf ${alias} claimed by ${claimedBy.join(', ')}`).toBe(1);
    }
    // The singleton process nests under its package rather than claiming.
    const lonely = groups.find((g) => g.id === processGroupNodeId('app/lonely'));
    expect(lonely!.memberAliases).toEqual(['solo']);
    expect(lonely!.parentId).toBe(packageGroupNodeId('pkg:github/acme/app'));
  });

  test('buildBoundaryLayoutGroups singleton module claims its leaf from the process', () => {
    const doc = {
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'm1', name: 'm1', construct: 'function', file: 'm1.ts', purl: 'pkg:github/acme/app', module: 'src/one.ts', process: 'app/host' },
        { alias: 'm2', name: 'm2', construct: 'function', file: 'm1.ts', purl: 'pkg:github/acme/app', module: 'src/one.ts', process: 'app/host' },
      ],
    };
    const groups = buildBoundaryLayoutGroups(doc as never, { showSingletonFrames: true });
    const mod = groups.find((g) => g.id === moduleGroupNodeId('src/one.ts'));
    const proc = groups.find((g) => g.id === processGroupNodeId('app/host'));
    expect(mod!.memberAliases).toEqual(['m1', 'm2']);
    // The module is nested, so the process lists the module — not its
    // leaves. `a` has no module, so it stays a direct leaf of the process.
    expect(proc!.memberAliases).toEqual([moduleGroupNodeId('src/one.ts'), 'a']);
    expect(proc!.parentId).toBeUndefined();
  });

  test('buildSubsystemGraph frames multi-member modules', async () => {
    const { nodes, regions } = await buildSubsystemGraph({
      components: [
        {
          alias: 'rec',
          name: 'CodexRolloutRecord',
          construct: 'type_alias',
          file: 'transcript.ts',
          purl: 'pkg:github/acme/app',
          module: 'src/session/transcript.ts',
          symbol: 'CodexRolloutRecord',
        },
        {
          alias: 'parse',
          name: 'parseTranscript',
          construct: 'function',
          file: 'transcript.ts',
          purl: 'pkg:github/acme/app',
          module: 'src/session/transcript.ts',
          symbol: 'parseTranscript',
        },
        {
          alias: 'solo',
          name: 'lonely',
          construct: 'function',
          file: 'solo.ts',
          purl: 'pkg:github/acme/app',
          module: 'src/solo.ts',
          symbol: 'lonely',
        },
      ],
    });
    expect(regions.map((r) => r.key)).toEqual(['src/session/transcript.ts']);
    expect(regions[0]!.kind).toBe('module');
    expect((nodes.find((n) => n.id === 'rec') as { parentId?: string }).parentId).toBe(
      moduleGroupNodeId('src/session/transcript.ts'),
    );
    expect((nodes.find((n) => n.id === 'solo') as { parentId?: string }).parentId).toBeUndefined();
    expect(nodes.find((n) => n.id === moduleGroupNodeId('src/session/transcript.ts'))).toBeDefined();
  });

  test('getSubsystemPackageRegions groups by purl repo key, skipping externals', () => {
    const regions = getSubsystemPackageRegions({
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app#a.ts' },
        { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app' },
        { alias: 'c', name: 'c', construct: 'function', file: 'c.ts', purl: 'pkg:github/other/lib' },
        { alias: 'ext', name: 'Stripe', construct: 'external', file: '', purl: 'pkg:npm/stripe' },
      ],
    });
    expect(regions.map((r) => r.key).sort()).toEqual([
      'pkg:github/acme/app',
      'pkg:github/other/lib',
    ].sort());
    expect(regions.every((r) => r.kind === 'package')).toBe(true);
    expect(componentPackageKey({ construct: 'external', purl: 'pkg:npm/stripe' })).toBeUndefined();
  });

  test('buildBoundaryLayoutGroups skips package frames for single-repo graphs', () => {
    const groups = buildBoundaryLayoutGroups({
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app' },
        { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app' },
      ],
    });
    expect(groups.filter((g) => g.region.kind === 'package')).toHaveLength(0);
  });

  test('buildBoundaryLayoutGroups frames packages when multi-repo', () => {
    const groups = buildBoundaryLayoutGroups({
      components: [
        { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app' },
        { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app' },
        { alias: 'c', name: 'c', construct: 'function', file: 'c.ts', purl: 'pkg:github/other/lib' },
        { alias: 'd', name: 'd', construct: 'function', file: 'd.ts', purl: 'pkg:github/other/lib' },
      ],
    });
    const pkgs = groups.filter((g) => g.region.kind === 'package');
    expect(pkgs.map((g) => g.region.key).sort()).toEqual([
      'pkg:github/acme/app',
      'pkg:github/other/lib',
    ].sort());
  });

  test('buildBoundaryLayoutGroups nests process under package', () => {
    const groups = buildBoundaryLayoutGroups({
      components: [
        {
          alias: 'a',
          name: 'a',
          construct: 'function',
          file: 'a.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
        },
        {
          alias: 'b',
          name: 'b',
          construct: 'function',
          file: 'b.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
        },
        {
          alias: 'c',
          name: 'c',
          construct: 'function',
          file: 'c.ts',
          purl: 'pkg:github/other/lib',
          process: 'lib/worker',
        },
        {
          alias: 'd',
          name: 'd',
          construct: 'function',
          file: 'd.ts',
          purl: 'pkg:github/other/lib',
          process: 'lib/worker',
        },
      ],
    });
    const host = groups.find((g) => g.id === processGroupNodeId('app/host'));
    expect(host?.parentId).toBe(packageGroupNodeId('pkg:github/acme/app'));
  });

  test('buildSubsystemGraph nests package → process → module', async () => {
    const { nodes } = await buildSubsystemGraph({
      components: [
        {
          alias: 'a1',
          name: 'a1',
          construct: 'function',
          file: 'a.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/a.ts',
        },
        {
          alias: 'a2',
          name: 'a2',
          construct: 'function',
          file: 'a.ts',
          purl: 'pkg:github/acme/app',
          process: 'app/host',
          module: 'src/a.ts',
        },
        {
          alias: 'b1',
          name: 'b1',
          construct: 'function',
          file: 'b.ts',
          purl: 'pkg:github/other/lib',
          process: 'lib/worker',
          module: 'src/b.ts',
        },
        {
          alias: 'b2',
          name: 'b2',
          construct: 'function',
          file: 'b.ts',
          purl: 'pkg:github/other/lib',
          process: 'lib/worker',
          module: 'src/b.ts',
        },
      ],
    });
    const pkgA = nodes.find((n) => n.id === packageGroupNodeId('pkg:github/acme/app'));
    const proc = nodes.find((n) => n.id === processGroupNodeId('app/host'));
    const mod = nodes.find((n) => n.id === moduleGroupNodeId('src/a.ts'));
    expect(pkgA).toBeDefined();
    expect((proc as { parentId?: string }).parentId).toBe(
      packageGroupNodeId('pkg:github/acme/app'),
    );
    expect((mod as { parentId?: string }).parentId).toBe(processGroupNodeId('app/host'));
    expect((nodes.find((n) => n.id === 'a1') as { parentId?: string }).parentId).toBe(
      moduleGroupNodeId('src/a.ts'),
    );
  });

  test('packageFrames always draws single-repo package frames when multi-member', () => {
    const groups = buildBoundaryLayoutGroups(
      {
        components: [
          { alias: 'a', name: 'a', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app' },
          { alias: 'b', name: 'b', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app' },
        ],
      },
      { packageFrames: 'always' },
    );
    expect(groups.filter((g) => g.region.kind === 'package')).toHaveLength(1);
  });

  test('mixed-process module members live only in the module frame', () => {
    // Same file framed under two processes (composed-model vocabulary drift):
    // the module cannot nest, so its members must not also sit directly in
    // the process frames — ELK throws on double-parented leaves.
    const groups = buildBoundaryLayoutGroups({
      components: [
        { alias: 'a1', name: 'a1', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', module: 'src/a.ts', process: 'app/host' },
        { alias: 'a2', name: 'a2', construct: 'function', file: 'a.ts', purl: 'pkg:github/acme/app', module: 'src/a.ts', process: 'app/renderer' },
        { alias: 'b1', name: 'b1', construct: 'function', file: 'b.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
      ],
    });
    const leafHits = new Map<string, string[]>();
    for (const g of groups) {
      for (const id of g.memberAliases) {
        // Nested group ids legitimately appear in parents; only leaves count.
        if (groups.some((h) => h.id === id)) continue;
        leafHits.set(id, [...(leafHits.get(id) ?? []), g.id]);
      }
    }
    for (const [leaf, owners] of leafHits) {
      expect(`${leaf} in ${owners.length} groups: ${owners.join(',')}`).toBe(`${leaf} in 1 groups: ${owners[0]}`);
    }
    const mod = groups.find((g) => g.region.kind === 'module');
    expect(mod?.memberAliases).toEqual(['a1', 'a2']);
  });

  test('module-less leaf in a mixed-package process lives only in the process frame', () => {
    const groups = buildBoundaryLayoutGroups({
      components: [
        { alias: 'x', name: 'x', construct: 'function', file: 'x.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'y', name: 'y', construct: 'function', file: 'y.ts', purl: 'pkg:github/acme/app', process: 'app/host' },
        { alias: 'z', name: 'z', construct: 'function', file: 'z.ts', purl: 'pkg:github/other/lib', process: 'app/host' },
      ],
    });
    const leafHits = new Map<string, string[]>();
    for (const g of groups) {
      for (const id of g.memberAliases) {
        if (groups.some((h) => h.id === id)) continue;
        leafHits.set(id, [...(leafHits.get(id) ?? []), g.id]);
      }
    }
    for (const [leaf, owners] of leafHits) {
      expect(owners).toHaveLength(1);
    }
  });

  test('subsystemGraphLayoutKey ignores declarationSpan-only changes', () => {
    const base = doc;
    const withSpan = {
      components: comps.map((c, i) =>
        i === 0
          ? {
              ...c,
              declarationSpan: {
                startLine: 42,
                endLine: 48,
                contentHash: 'abc',
              },
            }
          : c,
      ),
      trails,
    };
    expect(subsystemGraphLayoutKey(base)).toBe(subsystemGraphLayoutKey(withSpan));
  });
});

describe('isConstructsOnlyModel', () => {
  test('true when components exist and there are no edges', () => {
    expect(isConstructsOnlyModel({ components: comps, trails: [] })).toBe(true);
    expect(isConstructsOnlyModel({ components: comps })).toBe(true);
  });

  test('false when only graphify-native edges exist', () => {
    expect(
      isConstructsOnlyModel({
        components: comps,
        graphifyRelations: [{ id: 'g', from: 'reader', to: 'transcript', relation: 'imports' }],
      }),
    ).toBe(false);
  });

  test('false when empty, or when trail steps exist', () => {
    expect(isConstructsOnlyModel({ components: [] })).toBe(false);
    expect(isConstructsOnlyModel({ components: comps, trails })).toBe(false);
    expect(
      isConstructsOnlyModel({
        components: comps,
        trails: [
          {
            id: 'wt',
            title: 'flow',
            steps: [
              {
                from: 'transcript',
                to: 'reader',
                mechanism: 'calls',
                file: 'transcript.ts',
              },
            ],
          },
        ],
      }),
    ).toBe(false);
  });

  test('false when module/process containment frames exist, even with no edges', () => {
    expect(
      isConstructsOnlyModel({
        components: [
          { alias: 'a', module: 'src/a.ts' },
          { alias: 'b', module: 'src/b.ts' },
        ],
      }),
    ).toBe(false);
    expect(
      isConstructsOnlyModel({
        components: [{ alias: 'a', process: 'app/server' }],
      }),
    ).toBe(false);
    // Blank/whitespace membership is not a frame.
    expect(
      isConstructsOnlyModel({ components: [{ alias: 'a', module: '  ' }] }),
    ).toBe(true);
  });
});

describe('buildBoundaryLayoutGroupsByPath', () => {
  const pathComps: SubsystemComponent[] = [
    { alias: 'record', name: 'record', construct: 'type_alias', file: 'src/session/transcript.ts', module: 'src/session/transcript.ts', purl: 'pkg:github/p/app' },
    { alias: 'parse', name: 'parse', construct: 'function', file: 'src/session/transcript.ts', module: 'src/session/transcript.ts', purl: 'pkg:github/p/app' },
    { alias: 'tool-name', name: 'toolName', construct: 'function', file: 'src/session/paths.ts', module: 'src/session/paths.ts', purl: 'pkg:github/p/app' },
    { alias: 'boot', name: 'boot', construct: 'function', file: 'src/host/main.ts', module: 'src/host/main.ts', purl: 'pkg:github/p/app' },
    { alias: 'store', name: 'store', construct: 'store', file: 'src/host/store.ts', module: 'src/host/store.ts', purl: 'pkg:github/p/app' },
  ];

  test('derives directory frames and nests modules under them', () => {
    const groups = buildBoundaryLayoutGroupsByPath(
      { components: pathComps },
      { showSingletonFrames: true },
    );
    const byId = new Map(groups.map((g) => [g.id, g]));

    expect(byId.has(directoryGroupNodeId('src'))).toBe(true);
    expect(byId.has(directoryGroupNodeId('src/session'))).toBe(true);
    expect(byId.has(directoryGroupNodeId('src/host'))).toBe(true);

    // directory → directory nesting
    expect(byId.get(directoryGroupNodeId('src/session'))?.parentId).toBe(
      directoryGroupNodeId('src'),
    );
    // module → directory nesting
    expect(byId.get(moduleGroupNodeId('src/session/transcript.ts'))?.parentId).toBe(
      directoryGroupNodeId('src/session'),
    );
    // top directory has no frame above it
    expect(byId.get(directoryGroupNodeId('src'))?.parentId).toBeUndefined();

    // Labels are relative to the parent frame, not the full path.
    expect(byId.get(directoryGroupNodeId('src'))?.region.label).toBe('src');
    expect(byId.get(directoryGroupNodeId('src/session'))?.region.label).toBe('session');
    expect(byId.get(moduleGroupNodeId('src/session/transcript.ts'))?.region.label).toBe(
      'transcript.ts',
    );
  });

  test('each leaf is claimed by exactly one group (no compound duplicates)', () => {
    const groups = buildBoundaryLayoutGroupsByPath(
      { components: pathComps },
      { showSingletonFrames: true },
    );
    const groupIds = new Set(groups.map((g) => g.id));
    const leafCount = new Map<string, number>();
    for (const g of groups) {
      for (const m of g.memberAliases) {
        // group ids are allowed to repeat (as child references); leaves must not
        if (groupIds.has(m)) continue;
        leafCount.set(m, (leafCount.get(m) ?? 0) + 1);
      }
    }
    for (const [alias, n] of leafCount) {
      expect(n, `${alias} claimed ${n} times`).toBe(1);
    }
  });

  test('compacts single-child directory chains (app → app/book)', () => {
    const comps: SubsystemComponent[] = [
      { alias: 'page', name: 'page', construct: 'function', file: 'app/book/page.tsx', module: 'app/book/page.tsx', purl: 'pkg:github/p/app' },
      { alias: 'actions', name: 'actions', construct: 'function', file: 'app/book/actions.ts', module: 'app/book/actions.ts', purl: 'pkg:github/p/app' },
      { alias: 'lib-a', name: 'a', construct: 'function', file: 'lib/a.ts', module: 'lib/a.ts', purl: 'pkg:github/p/app' },
      { alias: 'lib-b', name: 'b', construct: 'function', file: 'lib/b.ts', module: 'lib/b.ts', purl: 'pkg:github/p/app' },
    ];
    const groups = buildBoundaryLayoutGroupsByPath(
      { components: comps },
      { showSingletonFrames: true },
    );
    const ids = new Set(groups.map((g) => g.id));
    // `app` has a single child dir and no direct files → merged into `app/book`.
    expect(ids.has(directoryGroupNodeId('app'))).toBe(false);
    expect(ids.has(directoryGroupNodeId('app/book'))).toBe(true);
    const appBook = groups.find((g) => g.id === directoryGroupNodeId('app/book'))!;
    expect(appBook.parentId).toBeUndefined();
    expect(appBook.region.label).toBe('app/book');
    expect(ids.has(directoryGroupNodeId('lib'))).toBe(true);
  });

  test('module directories are scoped to their process (process stays primary)', () => {
    const comps: SubsystemComponent[] = [
      { alias: 'page', name: 'page', construct: 'function', file: 'app/book/page.tsx', module: 'app/book/page.tsx', process: 'web/client', purl: 'pkg:github/p/app' },
      { alias: 'a1', name: 'a1', construct: 'function', file: 'app/book/actions.ts', module: 'app/book/actions.ts', process: 'web/server', purl: 'pkg:github/p/app' },
      { alias: 'a2', name: 'a2', construct: 'function', file: 'app/book/actions.ts', module: 'app/book/actions.ts', process: 'web/server', purl: 'pkg:github/p/app' },
    ];
    const groups = buildBoundaryLayoutGroupsByPath(
      { components: comps },
      { showSingletonFrames: true },
    );
    const client = groups.find((g) => g.id === processGroupNodeId('web/client'))!;
    const server = groups.find((g) => g.id === processGroupNodeId('web/server'))!;
    expect(client).toBeDefined();
    expect(server).toBeDefined();

    const clientDirs = groups.filter(
      (g) => g.region.kind === 'directory' && g.parentId === processGroupNodeId('web/client'),
    );
    const serverDirs = groups.filter(
      (g) => g.region.kind === 'directory' && g.parentId === processGroupNodeId('web/server'),
    );
    // Same folder path is split per process — separate, scoped frames.
    expect(clientDirs.map((g) => g.region.key)).toEqual(['app/book']);
    expect(serverDirs.map((g) => g.region.key)).toEqual(['app/book']);
    expect(clientDirs[0]!.id).not.toBe(serverDirs[0]!.id);
    // Process frames own those directories as children (not dropped/empty).
    expect(client.memberAliases).toContain(clientDirs[0]!.id);
    expect(server.memberAliases).toContain(serverDirs[0]!.id);
  });

  test('exact mode adds no directory frames', () => {
    const groups = buildBoundaryLayoutGroups(
      { components: pathComps },
      { showSingletonFrames: true, moduleNesting: 'exact' },
    );
    expect(groups.some((g) => g.region.kind === 'directory')).toBe(false);
  });

  test('path mode is selected by the moduleNesting option', () => {
    const groups = buildBoundaryLayoutGroups(
      { components: pathComps },
      { showSingletonFrames: true, moduleNesting: 'path' },
    );
    expect(groups.some((g) => g.region.kind === 'directory')).toBe(true);
  });
});

describe('describeConstructBreakdown', () => {
  test('counts by construct, most common first', () => {
    expect(describeConstructBreakdown(['function', 'class', 'function'])).toBe(
      '2 functions · 1 class',
    );
  });

  test('ignores blank constructs and handles empties', () => {
    expect(describeConstructBreakdown(['', '  ', 'store'])).toBe('1 store');
    expect(describeConstructBreakdown([])).toBe('empty');
    expect(describeConstructBreakdown(['interface', 'type_alias', 'enum', 'custom_entity'])).toBe(
      '1 custom_entity · 1 enum · 1 interface · +1 more',
    );
  });
});

describe('module badge labels', () => {
  test('moduleBadgeLabel keeps the full path when it fits the module width', () => {
    expect(moduleBadgeLabel('src/main.ts', 1000)).toBe('src/main.ts');
  });

  test('moduleBadgeLabel keeps short paths even with a tiny module', () => {
    expect(moduleBadgeLabel('main.ts', 0)).toBe('main.ts');
  });

  test('moduleBadgeLabel collapses deep paths to first and last segment', () => {
    expect(moduleBadgeLabel('packages/subsystems-react/src/subsystem/nodes.tsx', 0))
      .toBe('packages/…/nodes.tsx');
    expect(moduleBadgeLabel('src/session/transcript.ts', 0)).toBe('src/…/transcript.ts');
  });

  test('moduleMinWidthForBadge is generous enough for the first + last segments', () => {
    for (const path of ['main.ts', 'packages/subsystems-react/src/subsystem/nodes.tsx']) {
      const min = moduleMinWidthForBadge(path);
      expect(min).toBeGreaterThanOrEqual(moduleMinWidthForBadge('main.ts'));
      // The min width reserves enough for an actual non-collapsed label.
      expect(moduleBadgeLabel('main.ts', min)).toBe('main.ts');
    }
    // A deep path would still collapse at its own min width — that's the point.
    expect(moduleBadgeLabel('packages/subsystems-react/src/subsystem/nodes.tsx', moduleMinWidthForBadge('packages/subsystems-react/src/subsystem/nodes.tsx')))
      .toMatch(/^packages\/…\/nodes\.tsx$/);
  });

  test('moduleBadgeHoverLabel reveals more trailing segments as width allows, never the full path', () => {
    const deep = 'packages/subsystems-react/src/subsystem/nodes.tsx';
    const fullWidth = moduleBadgeWidth(deep);
    // Enough room for one more middle segment, but not the full path.
    const oneMore = 'packages/…/subsystem/nodes.tsx';
    const roomy = moduleBadgeWidth(oneMore) + 10;
    const hovered = moduleBadgeHoverLabel(deep, roomy);
    expect(hovered).toContain('…');
    expect(hovered).not.toBe(deep);
    expect(hovered.startsWith('packages/…/')).toBe(true);
    // Reveals more than the bare first + last, without passing the budget.
    expect(moduleBadgeWidth(hovered)).toBeGreaterThan(moduleBadgeWidth('packages/…/nodes.tsx'));
    expect(moduleBadgeWidth(hovered)).toBeLessThanOrEqual(roomy);
    expect(moduleBadgeWidth(hovered)).toBeLessThanOrEqual(fullWidth);
    // With plenty of room it returns the full path.
    expect(moduleBadgeHoverLabel(deep, fullWidth + 8)).toBe(deep);
  });

  test('moduleBadgeWidth estimates a label strictly wider than its shorter precursor', () => {
    expect(moduleBadgeWidth('src/…/nodes.tsx')).toBeLessThan(moduleBadgeWidth('packages/…/nodes.tsx'));
  });
});

describe('boundary frame min width (process / package badges)', () => {
  test('boundaryMinWidthForBadge reserves the full label plus padding', () => {
    const label = 'principal-studio/worker';
    const min = boundaryMinWidthForBadge(label);
    // Clears the bare badge by an inset on both ends plus the frame border.
    expect(min - moduleBadgeWidth(label)).toBe(MODULE_BADGE_INSET * 2 + 4);
    expect(min).toBeGreaterThanOrEqual(moduleBadgeWidth(label));
    // Longer labels need wider frames.
    expect(boundaryMinWidthForBadge('principal-studio/renderer-worker')).toBeGreaterThan(min);
  });
});

describe('reorderTrails', () => {
  const wts: SubsystemTrail[] = [
    { id: 'a', title: 'A', steps: [] },
    { id: 'b', title: 'B', steps: [] },
    { id: 'c', title: 'C', steps: [] },
  ];
  const ids = (list: SubsystemTrail[]) => list.map((w) => w.id);

  test('moves an item forward to the target index', () => {
    expect(ids(reorderTrails(wts, 0, 2))).toEqual(['b', 'c', 'a']);
  });

  test('moves an item backward to the target index', () => {
    expect(ids(reorderTrails(wts, 2, 0))).toEqual(['c', 'a', 'b']);
  });

  test('returns a new array and leaves the input untouched', () => {
    const next = reorderTrails(wts, 1, 2);
    expect(next).not.toBe(wts);
    expect(ids(wts)).toEqual(['a', 'b', 'c']);
    expect(ids(next)).toEqual(['a', 'c', 'b']);
  });

  test('no-op when source and target match', () => {
    expect(ids(reorderTrails(wts, 1, 1))).toEqual(['a', 'b', 'c']);
  });

  test('out-of-range source returns a shallow copy unchanged', () => {
    const next = reorderTrails(wts, 5, 0);
    expect(next).not.toBe(wts);
    expect(ids(next)).toEqual(['a', 'b', 'c']);
  });

  test('clamps a target beyond the end to the last slot', () => {
    expect(ids(reorderTrails(wts, 0, 99))).toEqual(['b', 'c', 'a']);
  });
});

describe('trailLayoutOrder', () => {
  const trails: SubsystemTrail[] = [
    {
      id: 't1',
      title: 'T1',
      steps: [
        { from: 'c', to: 'd', mechanism: 'call' },
        { from: 'd', to: 'a', mechanism: 'call' },
      ],
    },
    { id: 't2', title: 'T2', steps: [{ from: 'b', to: 'ext', mechanism: 'http' }] },
  ];

  test('ranks aliases by first appearance across trails, then the rest in given order', () => {
    const order = trailLayoutOrder(trails, ['a', 'b', 'c', 'd', 'e', 'external:ext']);
    expect([...order.entries()]).toEqual([
      ['c', 0],
      ['d', 1],
      ['a', 2],
      ['b', 3],
      ['external:ext', 4],
      ['e', 5],
    ]);
  });

  test('skips trail aliases the graph does not draw and keeps ranks dense', () => {
    const order = trailLayoutOrder(trails, ['a', 'd']);
    expect([...order.entries()]).toEqual([['d', 0], ['a', 1]]);
  });

  test('no trails: plain given order', () => {
    expect([...trailLayoutOrder(undefined, ['y', 'x']).entries()]).toEqual([['y', 0], ['x', 1]]);
  });
});
describe('reorderTargetIndex', () => {
  // Boundaries are the n+1 gaps between rows: 0 is above row 0, n is below
  // the last row. Dragging row `from` to boundary `b` lands it at b, minus one
  // when b is past from (removing the row shifts later gaps down).
  test('dragging down past a row lands after it', () => {
    expect(reorderTargetIndex(2, 0)).toBe(1);
    expect(reorderTargetIndex(3, 0)).toBe(2);
  });

  test('dragging up lands at the boundary', () => {
    expect(reorderTargetIndex(0, 2)).toBe(0);
    expect(reorderTargetIndex(1, 2)).toBe(1);
  });

  test('the boundaries around the dragged row are no-ops', () => {
    expect(reorderTargetIndex(1, 1)).toBe(1);
    expect(reorderTargetIndex(2, 1)).toBe(1);
  });

  test('dropping the first row above itself is a no-op', () => {
    expect(reorderTargetIndex(0, 0)).toBe(0);
  });

  test('composes with reorderTrails to match the indicator', () => {
    const wts: SubsystemTrail[] = [
      { id: 'a', title: 'A', steps: [] },
      { id: 'b', title: 'B', steps: [] },
      { id: 'c', title: 'C', steps: [] },
    ];
    // Drag A onto the gap below B (boundary 2) → A lands between B and C.
    const target = reorderTargetIndex(2, 0);
    expect(reorderTrails(wts, 0, target).map((w) => w.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('graphify-native edges', () => {
  const doc = {
    components: comps,
  };
  const graphify = [
    { id: 'g1', from: 'reader', to: 'dst', relation: 'imports' },
    { id: 'g2', from: 'reader', to: 'dst', relation: 'contains' },
  ];

  test('deriveGraphEdges tags graphify relations with provenance + raw verb', () => {
    const [e] = deriveGraphEdges({ ...doc, graphifyRelations: graphify });
    expect(e.provenance).toBe('graphify');
    expect(e.mechanism).toBe('imports');
  });

  test('trail edges keep no graphify provenance', () => {
    const [e] = deriveGraphEdges({
      trails: [trails[0]!],
    });
    expect(e.provenance).toBeUndefined();
    expect(e.mechanism).toBe('calls');
  });

  test('graphify edges color from the separate palette', () => {
    expect(edgeColor({ mechanism: 'imports', provenance: 'graphify' })).toBe(
      GRAPHIFY_RELATION_COLOR.imports,
    );
    expect(edgeColor({ mechanism: 'imports', provenance: 'graphify' })).not.toBe(
      MECHANISM_COLOR.calls,
    );
  });

  test('unknown graphify verb falls back, never undefined', () => {
    expect(edgeColor({ mechanism: 'brand_new_verb', provenance: 'graphify' })).toBe(
      GRAPHIFY_RELATION_FALLBACK_COLOR,
    );
  });

  test('subsystem mechanism color is unaffected by the graphify palette', () => {
    expect(edgeColor({ mechanism: 'calls' })).toBe(MECHANISM_COLOR.calls);
  });

  test('graphify edges all share the graphify stroke style', () => {
    expect(edgeStrokeStyle({ mechanism: 'imports', provenance: 'graphify' })).toBe(
      GRAPHIFY_RELATION_STYLE,
    );
  });

  test('convertSubsystemToEdges carries provenance into edge data', () => {
    const edges = convertSubsystemToEdges(doc, graphify);
    const g = edges.find((e) => e.id === 'g1');
    expect((g?.data as { provenance?: string })?.provenance).toBe('graphify');
    expect((g?.data as { mechanism?: string })?.mechanism).toBe('imports');
  });
});

describe('unroutedEdgeIds', () => {
  test('lists shown edges with no elkPath', () => {
    const ids = unroutedEdgeIds([
      { id: 'routed', data: { elkPath: 'M 0 0 L 10 0' } },
      { id: 'no-path', data: { mechanism: 'calls' } },
      { id: 'no-data' },
      { id: 'empty-path', data: { elkPath: '' } },
    ]);
    expect(ids).toEqual(['no-path', 'no-data', 'empty-path']);
  });

  test('skips hidden edges', () => {
    expect(unroutedEdgeIds([{ id: 'hidden', hidden: true, data: {} }])).toEqual([]);
  });
});

describe('an external that names a resource', () => {
  const githubApp = {
    construct: 'external' as const,
    declaration: {
      kind: 'external' as const,
      resource: {
        resourceKey: 'github:app:acme-review-bot',
        provider: 'github',
        resourceType: 'app',
        name: 'acme-review-bot',
      },
    },
  };

  test('reads as its kind, not as "external"', () => {
    expect(constructBadgeLabel(githubApp)).toBe('GitHub App');
    expect(constructBadgeLabel({ construct: 'external' })).toBe('external');
  });

  test('a kind we hold nothing about stays "external"', () => {
    expect(
      constructBadgeLabel({
        construct: 'external',
        declaration: {
          kind: 'external',
          resource: { resourceKey: 'acme:thing:x', provider: 'acme', resourceType: 'thing', name: 'x' },
        },
      }),
    ).toBe('external');
  });

  test('only an external carries one', () => {
    expect(constructBadgeLabel({ ...githubApp, construct: 'function' })).toBe('function');
  });

  test('the node is wide enough for its open button', () => {
    const plain = nodeMinWidthForBadges({
      construct: 'external',
      // Same label length, no resource.
      stereotype: 'GitHub App',
    });
    expect(nodeMinWidthForBadges(githubApp)).toBeGreaterThanOrEqual(plain);
  });
});
