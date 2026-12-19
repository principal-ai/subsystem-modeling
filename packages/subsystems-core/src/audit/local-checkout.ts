/**
 * A host's local checkouts, as the audit sees them: which commit each is at
 * and a fingerprint of its uncommitted changes.
 *
 * A CLI host and Studio compute the same identity for a checkout from here, so
 * a saved audit is recognised as current, or stale, by either.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { AuditCheckoutSlot } from './engine'
import type {
  AuditCheckoutModel,
  AuditCheckoutProvider,
  AuditCheckoutReadiness,
} from './checkout-provider'
import { isRepoPurl, purlRepoKey } from './paths'

const GIT_STDOUT_MAX_BYTES = 32 * 1024 * 1024
const UNTRACKED_HASH_MAX_BYTES = 1_048_576
const GIT_PROBE_TTL_MS = 2000

/** Filesystem-safe directory name for a purl repo key. */
export function sanitizePurlDirName(purlKey: string): string {
  const stripped = purlKey.replace(/^pkg:/i, '')
  const cleaned = stripped
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
  return cleaned || 'unknown'
}

/** A checkout's identity: `headSha`, or `headSha+dirtyHash` when dirty. */
export function cacheSlotKey(
  headSha: string,
  dirtyHash: string | null,
): string {
  return dirtyHash ? `${headSha}+${dirtyHash}` : headSha
}

function gitStdout(repoRoot: string, args: string[]): string | null {
  const proc = spawnSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    maxBuffer: GIT_STDOUT_MAX_BYTES,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  if (proc.status !== 0) return null
  return (proc.stdout ?? '').slice(0, GIT_STDOUT_MAX_BYTES)
}

function computeDirtyHash(
  status: string,
  diff: string,
  untrackedRaw: string,
  repoRoot: string,
): string {
  const hasher = createHash('sha256')
  hasher.update('status\0')
  hasher.update(status)
  hasher.update('\0diff\0')
  hasher.update(diff)
  hasher.update('\0untracked\0')
  if (untrackedRaw) {
    const paths = untrackedRaw.split('\0').filter(Boolean)
    paths.sort()
    for (const rel of paths) {
      hasher.update(rel)
      hasher.update('\0')
      const abs = join(repoRoot, rel)
      try {
        const st = statSync(abs)
        if (!st.isFile()) {
          hasher.update(`dir:${st.size}\0`)
          continue
        }
        hasher.update(`size:${st.size}\0`)
        if (st.size <= UNTRACKED_HASH_MAX_BYTES) {
          hasher.update(readFileSync(abs))
        } else {
          hasher.update(`mtime:${Math.floor(st.mtimeMs)}\0`)
        }
      } catch {
        hasher.update('missing\0')
      }
      hasher.update('\0')
    }
  }
  return hasher.digest('hex').slice(0, 16)
}

interface GitProbe {
  at: number
  headSha: string | null
  dirtyHash: string | null
}

export interface LocalCheckoutConfig {
  /** Resolve a purl repo key to a local checkout root. */
  resolveRepoRoot(purl: string): string | null
}

export interface CurrentLocalCheckout {
  purlKey: string
  repoRoot: string
  headSha: string
  dirtyHash: string | null
  slotKey: string
}

/** A read-only view of one host's local checkouts. */
export class LocalCheckouts {
  private readonly probes = new Map<string, GitProbe>()

  constructor(private readonly config: LocalCheckoutConfig) {}

  resolveRepoRoot(purl: string): string | null {
    return this.config.resolveRepoRoot(purl)
  }

  private probe(repoRoot: string): GitProbe {
    const cached = this.probes.get(repoRoot)
    if (cached && Date.now() - cached.at < GIT_PROBE_TTL_MS) return cached
    const headSha = gitStdout(repoRoot, ['rev-parse', 'HEAD'])?.trim() || null
    const status = gitStdout(repoRoot, ['status', '--porcelain=v1'])
    let dirtyHash: string | null = null
    if (headSha && status?.trim()) {
      const diff =
        gitStdout(repoRoot, ['diff', 'HEAD', '--binary']) ?? ''
      const untrackedRaw =
        gitStdout(repoRoot, [
          'ls-files',
          '-z',
          '--others',
          '--exclude-standard',
        ]) ?? ''
      dirtyHash = computeDirtyHash(status, diff, untrackedRaw, repoRoot)
    }
    const probe: GitProbe = { at: Date.now(), headSha, dirtyHash }
    this.probes.set(repoRoot, probe)
    return probe
  }

  /** The checkout a purl resolves to, at its current commit and changes. */
  async current(
    purl: string,
    options?: { repoRoot?: string },
  ): Promise<CurrentLocalCheckout | null> {
    const purlKey = purlRepoKey(purl)
    if (!purlKey) return null
    const repoRoot =
      options?.repoRoot?.trim() || this.config.resolveRepoRoot(purlKey)
    if (!repoRoot || !existsSync(repoRoot)) return null
    const { headSha, dirtyHash } = this.probe(repoRoot)
    if (!headSha) return null
    return {
      purlKey,
      repoRoot,
      headSha,
      dirtyHash,
      slotKey: cacheSlotKey(headSha, dirtyHash),
    }
  }

  /** Fingerprint input: the checkout's commit and local changes. */
  async resolveCheckoutSlot(
    purl: string,
    options?: { repoRoot?: string },
  ): Promise<AuditCheckoutSlot | null> {
    const checkout = await this.current(purl, options)
    return checkout ? { slotKey: checkout.slotKey } : null
  }

  async readiness(model: AuditCheckoutModel): Promise<AuditCheckoutReadiness> {
    const seen = new Set<string>()
    const purls: AuditCheckoutReadiness['purls'] = []
    for (const component of model.components) {
      const key = purlRepoKey(component.purl)
      if (!key || !isRepoPurl(key) || seen.has(key)) continue
      seen.add(key)
      const checkout = await this.current(key)
      purls.push(
        checkout
          ? { purl: key, status: 'ready', repoRoot: checkout.repoRoot }
          : { purl: key, status: 'unavailable' },
      )
    }
    purls.sort((a, b) => a.purl.localeCompare(b.purl))
    const ready = purls.filter((p) => p.status === 'ready').length
    return {
      status:
        ready === 0 ? 'unavailable' : ready === purls.length ? 'possible' : 'partial',
      purls,
    }
  }

  provider(): AuditCheckoutProvider {
    return {
      readiness: (model) => this.readiness(model),
      resolveRepoRoot: (purl) => this.config.resolveRepoRoot(purl),
    }
  }
}

/** A provider plus the fingerprint resolver, for one host. */
export function createLocalAuditCheckoutProvider(
  config: LocalCheckoutConfig,
): AuditCheckoutProvider & {
  resolveCheckoutSlot(
    purl: string,
    options?: { repoRoot?: string },
  ): Promise<AuditCheckoutSlot | null>
} {
  const checkouts = new LocalCheckouts(config)
  return Object.assign(checkouts.provider(), {
    resolveCheckoutSlot: (purl: string, options?: { repoRoot?: string }) =>
      checkouts.resolveCheckoutSlot(purl, options),
  })
}
