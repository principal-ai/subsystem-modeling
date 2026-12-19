/**
 * Declaration shapes a model stores, and the construct and named-type rules
 * the audit compares claims with. Runtime-neutral (no filesystem, no React).
 *
 * The module and many of its type names date from when a Graphify graph
 * supplied this data. Nothing here reads a graph any more.
 */

export * from './types'
export * from './consolidated'
export * from './anchor'
export * from './construct'
export * from './signature'
