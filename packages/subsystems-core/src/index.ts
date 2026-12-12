/**
 * @principal-ai/subsystems-core
 * Browser-safe exports (no Node.js dependencies)
 *
 * Subsystem model types and schema helpers.
 *
 * For Node.js agent-session / OpenCode tooling:
 *   import { ... } from '@principal-ai/subsystems-core/node'
 *
 * For Bun-safe session pipeline (no better-sqlite3):
 *   import { ... } from '@principal-ai/subsystems-core/pipeline'
 */

export * from './types';

export type {
  DraftTopic,
  TopicAsset,
  TopicCreator,
  TopicSubsystemModelRef,
  TopicReference,
} from './storage/topic-types';
export { formatTopicReferenceLink, parseTopicReferenceLink } from './storage/topic-reference-links';
export { toSharedTopic } from './storage/topic-share';
export type { SharedTopic, SharedTopicAsset, SharedTopicProjection, SharedTopicReference } from './storage/topic-share';

// Infrastructure-as-code read side: what wrangler / terraform declare, the
// shape a live-deployment observation takes, and the checks that produce one
// from a credential the caller supplies. Browser-safe — no Node built-ins.
export * from './infra';

// Package dependency graph read side: what a repo's manifests declare about
// each other, built from manifest text the caller read. Browser-safe and pure.
export * from './package-graph';

// Cross-field validation (the rules the JSON Schema can't express). Structural
// (schema) validation is enforced per surface against
// `schemas/subsystem-model.schema.json`.
export { validateSubsystemModelCrossField } from './validation';
export type { SubsystemValidationProblem } from './validation';

// Audit policy and report rules are runtime-neutral. The Node-only engine lives
// behind `./audit` so the main entry never pulls in filesystem/crypto.
export * from './audit/pure';
