import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SubsystemComponent } from '../../types/subsystem-model'
import type { GraphifyAuditProvider } from '../graphify-provider'
import { verifySubsystemComponent, type VerifyComponentDeps } from './component'
import { resolveSourceAnchor } from './source-anchor'
import { findSymbolFiles } from './source-relocate'
import { NO_SOURCE_TYPES, compareSourceSignature } from './source-signature'

const TS = [
  'export function load(id: string, opts: LoadOptions): Promise<FeedState> {', // 1
  '  return fetchFeed(id, opts)', //                                              2
  '}', //                                                                         3
  '', //                                                                          4
  'export const save = async (feed: Feed, to?: Store) => {', //                   5
  '  await to?.put(feed)', //                                                     6
  '}', //                                                                         7
  '', //                                                                          8
  'export function pick(x: string): Feed;', //                                    9
  'export function pick(x: number): Poller;', //                                  10
  'export function pick(x: unknown): Feed | Poller {', //                         11
  '  return x as never', //                                                       12
  '}', //                                                                         13
  '', //                                                                          14
  'export class Feed {', //                                                       15
  '  merge(other: Feed): Feed { return other }', //                               16
  '}', //                                                                         17
  '',
].join('\n')

const declared = async (file: string, content: string, symbol: string) => {
  const found = await resolveSourceAnchor({ file, content, symbol })
  return [found!.declaration!, ...found!.overloads].map((d) => d.signature!)
}
const check = async (
  symbol: string,
  parameters: string[],
  returnType?: string,
  file = 'feed.ts',
  content = TS,
) =>
  compareSourceSignature(
    { parameters: parameters.map((type) => ({ type })), returnType },
    await declared(file, content, symbol),
  )

describe('a declaration states its signature', () => {
  test('parameter and return types are read as they are written', async () => {
    expect((await declared('feed.ts', TS, 'load'))[0]).toEqual({
      parameters: [
        { name: 'id', type: 'string' },
        { name: 'opts', type: 'LoadOptions' },
      ],
      returnType: 'Promise<FeedState>',
    })
  })

  test('an arrow function assigned to a constant is read the same way', async () => {
    expect((await declared('feed.ts', TS, 'save'))[0]).toEqual({
      parameters: [
        { name: 'feed', type: 'Feed' },
        { name: 'to', type: 'Store' },
      ],
      returnType: undefined,
    })
  })

  test('Python and Go annotations are read too', async () => {
    const py = 'def load(id: str, opts: LoadOptions = None) -> FeedState:\n    pass\n'
    expect((await declared('feed.py', py, 'load'))[0]).toMatchObject({
      parameters: [{ type: 'str' }, { type: 'LoadOptions' }],
      returnType: 'FeedState',
    })
    const go = 'package feed\n\nfunc Load(id string, opts LoadOptions) (FeedState, error) {\n\treturn FeedState{}, nil\n}\n'
    expect((await declared('feed.go', go, 'Load'))[0]).toMatchObject({
      parameters: [{ type: 'string' }, { type: 'LoadOptions' }],
      returnType: '(FeedState, error)',
    })
  })
})

describe('compareSourceSignature', () => {
  test('the same named types match, whatever wraps them', async () => {
    expect(await check('load', ['string', 'LoadOptions'], 'FeedState')).toMatchObject({
      match: true,
      skipped: false,
    })
    expect(await check('Feed.merge', ['Feed'], 'Feed')).toMatchObject({ match: true, skipped: false })
  })

  test('a parameter type the source does not declare is a mismatch', async () => {
    expect(await check('load', ['string', 'Options'], 'FeedState')).toMatchObject({
      match: false,
      skipped: false,
      reason: 'parameter_types_mismatch',
      inferred: { parameterTypes: ['LoadOptions'] },
    })
  })

  test('a wrong return type is a mismatch', async () => {
    expect(await check('load', ['string', 'LoadOptions'], 'Feed')).toMatchObject({
      match: false,
      reason: 'return_type_mismatch',
    })
  })

  test('a claim about an inferred return type is skipped, not failed', async () => {
    expect(await check('save', ['Feed', 'Store'], 'Promise<Receipt>')).toMatchObject({
      match: true,
      skipped: true,
      skipCode: NO_SOURCE_TYPES,
    })
    // With nothing claimed about it, there is nothing left unconfirmed.
    expect(await check('save', ['Feed', 'Store'])).toMatchObject({ match: true, skipped: false })
  })

  test('untyped parameters say nothing about a claim of types', async () => {
    const js = 'export function load(id, opts) {\n  return id\n}\n'
    expect(await check('load', ['string', 'LoadOptions'], undefined, 'feed.js', js)).toMatchObject({
      skipped: true,
      skipCode: NO_SOURCE_TYPES,
    })
    expect(await check('load', [], undefined, 'feed.js', js)).toMatchObject({ match: true, skipped: false })
  })

  test('a claim may describe an overload or the body', async () => {
    expect(await check('pick', ['number'], 'Poller')).toMatchObject({ match: true, skipped: false })
    expect(await check('pick', ['unknown'], 'Feed | Poller')).toMatchObject({ match: true, skipped: false })
    expect(await check('pick', ['string'], 'Store')).toMatchObject({ match: false })
  })
})

// ---------------------------------------------------------------------------
// A file that moved, in a real checkout.
// ---------------------------------------------------------------------------

