/**
 * Graphify integration types.
 *
 * Types only. The declaration shapes a model stores (`GraphifyComponentDetail`
 * and its parts) keep these names from when Graphify produced them. The
 * functions that read a Graphify graph are no longer exported: verification
 * reads source, in `@principal-ai/subsystems-core`.
 */

export type {
  JsonValue,
  GraphifyFileType,
  GraphifyConfidence,
  GraphifyNodeType,
  GraphifyRelation,
  GraphifyNode,
  GraphifyEdge,
  GraphifyHyperedge,
  GraphifyGraphMetadata,
  GraphifyGraph,
} from './types';
export type {
  GraphifyAnchorResolution,
  SubsystemGraphifyAnchor,
  GraphifyMethodInfo,
  GraphifyPropertyInfo,
  GraphifyParamInfo,
  GraphifyCallInfo,
  GraphifyReferenceInfo,
  GraphifyClassDetail,
  GraphifyFunctionDetail,
  GraphifyTypeDetail,
  GraphifyExternalDetail,
  GraphifyCustomEntityDetail,
  GraphifyCustomEntityAttribute,
  GraphifyStoreDetail,
  GraphifyComponentDetail,
  GraphifyEdgeRef,
} from './consolidated';
export type {
  GraphifyTypeRefStatus,
  GraphifyTypeRefResolution,
} from './resolve';
export type {
  ComponentAnchorInput,
  ComponentAnchorResult,
} from './anchor';
export type {
	InferredGraphifyConstruct,
	InferConstructFromGraphifyResult,
	ConstructCheckOutcome,
} from './construct';
export type {
  GraphifyInferredSignature,
  ClaimedSignature,
  SignatureCompareResult,
} from './signature';
