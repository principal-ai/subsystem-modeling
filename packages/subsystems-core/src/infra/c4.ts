/**
 * {@link InfraManifest} → proposed C4 containers and edges.
 *
 * The full C4 model lives in the viewer package, which depends on this one, so
 * the shapes here are structural: they are assignable to the viewer's
 * `C4Container` / `C4Edge` without this package importing them (the same
 * arrangement as `audit/c4.ts`).
 *
 * Everything produced is `proposed`. A config file is evidence that a
 * deployable unit exists, not a reviewer's acceptance of it as architecture.
 */

import type { InfraManifest, InfraResource, InfraResourceSource } from './types';

/**
 * The configured anchor a container carries — which declared resource it is.
 * Holds no live fact: whether it is running is a separate observation, joined
 * on `resourceKey`.
 */
export interface InfraC4Deployment {
  resourceKey: string;
  provider: string;
  resourceType: string;
  name: string;
  source: InfraResourceSource;
}

export interface InfraC4Container {
  id: string;
  kind: 'container';
  containerKind: 'application' | 'data-store';
  label: string;
  technology: string;
  state: 'proposed';
  rationale: string;
  deployment: InfraC4Deployment;
}

export interface InfraC4Edge {
  id: string;
  source: string;
  target: string;
  label: string;
  draft: true;
  mechanisms: string[];
  count: number;
}

const TECHNOLOGY: Record<string, string> = {
  'cloudflare:worker': 'Cloudflare Worker',
  'cloudflare:r2_bucket': 'Cloudflare R2',
  'cloudflare:d1_database': 'Cloudflare D1',
  'cloudflare:kv_namespace': 'Cloudflare KV',
  'cloudflare:queue': 'Cloudflare Queue',
  'cloudflare:container': 'Cloudflare Container',
  // Not read from any config yet — here so a hand-declared resource reads well.
  'neon:database': 'Neon Postgres',
};

/** Resource types that run code. Everything else is something code reads or writes. */
const APPLICATION_TYPES = new Set(['worker', 'container']);

/** Short suffix that keeps a store's id distinct from a same-named Worker. */
const ID_SUFFIX: Record<string, string> = {
  r2_bucket: 'r2',
  d1_database: 'd1',
  kv_namespace: 'kv',
  queue: 'queue',
  container: 'container',
  database: 'db',
};

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The stable C4 element id for a declared resource. */
export function infraContainerId(resource: Pick<InfraResource, 'resourceType' | 'label'>): string {
  const suffix = ID_SUFFIX[resource.resourceType];
  const base = slug(resource.label) || 'resource';
  return `container:${suffix ? `${base}-${suffix}` : base}`;
}

/** The configured anchor for one resource. */
export function infraDeploymentRef(resource: InfraResource): InfraC4Deployment {
  return {
    resourceKey: resource.key,
    provider: resource.provider,
    resourceType: resource.resourceType,
    name: resource.name,
    source: resource.source,
  };
}

/**
 * Propose one container per declared resource and one edge per binding.
 *
 * A binding whose target no parsed file declares (a service binding to a
 * Worker configured elsewhere) is dropped rather than drawn to nothing; merge
 * the other config's manifest in first to keep it.
 */
export function infraToC4(manifest: InfraManifest): {
  nodes: InfraC4Container[];
  edges: InfraC4Edge[];
} {
  const idByKey = new Map<string, string>();
  const nodes = manifest.resources.map((resource): InfraC4Container => {
    const id = infraContainerId(resource);
    idByKey.set(resource.key, id);
    const where = resource.source.pointer
      ? `${resource.source.file} at ${resource.source.pointer}`
      : resource.source.file;
    return {
      id,
      kind: 'container',
      containerKind: APPLICATION_TYPES.has(resource.resourceType) ? 'application' : 'data-store',
      label: resource.label,
      technology:
        TECHNOLOGY[`${resource.provider}:${resource.resourceType}`] ??
        `${resource.provider} ${resource.resourceType}`,
      state: 'proposed',
      rationale: `Declared by ${resource.source.tool} in ${where}.`,
      deployment: infraDeploymentRef(resource),
    };
  });

  const edges: InfraC4Edge[] = [];
  for (const binding of manifest.bindings) {
    const source = idByKey.get(binding.from);
    const target = idByKey.get(binding.to);
    if (!source || !target) continue;
    edges.push({
      id: `edge:${source}->${target}:${binding.binding}`,
      source,
      target,
      label: `env.${binding.binding}`,
      draft: true,
      mechanisms: [],
      count: 0,
    });
  }
  return { nodes, edges };
}
