import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SubsystemComponent } from '../../types/subsystem-model'
import type { GraphifyAuditProvider } from '../graphify-provider'
import { hashContentRange } from '../hash'
import {
  verifySubsystemComponent,
  verifyVerdict,
  type VerifyComponentDeps,
} from './component'
import { constructOfDeclaration, resolveSourceAnchor } from './source-anchor'

const FILE = 'src/feed.ts'
const SOURCE = [
  "import { open } from './db'", //                      1
  '', //                                                 2
  'export interface FeedState {', //                     3
  '  cursor: string', //                                 4
  '}', //                                                5
  '', //                                                 6
  'export function load(id: string): FeedState;', //     7
  'export function load(id: number): FeedState;', //     8
  'export function load(id: unknown): FeedState {', //   9
  "  return { cursor: String(id) }", //                  10
  '}', //                                                11
  '', //                                                 12
  'export class Feed {', //                              13
  '  start(): void {', //                                14
  '    open()', //                                       15
  '  }', //                                              16
  '}', //                                                17
  '', //                                                 18
  'export class Poller {', //                            19
  '  start(): void {}', //                               20
  '}', //                                                21
  '', //                                                 22
  'export const feeds = new Map<string, FeedState>()', // 23
  '',
].join('\n')

const anchor = (symbol: string, storedSpan?: { startLine: number }) =>
  resolveSourceAnchor({ file: FILE, content: SOURCE, symbol, storedSpan })

describe('resolveSourceAnchor', () => {
  test('a declared symbol is exact, at the line of its declaration', async () => {
    const found = await anchor('FeedState')
    expect(found?.anchor.resolution).toBe('exact')
    expect(found?.anchor.node?.source_location).toBe('L3')
    expect(found?.anchor.node?.source_file).toBe(FILE)
    expect(found?.declaration).toMatchObject({ startLine: 3, endLine: 5 })
  })

  test('overload signatures and the body after them are one declaration', async () => {
    const found = await anchor('load')
    expect(found?.anchor.resolution).toBe('exact')
    expect(found?.anchor.node?.source_location).toBe('L9')
  })

  test('a qualified name picks the method of that class', async () => {
    const found = await anchor('Poller.start')
    expect(found?.anchor.resolution).toBe('exact')
    expect(found?.anchor.node?.source_location).toBe('L20')
  })

  test('a simple name two classes declare is ambiguous, never a pick', async () => {
    const found = await anchor('start')
    expect(found?.anchor.resolution).toBe('ambiguous')
    expect(found?.anchor.node).toBeNull()
    expect(found?.anchor.candidates).toHaveLength(2)
  })

  test('a symbol the file does not declare is file-only', async () => {
    const found = await anchor('missing')
    expect(found?.anchor.resolution).toBe('file-only')
    expect(found?.declaration).toBeNull()
  })

  test('a file with no grammar cannot be anchored from source', async () => {
    expect(
      await resolveSourceAnchor({ file: 'notes.zig', content: 'x', symbol: 'x' }),
    ).toBeNull()
  })

  test('a decorated declaration anchors where its stored span starts', async () => {
    const py = ['@cache', 'def load():', '    return 1', ''].join('\n')
    const at = async (storedSpan?: { startLine: number }) =>
      (
        await resolveSourceAnchor({
          file: 'feed.py',
          content: py,
          symbol: 'load',
          storedSpan,
        })
      )?.anchor.node?.source_location
    expect(await at()).toBe('L2')
    expect(await at({ startLine: 1 })).toBe('L1')
  })

  test('a variable is not classified: it may be a store or a value', async () => {
    const found = await anchor('feeds')
    expect(constructOfDeclaration(found!.declaration!)).toBe('unknown')
    expect(constructOfDeclaration((await anchor('Feed'))!.declaration!)).toBe('class')
    expect(constructOfDeclaration((await anchor('load'))!.declaration!)).toBe('function')
    expect(constructOfDeclaration((await anchor('Feed.start'))!.declaration!)).toBe('method')
  })
})

// ---------------------------------------------------------------------------
// The verifier, with no Graphify graph for the repository.
// ---------------------------------------------------------------------------

const PURL = 'pkg:github/acme/app'
let root: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'source-anchor-'))
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, FILE), SOURCE)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A provider that knows the checkout and has no graph for it. */
const noGraph = (): GraphifyAuditProvider => ({
  ensureCurrent: async () => {
    throw new Error('no graph is built for an audit')
  },
  readiness: async () => ({
    status: 'not_ready',
    purls: [{ purl: PURL, status: 'missing', repoRoot: root }],
  }),
  resolveRepoRoot: () => root,
  loadGraph: async () => {
    throw new Error('no graph is read when none is ready')
  },
})

const component = (over: Partial<SubsystemComponent>): SubsystemComponent =>
  ({
    alias: 'c',
    name: 'c',
    construct: 'function',
    file: FILE,
    purl: PURL,
    ...over,
  }) as SubsystemComponent

const verify = (c: SubsystemComponent) => {
  const deps: VerifyComponentDeps = {
    loadModel: async () => ({ id: 'm', components: [c] }),
    findAcceptedSpanAugmentation: async () => null,
    findAcceptedConstructAugmentation: async () => null,
    findAcceptedSignatureAugmentation: async () => null,
  }
  return verifySubsystemComponent(
    'm',
    c.alias,
    { dryRun: true, graphifyProvider: noGraph() },
    deps,
  )
}

