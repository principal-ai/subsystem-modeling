/**
 * Studio and the CLI must agree on a checkout's HEAD(+dirty) identity, so this
 * pins readiness states and fingerprint inputs.
 */

import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  cacheSlotKey,
  createLocalAuditCheckoutProvider,
  sanitizePurlDirName,
} from './local-checkout'

const PURL = 'pkg:github/acme/widget'

function git(root: string, args: string[]): string {
  const res = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed`)
  return res.stdout ?? ''
}

function makeRepo(): { root: string; head: string } {
  const root = mkdtempSync(join(tmpdir(), 'lf-repo-'))
  git(root, ['init', '-q'])
  git(root, ['config', 'user.email', 'test@example.com'])
  git(root, ['config', 'user.name', 'Test'])
  writeFileSync(join(root, 'a.ts'), 'export const a = 1\n')
  git(root, ['add', '.'])
  git(root, ['commit', '-q', '-m', 'init'])
  return { root, head: git(root, ['rev-parse', 'HEAD']).trim() }
}

describe('local checkouts', () => {
  test('a checkout is ready and identified by its commit', async () => {
    const { root, head } = makeRepo()
    try {
      const provider = createLocalAuditCheckoutProvider({ resolveRepoRoot: () => root })
      const readiness = await provider.readiness({
        components: [{ purl: PURL, construct: 'function' }],
      })
      expect(readiness).toEqual({
        status: 'possible',
        purls: [{ purl: PURL, status: 'ready', repoRoot: root }],
      })
      expect(await provider.resolveCheckoutSlot(PURL)).toEqual({
        slotKey: cacheSlotKey(head, null),
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('local changes change the identity', async () => {
    const { root, head } = makeRepo()
    try {
      writeFileSync(join(root, 'a.ts'), 'export const a = 2\n')
      const provider = createLocalAuditCheckoutProvider({ resolveRepoRoot: () => root })
      const slot = await provider.resolveCheckoutSlot(PURL)
      expect(slot?.slotKey.startsWith(`${head}+`)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('an unresolved checkout is unavailable, and one of two is partial', async () => {
    const { root } = makeRepo()
    try {
      const none = createLocalAuditCheckoutProvider({ resolveRepoRoot: () => null })
      const missing = await none.readiness({ components: [{ purl: PURL }] })
      expect(missing.status).toBe('unavailable')
      expect(missing.purls).toEqual([{ purl: PURL, status: 'unavailable' }])
      expect(await none.resolveCheckoutSlot(PURL)).toBeNull()

      const one = createLocalAuditCheckoutProvider({
        resolveRepoRoot: (purl) => (purl === PURL ? root : null),
      })
      const partial = await one.readiness({
        components: [{ purl: PURL }, { purl: 'pkg:github/acme/other' }],
      })
      expect(partial.status).toBe('partial')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('non-repo purls are ignored', async () => {
    const provider = createLocalAuditCheckoutProvider({ resolveRepoRoot: () => null })
    const readiness = await provider.readiness({
      components: [{ purl: 'external:internal' }, { purl: undefined }],
    })
    expect(readiness).toEqual({ status: 'unavailable', purls: [] })
  })

  test('sanitizePurlDirName is filesystem-safe', () => {
    expect(sanitizePurlDirName(PURL)).toBe('github-acme-widget')
  })
})
