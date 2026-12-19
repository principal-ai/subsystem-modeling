/**
 * @principal-ai/subsystems-react
 *
 * React UI for Subsystem Models (graph, Pierre code views, graphify helpers)
 * plus session-event feeds used by Subsystems Studio.
 */

// Session event diagnostic feed (raw → repo-normalized → accumulated)
export {
  SessionEventFeed,
  SessionEventFeedGrouped,
} from './components/session-events';
export type {
  SessionEventFeedProps,
  SessionEventFeedGroupedProps,
  SessionEventFeedRow,
} from './components/session-events';

// Maintain event log — presentational live OpenCode agent-run event feed
export { MaintainEventLog, MaintainLivePanel } from './components/maintain-events';
export type {
  MaintainEventLogEvent,
  MaintainEventLogProps,
  MaintainLivePanelProps,
} from './components/maintain-events';

// Graphify integration types (graph.json data model)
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
} from './graphify';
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
  GraphifyComponentDetail,
  GraphifyEdgeRef,
} from './graphify';
export type {
  GraphifyTypeRefStatus,
  GraphifyTypeRefResolution,
} from './graphify';
export {
  normalizeGraphifyLabel,
  createGraphifyTypeResolver,
  resolveGraphifyTypeRef,
  normalizeGraphifyId,
  makeGraphifyId,
  graphifyFileStem,
  normalizeSourcePath,
  resolveComponentAnchor,
  symbolLabelVariants,
  inferConstructFromGraphify,
  constructsMatch,
  resolveConstructMatch,
  extractNamedTypes,
  extractGraphifySignature,
  compareSignatures,
  toSymbolFocusedView,
} from './graphify';
export type {
  ComponentAnchorInput,
  ComponentAnchorResult,
  InferredGraphifyConstruct,
  InferConstructFromGraphifyResult,
  GraphifyInferredSignature,
  ClaimedSignature,
  SignatureCompareResult,
  SymbolFocusedViewInput,
  SymbolFocusedViewOptions,
  SymbolFocusedViewGraph,
} from './graphify';

// ELK layout utilities
export { computeElkLayout, createElkLayouter } from './utils/elkLayout';
export type { ElkLayoutOptions, ElkLayoutResult, ElkRoutingStyle } from './utils/elkLayout';
export {
  EDGE_LABEL_WIDTH,
  EDGE_LABEL_HEIGHT,
  EDGE_LABEL_FONT_SIZE,
  EDGE_LABEL_SIDE_PADDING,
  EDGE_LABEL_EDGE_GAP,
} from './utils/edgeLabel';
export { useElkLayout, applyElkPathsToEdges } from './hooks/useElkLayout';
export type { UseElkLayoutOptions, UseElkLayoutResult } from './hooks/useElkLayout';

// Subsystem component graph
export { SubsystemComponentGraph } from './subsystem/SubsystemComponentGraph';
export type { SubsystemComponentGraphProps, SubsystemNodeRect, SubsystemTrailStepHistory, TrailViewerContext, CanvasOverlayContext, SubsystemSidebarView } from './subsystem/SubsystemComponentGraph';
export { SymbolFocusedView } from './subsystem/SymbolFocusedView';
export type { SymbolFocusedViewProps } from './subsystem/SymbolFocusedView';
export { SubsystemModelTransition } from './subsystem/SubsystemModelTransition';
export type {
  SubsystemModelTransitionProps,
  SubsystemTransitionStep,
} from './subsystem/SubsystemModelTransition';
export { SubsystemAggregateGraph } from './subsystem/SubsystemAggregateGraph';
export type {
  SubsystemAggregateGraphProps,
  AggregateFrameNode,
  AggregateFrameMember,
  AggregateFrameEdge,
  AggregateHub,
  AggregateLayoutInfo,
} from './subsystem/SubsystemAggregateGraph';
export { ConstructsCatalog } from './subsystem/ConstructsCatalog';
export type { ConstructsCatalogProps } from './subsystem/ConstructsCatalog';
export type {
  ComponentVerificationState,
  ComponentVerificationPhase,
  ComponentDeclarationProps,
} from './subsystem/ComponentDeclaration';
export { ComponentDeclaration } from './subsystem/ComponentDeclaration';
export { SymbolInspectionCard } from './subsystem/SymbolInspectionCard';
export type { SymbolInspectionCardProps } from './subsystem/SymbolInspectionCard';
export {
  extractDeclarationSymbolRefs,
  isLimitedInspection,
} from './subsystem/symbolRefs';
export type {
  DeclarationSymbolRef,
  SymbolInspection,
  SymbolInspectionResolution,
  SymbolInspectionNode,
  SymbolInspectionSource,
  SymbolInspectionCandidate,
} from './subsystem/symbolRefs';
export {
  SubsystemDiagnosticToggle,
  diagnosticStatusColor,
  diagnosticTitle,
} from './subsystem/DiagnosticToggle';
export type {
  SubsystemDiagnostic,
  SubsystemDiagnosticStatus,
  SubsystemDiagnosticToggleProps,
} from './subsystem/DiagnosticToggle';
export {
  SubsystemIssueList,
  SubsystemIssueCard,
  groupIssuesByTarget,
  groupIssuesByCategory,
  issueCategory,
  issueKindLabel,
  humanizeIssueKind,
  issueKindOrder,
  worstSeverity,
  severityRank,
  SUBSYSTEM_ISSUE_CATEGORIES,
  SUBSYSTEM_ISSUE_CATEGORY_LABEL,
} from './subsystem/IssueList';
export type {
  SubsystemIssue,
  SubsystemIssueSeverity,
  SubsystemIssueTarget,
  SubsystemIssueTargetKind,
  SubsystemIssueCategory,
  SubsystemIssueGroup,
  SubsystemIssueCategoryGroup,
  SubsystemIssueCardProps,
  SubsystemIssueListProps,
} from './subsystem/IssueList';