describe('verifySubsystemComponent with no graph', () => {
  test('a true claim is anchored, classified and offered a span', async () => {
    const r = await verify(component({ symbol: 'load', construct: 'function' }))
    expect(r.ok).toBe(true)
    // The source answered, so the graph cache was never asked about.
    expect(r.cache).toBeUndefined()
    expect(r.anchor).toMatchObject({ resolution: 'exact', source: 'source' })
    expect(r.file?.symbolDeclared).toBe(true)
    expect(r.construct).toMatchObject({ inferred: 'function', match: true })
    // No signature is claimed, so none is checked.
    expect(r.signature).toBeUndefined()
    expect(r.declaration?.freshness).toBe('unanchored')
    expect(r.declaration?.derivation).toMatchObject({ class: 'trivial', endLine: 11 })
    expect(r.declaration?.derivation?.span).toMatchObject({ startLine: 9, endLine: 11 })
    expect(verifyVerdict(r).category).toBe('construct_only')
  })

  test('a stored span that still hashes is fresh', async () => {
    const contentHash = hashContentRange(SOURCE, 13, 17)!
    const r = await verify(
      component({
        symbol: 'Feed',
        construct: 'class',
        declarationSpan: { startLine: 13, endLine: 17, contentHash },
      } as Partial<SubsystemComponent>),
    )
    expect(r.declaration?.freshness).toBe('full')
  })

  test('a stored span whose declaration moved is stale, with a re-pin', async () => {
    // Captured when the class sat two lines higher.
    const contentHash = hashContentRange(SOURCE, 13, 17)!
    const r = await verify(
      component({
        symbol: 'Feed',
        construct: 'class',
        declarationSpan: { startLine: 11, endLine: 15, contentHash },
      } as Partial<SubsystemComponent>),
    )
    expect(r.declaration?.freshness).toBe('stale')
    expect(r.declaration?.repin).toMatchObject({ startLine: 13, endLine: 17, contentHash })
  })

  test('a wrong construct is a mismatch, not a cache failure', async () => {
    const r = await verify(component({ symbol: 'Feed', construct: 'function' }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('construct_mismatch')
    expect(verifyVerdict(r).category).toBe('construct_mismatch')
  })

  test('a store is left unconfirmed, as it is with a graph', async () => {
    const r = await verify(component({ symbol: 'feeds', construct: 'store' }))
    expect(r.ok).toBe(true)
    expect(r.code).toBe('construct_unconfirmed')
    expect(r.construct?.match).toBeNull()
  })

  test('a symbol the file does not declare is reported', async () => {
    const r = await verify(component({ symbol: 'gone' }))
    expect(r.anchor).toMatchObject({ resolution: 'file-only', source: 'source' })
    expect(r.file?.symbolDeclared).toBe(false)
  })

  test('a missing file is still only a missing file', async () => {
    const r = await verify(component({ symbol: 'load', file: 'src/moved.ts' }))
    expect(r.file?.exists).toBe(false)
    expect(r.anchor).toBeUndefined()
    expect(verifyVerdict(r).category).toBe('cache_missing')
  })
})

describe('overloads are told from same-named members', () => {
  test('an interface method and a local of the same name are two declarations', async () => {
    const content = [
      'interface Deps {',
      '  warn(message: string): void',
      '}',
      'export function run(deps: Deps) {',
      '  const warn = deps.warn',
      '  warn("x")',
      '}',
      '',
    ].join('\n')
    const found = await resolveSourceAnchor({ file: 'run.ts', content, symbol: 'warn' })
    expect(found?.anchor.resolution).toBe('ambiguous')
    const named = await resolveSourceAnchor({ file: 'run.ts', content, symbol: 'Deps.warn' })
    expect(named?.anchor.node?.source_location).toBe('L2')
  })
})

describe('a type and a function of one name', () => {
  const content = [
    'export type Panel = { open: boolean }',
    '',
    'export function Panel(props: Panel) {',
    '  return props.open',
    '}',
    '',
  ].join('\n')
  const at = async (construct?: string) =>
    (await resolveSourceAnchor({ file: 'Panel.ts', content, symbol: 'Panel', construct }))?.anchor

  test('the claimed construct says which is meant', async () => {
    expect((await at('function'))?.node?.source_location).toBe('L3')
    expect((await at('type_alias'))?.node?.source_location).toBe('L1')
  })

  test('with no claim, or one that fits neither, it stays ambiguous', async () => {
    expect((await at())?.resolution).toBe('ambiguous')
    expect((await at('class'))?.resolution).toBe('ambiguous')
  })
})

describe('a graph that is ready is not what answers', () => {
  test('the source is asked first, and the graph is never loaded', async () => {
    const c = component({ symbol: 'Feed', construct: 'class' })
    let asked = 0
    const ready: GraphifyAuditProvider = {
      ...noGraph(),
      readiness: async () => {
        asked++
        return { status: 'possible', purls: [{ purl: PURL, status: 'ready', repoRoot: root }] }
      },
      loadGraph: async () => {
        asked++
        return { nodes: [], edges: [] }
      },
    }
    const r = await verifySubsystemComponent(
      'm',
      c.alias,
      { dryRun: true, graphifyProvider: ready },
      {
        loadModel: async () => ({ id: 'm', components: [c] }),
        findAcceptedSpanAugmentation: async () => null,
        findAcceptedConstructAugmentation: async () => null,
        findAcceptedSignatureAugmentation: async () => null,
      },
    )
    expect(r.anchor).toMatchObject({ resolution: 'exact', source: 'source' })
    expect(asked).toBe(0)
  })

  test('a file with no grammar still falls back to the graph', async () => {
    writeFileSync(join(root, 'src/feed.zig'), 'pub fn load() void {}\n')
    const c = component({ symbol: 'load', file: 'src/feed.zig' })
    const r = await verify(c)
    expect(r.anchor).toBeUndefined()
    expect(r.cache?.status).toBe('missing')
  })
})
