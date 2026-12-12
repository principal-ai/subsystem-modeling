/**
 * Infrastructure-as-code read side. Browser-safe. Everything is pure except
 * `./observe`, which asks a provider's API what is running, with a credential
 * the caller supplies.
 */

export { infraResourceKey, mergeInfraManifests } from './types';
export type {
  InfraBinding,
  InfraDeploymentObservation,
  InfraDeploymentStatus,
  InfraManifest,
  InfraResource,
  InfraResourceSource,
  InfraTool,
} from './types';
export { parseJsonc, stripJsonc } from './jsonc';
export { extractWranglerManifest } from './wrangler';
export type { ExtractWranglerOptions } from './wrangler';
export { extractTerraformManifest, terraformStateObservations } from './terraform';
export type { ExtractTerraformOptions } from './terraform';
export { infraContainerId, infraDeploymentRef, infraToC4 } from './c4';
export type { InfraC4Container, InfraC4Deployment, InfraC4Edge } from './c4';
export {
  CLOUDFLARE_OBSERVED_TYPES,
  NEON_OBSERVED_TYPES,
  observeCloudflare,
  observeNeon,
  parseWranglerAuthToken,
  resolveCloudflareAccount,
  resolveNeonAccount,
  withoutUnknownOverwrites,
} from './observe';
export type {
  CloudflareAccess,
  CloudflareAccountResult,
  InfraObserveDeps,
  InfraObserveResult,
  NeonAccess,
  NeonAccountResult,
} from './observe';
export {
  RESOURCE_DESCRIPTORS,
  parseResourceKey,
  resourceDescriptor,
  resourceLinks,
} from './resource-descriptors';
export type {
  ParsedResourceKey,
  ResourceDescriptor,
  ResourceFactSpec,
  ResourceLink,
} from './resource-descriptors';