// Maintain agent pipeline panel (graph sidebar diagnostics → Agents tab)
export { SubsystemAgentsPanel } from './subsystem/AgentsPanel';
export type {
  SubsystemAgent,
  SubsystemAgentsPanelProps,
} from './subsystem/AgentsPanel';
export {
  MECHANISM_COLOR,
  MECHANISM_STYLE,
  MECHANISM_FALLBACK_COLOR,
  GRAPHIFY_RELATION_COLOR,
  GRAPHIFY_RELATION_STYLE,
  GRAPHIFY_RELATION_FALLBACK_COLOR,
  edgeColor,
  edgeStrokeStyle,
} from './subsystem/model';
export { BOUNDARY_COLOR, assignBoundaryColors, boundaryFill } from './subsystem/model';
export { CONSTRUCT_COLOR, componentColor, constructColorsFromPierreTheme } from './pierre/constructColors';
export {
  purlRepoKey,
  purlOwnerName,
  buildTreePathMapping,
  buildRepoGroups,
  repoAvatarUrl,
} from './subsystem/paths';
export type {
  TreeEntry,
  TreePathMapping,
  RepoGroup,
} from './subsystem/paths';
export { SubsystemFileTree } from './subsystem/SubsystemFileTree';
export type { SubsystemFileTreeProps } from './subsystem/SubsystemFileTree';
export {
  TrailsPanel,
  TRAIL_PLAY_PAUSE_MS,
  STEP_COPY_FEEDBACK_MS,
} from './subsystem/TrailsPanel';
export type { TrailsPanelProps } from './subsystem/TrailsPanel';
export { TrailIcon } from './subsystem/TrailIcon';
export type { TrailChange } from './subsystem/TrailIcon';
export { TrailStepsNav } from './subsystem/TrailStepsNav';
export type { TrailStepsNavProps } from './subsystem/TrailStepsNav';
export { TrailStackBreadcrumb } from './subsystem/TrailStackBreadcrumb';
export type { TrailStackBreadcrumbProps } from './subsystem/TrailStackBreadcrumb';
export { buildTrailStack } from './subsystem/trailStack';
export type {
  TrailStackAnnotation,
  TrailStackFrame,
  TrailStackView,
} from './subsystem/trailStack';
export { buildStepBrief } from './subsystem/trailBrief';
export {
  buildStepEmphasisMap,
  emphasisForTrail,
  emphasisKey,
  findStepEmphasis,
  orphanedEmphasis,
  stepClaimKey,
  variationStepNumber,
} from './subsystem/stepEmphasis';
export type {
  StepEmphasisDocument,
  StepEmphasisMap,
  StepEmphasisProvenance,
  StepEmphasisRecord,
} from './subsystem/stepEmphasis';
export {
  decorationModelIds,
  decorationTrailId,
  decorationTrailKey,
  findDecorationTrail,
  groupDecorationTrailsByModel,
} from './subsystem/decoration';
export type {
  DecorationBaseTrailRef,
  DecorationDraft,
  DecorationDraftC4,
  DecorationDraftC4Element,
  DecorationDraftComponent,
  DecorationDraftEdge,
  DecorationDraftTrailRef,
  DecorationProvenance,
  DecorationStepAnchor,
  DecorationTrailRef,
  SubsystemDecoration,
} from './subsystem/decoration';
export { applyDecorationC4 } from './subsystem/decorationC4';
export { DecorationHeader, DecorationPanel } from './subsystem/DecorationPanel';
export type {
  DecorationHeaderProps,
  DecorationPanelProps,
  DecorationPanelSelection,
  DecorationPanelTrailMeta,
} from './subsystem/DecorationPanel';
export { GraphLayoutCover } from './subsystem/GraphLayoutCover';
export type { GraphLayoutCoverProps } from './subsystem/GraphLayoutCover';
export {
  SubsystemComponentNode,
  SubsystemCallbacksProvider,
} from './subsystem/nodes';
export type { SubsystemGraphCallbacks, SubsystemOpenExternalRequest } from './subsystem/nodes';
export { externalResourceView } from './subsystem/externalResource';
export type { ExternalResourceView } from './subsystem/externalResource';
export type {
  SubsystemComponent,
  SubsystemGraphNodeData,
  SubsystemComponentEdge,
  SubsystemTrail,
  SubsystemTrailStep,
  SubsystemSiteConstruct,
  SubsystemTargetConstruct,
  SubsystemTrailMechanism,
  SubsystemModelDocument,
  SubsystemComponentConstruct,
  SubsystemComponentRole,
  SubsystemFramework,
  SubsystemStereotype,
  SubsystemEdgeMechanism,
  SubsystemEdgeView,
  SubsystemEdgeProvenance,
  SubsystemLayoutDirection,
  SubsystemGraphifyRelation,
  SubsystemConstructDeclaration,
  SubsystemDeclarationProvenance,
  SubsystemSignatureClaim,
  SubsystemSignatureParameter,
  SubsystemProcessRegion,
  SubsystemRegionDetails,
} from './subsystem/model';
export { isCardFrame, deriveRegionTechnology, collapseBoundaryGroups } from './subsystem/model';
// --- C4 projection -----------------------------------------------------
export { C4Graph } from './subsystem/C4Graph';
export type { C4GraphProps } from './subsystem/C4Graph';
export { C4ProjectionView } from './subsystem/C4ProjectionView';
export type { C4ProjectionViewProps } from './subsystem/C4ProjectionView';
export { C4SketchView } from './subsystem/C4SketchView';
export type { C4SketchViewProps } from './subsystem/C4SketchView';
export { ShareButton } from './subsystem/ShareButton';
export {
  C4ContainersPanel,
  declaredProviders,
  groupContainersByDeployment,
} from './subsystem/C4ContainersPanel';
export type {
  C4ContainerListItem,
  C4ContainersPanelProps,
  C4ContainerGroup,
} from './subsystem/C4ContainersPanel';
export { DescriptionPreview } from './subsystem/DescriptionPreview';
export type { DescriptionPreviewProps } from './subsystem/DescriptionPreview';
export { DescriptionOverlay } from './subsystem/DescriptionOverlay';
export type { DescriptionOverlayProps } from './subsystem/DescriptionOverlay';
export type {
  C4Sketch,
  C4SketchSummary,
  SubsystemC4Source,
  SubsystemC4Projection,
} from './subsystem/c4Sketch';
export { C4_SKETCH_DESCRIPTION_MAX } from './subsystem/c4Sketch';
export {
  deriveLitC4Edges,
  deriveTrailPlayerElements,
} from './subsystem/c4TrailFocus';
export { GraphSidebar } from './subsystem/GraphSidebar';
export type { GraphSidebarProps, GraphSidebarTab } from './subsystem/GraphSidebar';
export { GraphWithSidebar } from './subsystem/GraphWithSidebar';
export type { GraphWithSidebarProps } from './subsystem/GraphWithSidebar';
export { C4NodeCard, nodeStyle, nodeSubtitle, nodeTag, nodeKindIcon, nodeTopLabel, nodeShape, nodeSize, nodeMissing, NODE_W, NODE_H, COMPONENT_SIZE, COMPONENT_W, COMPONENT_H, COMPONENT_ASPECT } from './subsystem/C4NodeCard';
export { TechMark, technologyBrand, TECH_BRANDS } from './subsystem/techIcons';
export type { TechBrand } from './subsystem/techIcons';
export type { C4NodeCardProps, NodeStyle, NodeShape, C4ShapeKind } from './subsystem/C4NodeCard';
export { ContainerCardHeader, OPEN_HEADER_PAD, OPEN_SIDE_PAD, OPEN_FOOTER_PAD } from './subsystem/containerCard';
export type { ContainerCardHeaderProps } from './subsystem/containerCard';
// --- C4 deployment: configured anchor + live observation ---------------
export {
  C4DeploymentContext,
  elementDeployment,
  elementStanding,
  formatCheckedAgo,
  resolveDeploymentView,
  safeExternalUrl,
  useC4Deployments,
} from './subsystem/c4Deployment';
export type {
  C4DeploymentContextValue,
  C4DeploymentLinkKind,
  C4DeploymentPhase,
  C4DeploymentView,
  C4OpenExternalRequest,
  C4ProviderControls,
  C4ProviderStatus,
  C4Standing,
} from './subsystem/c4Deployment';
export { PROVIDER_BRANDS, providerBrand } from './subsystem/techIcons';
export type { ProviderBrand } from './subsystem/techIcons';