const PURL = 'pkg:github/acme/app'
let root: string
const git = (...args: string[]) =>
  spawnSync('git', ['-C', root, ...args], { stdio: 'ignore' })

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'source-relocate-'))
  mkdirSync(join(root, 'src/feeds'), { recursive: true })
  mkdirSync(join(root, 'src/admin'), { recursive: true })
  writeFileSync(join(root, 'src/feeds/load.ts'), TS)
  writeFileSync(join(root, 'src/caller.ts'), "import { load } from './feeds/load'\nload('a', {})\n")
  writeFileSync(join(root, 'src/feeds/panel.ts'), 'export function Panel() {}\n')
  writeFileSync(join(root, 'src/admin/panel.ts'), 'export function Panel() {}\n')
  writeFileSync(join(root, 'untracked.ts'), 'export function load() {}\n')
  git('init', '-q')
  git('add', 'src')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('findSymbolFiles', () => {
  test('finds the one tracked file that declares the symbol, not its callers', async () => {
    const found = await findSymbolFiles({ repoRoot: root, symbol: 'load' })
    expect(found?.map((f) => f.file)).toEqual(['src/feeds/load.ts'])
  })

  test('lists every file when more than one declares it', async () => {
    const found = await findSymbolFiles({ repoRoot: root, symbol: 'Panel' })
    expect(found?.map((f) => f.file)).toEqual(['src/admin/panel.ts', 'src/feeds/panel.ts'])
  })

  test('a symbol declared nowhere is an empty answer', async () => {
    expect(await findSymbolFiles({ repoRoot: root, symbol: 'gone' })).toEqual([])
  })

  test('a folder that is not a checkout cannot be searched', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'not-a-repo-'))
    try {
      expect(await findSymbolFiles({ repoRoot: plain, symbol: 'load' })).toBeNull()
    } finally {
      rmSync(plain, { recursive: true, force: true })
    }
  })
})

describe('verifySubsystemComponent with no graph', () => {
  const noGraph = (): GraphifyAuditProvider => ({
    ensureCurrent: async () => ({ ensured: [], failed: [] }),
    readiness: async () => ({
      status: 'not_ready',
      purls: [{ purl: PURL, status: 'missing', repoRoot: root }],
    }),
    resolveRepoRoot: () => root,
    loadGraph: async () => null,
  })
  const verify = (over: Partial<SubsystemComponent>) => {
    const c = {
      alias: 'c',
      name: 'c',
      construct: 'function',
      purl: PURL,
      ...over,
    } as SubsystemComponent
    const deps: VerifyComponentDeps = {
      loadModel: async () => ({ id: 'm', components: [c] }),
      findAcceptedSpanAugmentation: async () => null,
      findAcceptedConstructAugmentation: async () => null,
      findAcceptedSignatureAugmentation: async () => null,
    }
    return verifySubsystemComponent('m', 'c', { dryRun: true, graphifyProvider: noGraph() }, deps)
  }
  const declaration = (types: string[], returnType?: string) => ({
    kind: 'function',
    parameters: types.map((type, i) => ({ name: `p${i}`, type })),
    returnType,
  })

  test('a moved file is found and offered', async () => {
    const r = await verify({ symbol: 'load', file: 'src/load.ts' })
    expect(r.file?.exists).toBe(false)
    expect(r.anchor).toMatchObject({ resolution: 'missing', source: 'source' })
    expect(r.fileSuggest?.file).toBe('src/feeds/load.ts')
  })

  test('a symbol now in two files is offered as candidates', async () => {
    const r = await verify({ symbol: 'Panel', file: 'src/panel.ts' })
    expect(r.fileSuggest).toBeUndefined()
    expect(r.fileCandidates?.map((f) => f.file)).toEqual(['src/admin/panel.ts', 'src/feeds/panel.ts'])
  })

  test('a true signature is confirmed', async () => {
    const r = await verify({
      symbol: 'load',
      file: 'src/feeds/load.ts',
      declaration: declaration(['string', 'LoadOptions'], 'Promise<FeedState>'),
    } as Partial<SubsystemComponent>)
    expect(r.ok).toBe(true)
    expect(r.signature).toMatchObject({ match: true, skipped: false })
  })

  test('a false signature fails the component', async () => {
    const r = await verify({
      symbol: 'load',
      file: 'src/feeds/load.ts',
      declaration: declaration(['string', 'Options'], 'Promise<FeedState>'),
    } as Partial<SubsystemComponent>)
    expect(r.ok).toBe(false)
    expect(r.code).toBe('signature_mismatch')
  })
})

describe('what the bag cannot see is not a contradiction', () => {
  const tsx = [
    'export function Pane({ feed }: { feed: Feed }): { node: Node } {',
    '  return { node: render(feed) }',
    '}',
    '',
  ].join('\n')

  test('names inside an inline object type are skipped, not failed', async () => {
    expect(await check('Pane', ['Feed'], 'Node', 'pane.ts', tsx)).toMatchObject({
      match: true,
      skipped: true,
      skipCode: NO_SOURCE_TYPES,
    })
  })
})

describe('a qualified name is found under its owner only', () => {
  test('a method is not confused with every function of its name', async () => {
    writeFileSync(join(root, 'src/feeds/merge.ts'), 'export function merge() {}\n')
    git('add', 'src')
    const found = await findSymbolFiles({ repoRoot: root, symbol: 'Feed.merge' })
    expect(found?.map((f) => f.file)).toEqual(['src/feeds/load.ts'])
  })
})
