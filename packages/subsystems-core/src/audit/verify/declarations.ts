/**
 * Source declaration parsing shared by every audit host.
 *
 * Graphify supplies candidates; source supplies declaration identity, kind and
 * span. No subsystem-model membership, inferred graph kind, or display label
 * alone is accepted as verification.
 */

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Node as SyntaxNode } from 'web-tree-sitter'
import { normalizeDeclarationLine } from '../hash'
import { sharedParserFor, parseWith } from './parser'

/** A callable's declared types, as the source writes them. */
export interface ParsedSignature {
  /** One entry per parameter; `type` is absent where none is annotated. */
  parameters: Array<{ name?: string; type?: string }>
  /** Absent when the return type is left to inference. */
  returnType?: string
}

export interface ParsedDeclaration {
  name: string
  symbol: string
  construct: string
  /** The tree-sitter node type the declaration was read from. */
  nodeType: string
  startLine: number
  endLine: number
  /** Graphify may point at the declaration after an export/decorator wrapper. */
  anchorEnd: number
  hasError: boolean
  contentHash: string
  /** Present for a function or a method. */
  signature?: ParsedSignature
}

const kinds: Record<string, string> = {
  function_declaration: 'function',
  generator_function_declaration: 'function',
  function_definition: 'function',
  function_item: 'function',
  function_signature: 'function',
  class_declaration: 'class',
  abstract_class_declaration: 'class',
  class_definition: 'class',
  class: 'class',
  struct_item: 'class',
  interface_declaration: 'type',
  type_alias_declaration: 'type',
  enum_declaration: 'type',
  type_spec: 'type',
  type_item: 'type',
  enum_item: 'type',
  trait_item: 'type',
  interface: 'type',
  method_definition: 'method',
  method_declaration: 'method',
  method_signature: 'method',
  abstract_method_signature: 'method',
  constructor_declaration: 'method',
  method: 'method',
  singleton_method: 'method',
  public_field_definition: 'field',
  property_signature: 'field',
  const_item: 'variable',
  static_item: 'variable',
  internal_module: 'module',
  module: 'module',
  mod_item: 'module',
}

function declarationKind(node: SyntaxNode): string | undefined {
  if (node.type === 'function_item' && node.parent?.parent?.type === 'impl_item')
    return 'method'
  if (node.type === 'function_definition') {
    let parent = node.parent
    if (parent?.type === 'decorated_definition') parent = parent.parent
    if (parent?.type === 'block' && parent.parent?.type === 'class_definition')
      return 'method'
  }
  if (node.type === 'variable_declarator') {
    const value = node.childForFieldName('value')
    return value &&
      /^(arrow_function|function_expression|generator_function)$/.test(
        value.type,
      )
      ? 'function'
      : 'variable'
  }
  return kinds[node.type]
}

function declarationName(node: SyntaxNode): string | undefined {
  const name = node.childForFieldName('name')
  // Destructured/dynamic names cannot serve as an unambiguous identity.
  if (
    !name ||
    /pattern|computed|subscript|member_expression/.test(name.type)
  )
    return undefined
  return name.text.trim() || undefined
}

/** A type as written, without the `:` or `->` that introduces it. */
function typeText(node: SyntaxNode | null): string | undefined {
  const text = node?.text.replace(/^\s*(:|->)\s*/, '').trim()
  return text || undefined
}

/**
 * The parameter and return types a callable declares. Read off the syntax:
 * nothing is resolved, so a type is the text of its annotation.
 */
function signatureOf(node: SyntaxNode): ParsedSignature {
  const callable =
    node.type === 'variable_declarator'
      ? (node.childForFieldName('value') ?? node)
      : node
  const parameters: ParsedSignature['parameters'] = []
  const list = callable.childForFieldName('parameters')
  if (list) {
    for (const parameter of list.namedChildren) {
      if (!parameter || parameter.type === 'comment') continue
      const name =
        parameter.childForFieldName('pattern') ??
        parameter.childForFieldName('name')
      parameters.push({
        name: (name ?? (parameter.type === 'identifier' ? parameter : null))?.text,
        type: typeText(parameter.childForFieldName('type')),
      })
    }
  } else {
    // An arrow function of one bare parameter: `x => …`.
    const only = callable.childForFieldName('parameter')
    if (only) parameters.push({ name: only.text })
  }
  return {
    parameters,
    returnType: typeText(
      callable.childForFieldName('return_type') ??
        callable.childForFieldName('result'),
    ),
  }
}

function receiverName(node: SyntaxNode): string | undefined {
  const receiver = node.childForFieldName('receiver')
  const findType = (part: SyntaxNode): string | undefined => {
    if (part.type === 'type_identifier') return part.text
    for (const child of part.namedChildren) {
      if (!child) continue
      const name = findType(child)
      if (name) return name
    }
    return undefined
  }
  return receiver ? findType(receiver) : undefined
}

/** Cache parsed, hashed metadata, not WASM trees or source text. Bounded LRU. */
export interface ParsedDeclarations {
  declarations: ParsedDeclaration[]
  hasError: boolean
}

const declarationCache = new Map<string, ParsedDeclarations | null>()
const MAX_CACHED_FILES = 512