// --- C4 elements: authored, not derived -------------------------------
export {
  labelFromPurl,
  protocolColor,
  PROTOCOL_COLOR,
  PROTOCOL_COLOR_FALLBACK,
  openContainerSet,
  openStateKey,
} from './subsystem/c4';
export type {
  C4View,
  C4Group,
  C4Edge,
  C4Model,
  C4ContainerKind,
  C4Container,
  C4Deployment,
  C4DeploymentObservation,
  C4DeploymentStatus,
  C4Component,
  C4ExternalSystem,
  C4Person,
  C4Element,
  C4ElementSet,
  C4ElementState,
  C4TrailRef,
} from './subsystem/c4';
// --- Evidence an agent reads before proposing -------------------------
export {
  findUnassigned,
  isRuntimeConstruct,
  proposeElements,
  suggestContainerKind,
  verificationIssues,
  verifyProcessBoundaries,
} from './subsystem/c4Evidence';
export type {
  C4MemberView,
  C4ProcessVerification,
  C4ProcessBoundaryStatus,
} from './subsystem/c4Evidence';
export {
  constructBadgeLabel,
  constructBadgeColor,
  rightBadgeLabel,
  rightBadgeColor,
  deriveNameFromSymbol,
  nodeMinWidthForBadges,
  componentNodeHeight,
  showsIdentityLine,
  SECONDARY_BADGE_HEIGHT,
  deriveGraphEdges,
  isConstructsOnlyModel,
  derivedGraphEdgeId,
  trailStepGraphEdgeId,
  reorderTrails,
  reorderTargetIndex,
  isTrailMechanism,
  SUBSYSTEM_TRAIL_MECHANISMS,
  ROLE_COLOR,
  ROLE_LABEL,
  FRAMEWORK_BADGE_COLOR,
  HOST_PROPOSAL_COLOR,
} from './subsystem/model';
export type {
  SubsystemSourceSpan,
  SubsystemOpenFileOptions,
  SpanFreshness,
} from './subsystem/sourceSpan';
export {
  parseSourceLocation,
  normalizeDeclarationLine,
  extractDeclarationLine,
  DECLARATION_HASH_ALGO,
} from './subsystem/sourceSpan';
export {
  setPrettierProvider,
  getPrettierProvider,
} from './subsystem/prettierProvider';
export type { PrettierBundle } from './subsystem/prettierProvider';

// Pierre code views (@pierre/diffs wrappers)
export { PierreFileView, PierreSnippetView, PierreTrailCodeView, sliceSnippetWindow, resolvePierreSyntaxThemeName } from './pierre';
export type {
  PierreFileViewProps,
  PierreSnippetViewProps,
  PierreTrailCodeViewProps,
  SnippetSlice,
  PierreSyntaxThemeName,
} from './pierre';
// --- Package dependency graph --------------------------------------------
export { PackageGraph } from './subsystem/PackageGraph';
export type { PackageGraphProps } from './subsystem/PackageGraph';
export {
  PACKAGE_DEPENDENCY_KINDS,
  packageDegrees,
  packageReach,
  splitPackageName,
  visiblePackageGraph,
} from './subsystem/packageGraphModel';
export type {
  PackageDependencyKind,
  PackageGraphDependency,
  PackageGraphEdge,
  PackageGraphFilter,
  PackageGraphModel,
  PackageGraphPackage,
  PackageReach,
  VisiblePackageGraph,
} from './subsystem/packageGraphModel';
