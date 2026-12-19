/**
 * Find where a symbol is declared when its claimed file is gone.
 *
 * WHY. A renamed or split file leaves a component pointing at a path that no
 * longer exists. A graph answers "where is it now" from its node list. The
 * checkout answers it too: the files that mention the name are few, and each
 * can be parsed to see whether it declares the symbol.
 *
 * HOW. `git grep` lists the tracked files that contain the name as a word, so
 * ignored and untracked files are never read. Each one with a grammar is
 * parsed and asked for an exact anchor. A qualified name (`Feed.merge`) is
 * looked for by its owner, and only a declaration under that owner counts:
 * `merge` alone is declared all over a checkout. One file is a move that can be applied;
 * several are candidates for someone to choose between; none is no answer.
 */

import { spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { CONSTRUCT_GRAMMARS } from './grammar'
import { safeSource } from './declarations'
import { resolveSourceAnchor } from './source-anchor'

/** Files parsed for one symbol. A name in more files than this is not looked for. */
const MAX_FILES = 200
const GREP_MAX_BYTES = 8 * 1024 * 1024

export interface SymbolFile {
  file: string
  /** The id of the declaration, in the form source anchors use. */
  nodeId: string
  label: string
}

function filesMentioning(repoRoot: string, name: string): string[] | null {
  const globs = Object.keys(CONSTRUCT_GRAMMARS).map((ext) => `*${ext}`)
  const proc = spawnSync(
    'git',
    ['-C', repoRoot, 'grep', '-l', '-w', '-F', '-z', '-e', name, '--', ...globs],
    {
      encoding: 'utf8',
      maxBuffer: GREP_MAX_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  )
  // 1 is "no file matched"; anything else is a failure to ask.
  if (proc.status === 1) return []
  if (proc.status !== 0) return null
  return (proc.stdout ?? '').split('\0').filter(Boolean)
}

/**
 * The tracked files, other than `exceptFile`, that declare `symbol`. Null when
 * the checkout could not be searched or the name is too common to look for.
 */
export async function findSymbolFiles(input: {
  repoRoot: string
  symbol: string
  construct?: string
  exceptFile?: string
}): Promise<SymbolFile[] | null> {
  const symbol = input.symbol.trim()
  const qualified = symbol.includes('.')
  const name = symbol.split('.')[0] ?? symbol
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return null

  let root: string
  try {
    root = await fs.realpath(input.repoRoot)
  } catch {
    return null
  }
  const mentioned = filesMentioning(root, name)
  if (!mentioned || mentioned.length > MAX_FILES) return null

  const found: SymbolFile[] = []
  for (const file of mentioned) {
    if (file === input.exceptFile) continue
    let content: string
    try {
      content = await safeSource(root, file)
    } catch {
      continue
    }
    const sourced = await resolveSourceAnchor({
      file,
      content,
      symbol,
      construct: input.construct,
    })
    const declared = sourced?.declaration?.symbol
    const node =
      sourced?.anchor.resolution === 'exact' &&
      (!qualified || declared === symbol || declared?.endsWith(`.${symbol}`))
        ? sourced.anchor.node
        : null
    if (node) {
      found.push({ file, nodeId: String(node.id), label: String(node.label ?? '') })
    }
  }
  return found.sort((a, b) => a.file.localeCompare(b.file))
}
