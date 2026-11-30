/**
 * Infrastructure-as-code read side. Pure and browser-safe.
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