export async function parseDeclarations(
  file: string,
  content: string,
): Promise<ParsedDeclarations | null> {
  const key = `${file.slice(file.lastIndexOf('.')).toLowerCase()}\0${createHash('sha256').update(content).digest('hex')}`
  if (declarationCache.has(key)) {
    const cached = declarationCache.get(key)!
    declarationCache.delete(key)
    declarationCache.set(key, cached)
    return cached
  }
  const parser = await sharedParserFor(file)
  if (!parser) return null
  const tree = await parseWith(parser, content)
  try {
    const declarations: ParsedDeclaration[] = []
    const lines = content.split(/\r?\n/).map(normalizeDeclarationLine)
    const visit = (node: SyntaxNode, scopes: string[]) => {
      const construct = declarationKind(node)
      const name = construct ? declarationName(node) : undefined
      let innerScopes = scopes
      if (node.type === 'impl_item') {
        const type = node.childForFieldName('type')?.text
        if (type) innerScopes = [...scopes, type]
      }
      if (construct && name) {
        let start = node
        // A declarator needs its const/let/export wrapper to retain its
        // signature and any modifiers, not just the initializer.
        if (
          node.type === 'variable_declarator' &&
          node.parent?.namedChildren.filter(
            (c) => c?.type === 'variable_declarator',
          ).length === 1
        ) {
          start = node.parent
        }
        while (
          start.parent &&
          /^(export_statement|decorated_definition)$/.test(start.parent.type)
        )
          start = start.parent
        const receiver =
          node.type === 'method_declaration' ? receiverName(node) : undefined
        const qualifiedScopes = receiver ? [...scopes, receiver] : scopes
        const symbol = [...qualifiedScopes, name].join('.')
        const startLine = start.startPosition.row + 1
        const endLine = start.endPosition.row + 1
        declarations.push({
          name,
          symbol,
          construct,
          nodeType: node.type,
          startLine,
          endLine,
          anchorEnd: node.startPosition.row + 1,
          hasError: start.hasError,
          contentHash: createHash('sha256')
            .update(lines.slice(startLine - 1, endLine).join('\n'))
            .digest('hex')
            .slice(0, 32),
          ...(construct === 'function' || construct === 'method'
            ? { signature: signatureOf(node) }
            : {}),
        })
        if (
          ['class', 'function', 'method', 'module', 'type'].includes(construct)
        )
          innerScopes = [...qualifiedScopes, name]
      }
      for (const child of node.namedChildren) if (child) visit(child, innerScopes)
    }
    visit(tree.rootNode, [])
    const parsed = { declarations, hasError: tree.rootNode.hasError }
    declarationCache.set(key, parsed)
    if (declarationCache.size > MAX_CACHED_FILES)
      declarationCache.delete(declarationCache.keys().next().value!)
    return parsed
  } finally {
    tree.delete()
  }
}

/** A resolved source declaration with its full range, for step site/target refs. */
export interface ResolvedConstructDeclaration {
  symbol: string
  construct: string
  startLine: number
  endLine: number
  contentHash: string
}

function toResolvedDeclaration(
  declaration: ParsedDeclaration,
): ResolvedConstructDeclaration {
  return {
    symbol: declaration.symbol,
    construct: declaration.construct,
    startLine: declaration.startLine,
    endLine: declaration.endLine,
    contentHash: declaration.contentHash,
  }
}

/** Read a repo-relative source file, rejecting paths outside the checkout. */
export async function safeSource(
  root: string,
  file: string,
): Promise<string> {
  if (isAbsolute(file) || file.split('/').includes('..'))
    throw new Error('Unsafe source path.')
  const path = await fs.realpath(resolve(root, file))
  const rel = relative(root, path)
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error('Source path escapes checkout.')
  const stat = await fs.stat(path)
  if (!stat.isFile() || stat.size > 5_000_000)
    throw new Error('Source is not a readable file below 5 MB.')
  return fs.readFile(path, 'utf8')
}

/**
 * Resolve the innermost declaration containing `line` in `file`.
 *
 * Trail step sites are hand-authored call-site lines, while the frame the UI
 * wants is the enclosing construct (a method inside a class, a helper inside a
 * module). Picking the smallest containing range gives that frame; the full
 * `startLine..endLine` is what the code view should show.
 */
export async function enclosingDeclaration(input: {
  repoRoot: string
  file: string
  line: number
}): Promise<ResolvedConstructDeclaration | null> {
  const root = await fs.realpath(input.repoRoot)
  const content = await safeSource(root, input.file)
  const declarations =
    (await parseDeclarations(input.file, content))?.declarations ?? []
  const containing = declarations.filter(
    (d) => d.startLine <= input.line && input.line <= d.endLine,
  )
  containing.sort(
    (a, b) =>
      a.endLine - a.startLine - (b.endLine - b.startLine) ||
      b.symbol.length - a.symbol.length ||
      a.symbol.localeCompare(b.symbol),
  )
  const first = containing[0]
  return first ? toResolvedDeclaration(first) : null
}

/**
 * Resolve a declaration by qualified symbol in `file`. Exact qualified match
 * first (`Class.method`), then a unique simple-name match — never a guess when
 * the simple name is ambiguous.
 */
export async function declarationForSymbol(input: {
  repoRoot: string
  file: string
  symbol: string
}): Promise<ResolvedConstructDeclaration | null> {
  const root = await fs.realpath(input.repoRoot)
  const content = await safeSource(root, input.file)
  const declarations =
    (await parseDeclarations(input.file, content))?.declarations ?? []
  const exact = declarations.find((d) => d.symbol === input.symbol)
  if (exact) return toResolvedDeclaration(exact)
  const simple = input.symbol.split('.').pop()
  const matches = declarations.filter((d) => d.name === simple)
  return matches.length === 1 ? toResolvedDeclaration(matches[0]!) : null
}
