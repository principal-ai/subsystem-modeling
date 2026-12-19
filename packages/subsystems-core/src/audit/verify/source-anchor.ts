/**
 * Anchor a component (file + symbol) from a tree-sitter parse of its file.
 *
 * WHY. A Graphify graph is a second copy of what the source already says: where
 * a symbol is declared and what kind of declaration it is. When no graph is
 * ready for a repository the audit used to check nothing past "the file
 * exists". The claimed file is on disk and parseable, so the same questions can
 * be answered from it.
 *
 * WHAT IT DOES NOT ANSWER. One file is parsed, so nothing here follows a symbol
 * to another file (a moved declaration) or resolves the types in a signature.
 * Those still need a graph.
 *
 * The result has the shape of a Graphify anchor, with a node made up from the
 * declaration, so span derivation and declaration freshness run unchanged.
 */

import type { ComponentAnchorResult } from '../../graphify/anchor'
import {
  constructsMatch,
  type InferredGraphifyConstruct,
} from '../../graphify/construct'
import type { GraphifyNode } from '../../graphify/types'
import { parseDeclarations, type ParsedDeclaration } from './declarations'

export interface SourceAnchor {
  anchor: ComponentAnchorResult
  /** The declaration the anchor resolved to, when it is exact. */
  declaration: ParsedDeclaration | null
  /** The overload signatures that declaration is the body of, if any. */
  overloads: ParsedDeclaration[]
}

/** A signature with no body: a TypeScript overload, an abstract method. */
const BODILESS = new Set([
  'function_signature',
  'method_signature',
  'abstract_method_signature',
])

/** The id prefix of a node read from source, never one Graphify issued. */
export const SOURCE_NODE_PREFIX = 'source:'

function nodeFor(
  file: string,
  declaration: ParsedDeclaration,
  line: number,
): GraphifyNode {
  return {
    id: `${SOURCE_NODE_PREFIX}${file}#${declaration.symbol}@L${declaration.startLine}`,
    label: declaration.name,
    file_type: 'code',
    source_file: file,
    source_location: `L${line}`,
  }
}

/**
 * Overload signatures and the body that follows them are one declaration: when
 * every match but one is bodiless, the one with a body is the declaration.
 * Only under one qualified name: an interface's `warn(): void` and a function's
 * own `warn` are two declarations, not an overload and its body.
 */
function withoutOverloads(matches: ParsedDeclaration[]): ParsedDeclaration[] {
  if (matches.length < 2) return matches
  if (matches.some((d) => d.symbol !== matches[0]!.symbol)) return matches
  const bodied = matches.filter((d) => !BODILESS.has(d.nodeType))
  return bodied.length === 1 ? bodied : matches
}

/**
 * The line an anchor reports for a declaration.
 *
 * Graphify reports the declaration itself, after any `export` or decorator
 * wrapper, and stored spans were captured from that line. A span captured from
 * the wrapper's first line is honoured too, so neither reads as moved.
 */
function anchorLine(
  declaration: ParsedDeclaration,
  storedStart: number | undefined,
): number {
  return storedStart === declaration.startLine
    ? declaration.startLine
    : declaration.anchorEnd
}

/**
 * Resolve `symbol` among the declarations of `file`, or null when the file has
 * no grammar and so cannot be anchored from source at all.
 *
 * The qualified name (`Class.method`) is tried first, then the simple name.
 * A type and a function may share a name, so the claimed construct picks
 * between matches of different kinds. More than one match after that is
 * `ambiguous`, never a pick.
 */
export async function resolveSourceAnchor(input: {
  file: string
  content: string
  symbol: string
  /** The construct the model claims, used only to tell same-named matches apart. */
  construct?: string
  storedSpan?: { startLine: number }
}): Promise<SourceAnchor | null> {
  const parsed = await parseDeclarations(input.file, input.content)
  if (!parsed) return null

  const symbol = input.symbol.trim()
  const simple = symbol.split('.').pop() ?? symbol
  let matches = withoutOverloads(
    parsed.declarations.filter((d) => d.symbol === symbol),
  )
  if (matches.length === 0) {
    matches = withoutOverloads(
      parsed.declarations.filter((d) => d.name === simple),
    )
  }

  if (matches.length > 1 && input.construct && input.construct !== 'external') {
    const ofKind = matches.filter((d) =>
      constructsMatch(input.construct, constructOfDeclaration(d)),
    )
    if (ofKind.length === 1) matches = ofKind
  }

  const overloads =
    matches.length === 1
      ? parsed.declarations.filter(
          (d) =>
            d !== matches[0] &&
            d.symbol === matches[0]!.symbol &&
            BODILESS.has(d.nodeType),
        )
      : []

  const node = (d: ParsedDeclaration) =>
    nodeFor(input.file, d, anchorLine(d, input.storedSpan?.startLine))

  if (matches.length === 1) {
    const declaration = matches[0]!
    return {
      anchor: {
        resolution: 'exact',
        node: node(declaration),
        candidates: [],
        triedIds: [],
      },
      declaration,
      overloads,
    }
  }
  if (matches.length > 1) {
    return {
      anchor: {
        resolution: 'ambiguous',
        node: null,
        candidates: matches.slice(0, 8).map(node),
        triedIds: [],
      },
      declaration: null,
      overloads: [],
    }
  }
  return {
    anchor: {
      resolution: parsed.declarations.length > 0 ? 'file-only' : 'missing',
      node: null,
      candidates: parsed.declarations.slice(0, 8).map(node),
      triedIds: [],
    },
    declaration: null,
    overloads: [],
  }
}

/**
 * A parsed declaration's kind in the vocabulary construct claims are checked
 * against. `unknown` where the syntax alone does not say: a variable may be a
 * store or a value, and a Go `type` may be a struct a model calls a class.
 */
export function constructOfDeclaration(
  declaration: ParsedDeclaration,
): InferredGraphifyConstruct {
  if (declaration.nodeType === 'type_spec') return 'unknown'
  switch (declaration.construct) {
    case 'class':
    case 'function':
    case 'method':
    case 'type':
    case 'module':
      return declaration.construct
    default:
      return 'unknown'
  }
}
