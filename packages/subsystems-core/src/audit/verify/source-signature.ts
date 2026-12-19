/**
 * Check a claimed signature against the one the source declares.
 *
 * WHY. A graph answers this from `references` edges, and most functions have
 * none, so the check was mostly skipped. The declaration itself carries every
 * annotated type, so the same comparison can be made from a parse of the file.
 *
 * HOW. The comparison is the one made against a graph: the bag of named types
 * in the parameters, and the bag in the return type, with primitives, inline
 * object types and wrappers such as `Promise` left out. Names are compared as
 * text; nothing is resolved to a declaration.
 *
 * WHERE THE SOURCE IS SILENT. A type left to inference is not in the source to
 * compare. A claim about it is neither confirmed nor contradicted, so the
 * check is skipped, never failed. The same holds for a type written inline as
 * an object (`{ feed: Feed }`): the bag leaves inline types out, so the names
 * inside one cannot contradict a claim that lists them.
 */

import {
  extractNamedTypes,
  type ClaimedSignature,
} from '../../graphify/signature'
import type { AuditSignatureCheck } from '../verification'
import type { ParsedSignature } from './declarations'

/** The skip code for a claim about a type the source leaves to inference. */
export const NO_SOURCE_TYPES = 'no_source_types'

function bag(types: Array<string | undefined>): string[] {
  const found = new Set<string>()
  for (const type of types) {
    if (type) for (const name of extractNamedTypes(type)) found.add(name)
  }
  return [...found].sort()
}

/** A type written, in whole or in part, as an inline object type. */
const inline = (type: string | undefined) => !!type && type.includes('{')

const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((name, i) => name === b[i])

function compareOne(
  claimed: AuditSignatureCheck['claimed'],
  declared: ParsedSignature,
): AuditSignatureCheck {
  const inferred = {
    parameterTypes: bag(declared.parameters.map((p) => p.type)),
    returnTypes: bag([declared.returnType]),
  }
  // A parameter list with no annotation at all says nothing about types, and
  // neither does a return type left to inference. `null` is "cannot tell".
  const parametersAnnotated =
    declared.parameters.length === 0 || declared.parameters.some((p) => p.type)
  const parametersOk = !parametersAnnotated
    ? claimed.parameterTypes.length === 0 || null
    : same(claimed.parameterTypes, inferred.parameterTypes) ||
      (declared.parameters.some((p) => inline(p.type)) ? null : false)
  const returnOk =
    declared.returnType === undefined
      ? claimed.returnTypes.length === 0 || null
      : same(claimed.returnTypes, inferred.returnTypes) ||
        (inline(declared.returnType) ? null : false)

  if (parametersOk === false || returnOk === false) {
    return {
      match: false,
      skipped: false,
      reason:
        parametersOk === false
          ? 'parameter_types_mismatch'
          : 'return_type_mismatch',
      claimed,
      inferred,
    }
  }
  if (parametersOk === null || returnOk === null) {
    const silent = [
      ...(parametersOk === null ? ['parameter types'] : []),
      ...(returnOk === null ? ['a return type'] : []),
    ].join(' or ')
    return {
      match: true,
      skipped: true,
      skipCode: NO_SOURCE_TYPES,
      reason: `the source names no ${silent} to compare the claim with (inferred, or written inline)`,
      claimed,
      inferred,
    }
  }
  return { match: true, skipped: false, claimed, inferred }
}

/**
 * Compare a claim with a declaration's signature and its overloads. A claim
 * may describe any one of them, so a match with any is a match; otherwise the
 * result is the comparison with the first, which is the declaration itself.
 */
export function compareSourceSignature(
  claimed: ClaimedSignature | undefined,
  declared: ParsedSignature[],
): AuditSignatureCheck | null {
  if (declared.length === 0) return null
  const claimedBags = {
    parameterTypes: bag((claimed?.parameters ?? []).map((p) => p.type)),
    returnTypes: bag([claimed?.returnType]),
  }
  const results = declared.map((signature) => compareOne(claimedBags, signature))
  return (
    results.find((r) => r.match && !r.skipped) ??
    results.find((r) => r.match) ??
    results[0]!
  )
}
