/**
 * Terraform → {@link InfraManifest}, read from `terraform show -json`.
 *
 * We read Terraform's own JSON rendering, never HCL: it is the documented
 * machine-readable form, modules and variables are already resolved in it, and
 * the same walk covers a plan (`planned_values`) and applied state (`values`).
 *
 * Cloudflare provider v5 resource shapes only. Attribute names follow the
 * provider's published schema for `cloudflare_workers_script`,
 * `cloudflare_worker` + `cloudflare_worker_version`, `cloudflare_r2_bucket`,
 * `cloudflare_d1_database`, `cloudflare_workers_kv_namespace` and
 * `cloudflare_queue`.
 *
 * Only type, name, id and declared URLs are ever read off a resource. State
 * can hold secrets in other attributes; nothing here copies them out.
 */

import {
  infraResourceKey,
  type InfraBinding,
  type InfraDeploymentObservation,
  type InfraManifest,
  type InfraResource,
  type InfraResourceSource,
} from './types';

const PROVIDER = 'cloudflare';

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

interface TfResource {
  address: string;
  type: string;
  values: Json;
}

/** Managed resources of a module and every child module, depth-first. */
function collectResources(module: unknown, out: TfResource[] = []): TfResource[] {
  if (!isObject(module)) return out;
  if (Array.isArray(module.resources)) {
    for (const resource of module.resources) {
      if (!isObject(resource) || resource.mode !== 'managed') continue;
      const address = str(resource.address);
      const type = str(resource.type);
      if (!address || !type) continue;
      out.push({ address, type, values: isObject(resource.values) ? resource.values : {} });
    }
  }
  if (Array.isArray(module.child_modules)) {
    for (const child of module.child_modules) collectResources(child, out);
  }
  return out;
}

/** State (`values`) when present, else a plan's `planned_values`. */
function rootModule(showJson: unknown): { module: unknown; applied: boolean } {
  if (!isObject(showJson)) return { module: undefined, applied: false };
  if (isObject(showJson.values)) return { module: showJson.values.root_module, applied: true };
  if (isObject(showJson.planned_values)) {
    return { module: showJson.planned_values.root_module, applied: false };
  }
  return { module: undefined, applied: false };
}

/** How each store type names itself and what its key is built from. */
interface StoreType {
  resourceType: string;
  /** The human name field. */
  nameField: string;
  /**
   * Whether the key is the provider id rather than the name. True for KV,
   * because a wrangler config knows a namespace by id only and the two tools
   * must agree on the key.
   */
  keyById: boolean;
}

const STORE_TYPES: Record<string, StoreType> = {
  cloudflare_r2_bucket: { resourceType: 'r2_bucket', nameField: 'name', keyById: false },
  cloudflare_d1_database: { resourceType: 'd1_database', nameField: 'name', keyById: false },
  cloudflare_workers_kv_namespace: { resourceType: 'kv_namespace', nameField: 'title', keyById: true },
  cloudflare_queue: { resourceType: 'queue', nameField: 'queue_name', keyById: false },
};

/** Binding `type` → the resource type it reaches and the field that names the target. */
const BINDING_TYPES: Record<string, { resourceType: string; refFields: readonly string[] }> = {
  kv_namespace: { resourceType: 'kv_namespace', refFields: ['namespace_id'] },
  r2_bucket: { resourceType: 'r2_bucket', refFields: ['bucket_name'] },
  d1: { resourceType: 'd1_database', refFields: ['id', 'database_id'] },
  queue: { resourceType: 'queue', refFields: ['queue_name'] },
  service: { resourceType: 'worker', refFields: ['service'] },
};

export interface ExtractTerraformOptions {
  /**
   * Repo-root-relative path recorded on every source — the directory or file
   * the JSON was rendered from (e.g. `infra/` or `infra/main.tf`).
   */
  file: string;
}

interface Extracted {
  manifest: InfraManifest;
  /** Whether the JSON was applied state rather than a plan. */
  applied: boolean;
  /** Per resource key: the fields an observation is allowed to carry. */
  observed: Map<string, { resourceId?: string; liveUrls?: string[] }>;
}

function extract(showJson: unknown, options: ExtractTerraformOptions): Extracted {
  const { module, applied } = rootModule(showJson);
  const tfResources = collectResources(module);
  const source = (pointer: string): InfraResourceSource => ({
    tool: 'terraform',
    file: options.file,
    pointer,
  });

  const resources: InfraResource[] = [];
  const observed: Extracted['observed'] = new Map();
  /** `<resourceType>\0<id or name>` → key, so a binding can find its target either way. */
  const lookup = new Map<string, string>();
  const index = (resourceType: string, ref: string | undefined, key: string) => {
    if (ref) lookup.set(`${resourceType}\u0000${ref}`, key);
  };

  // Stores first, so Worker bindings can resolve against them.
  for (const tf of tfResources) {
    const store = STORE_TYPES[tf.type];
    if (!store) continue;
    const name = str(tf.values[store.nameField]);
    const id = str(tf.values.id);
    const identifier = store.keyById ? id ?? name : name;
    if (!identifier) continue;
    const key = infraResourceKey(PROVIDER, store.resourceType, identifier);
    resources.push({
      key,
      provider: PROVIDER,
      resourceType: store.resourceType,
      name: identifier,
      label: name ?? identifier,
      source: source(tf.address),
      ...(id ? { attributes: { id } } : {}),
    });
    index(store.resourceType, id, key);
    index(store.resourceType, name, key);
    observed.set(key, { ...(id ? { resourceId: id } : {}) });
  }

  // Workers: the classic single-resource script, and the split worker + version.
  /** Worker id or name → key, for `cloudflare_worker_version.worker_id`. */
  const workerKeys = new Map<string, string>();
  for (const tf of tfResources) {
    const isScript = tf.type === 'cloudflare_workers_script';
    if (!isScript && tf.type !== 'cloudflare_worker') continue;
    const name = str(isScript ? tf.values.script_name : tf.values.name);
    if (!name) continue;
    const key = infraResourceKey(PROVIDER, 'worker', name);
    const id = str(tf.values.id);
    resources.push({
      key,
      provider: PROVIDER,
      resourceType: 'worker',
      name,
      label: name,
      source: source(tf.address),
    });
    workerKeys.set(name, key);
    if (id) workerKeys.set(id, key);
    index('worker', name, key);
    // `subdomain.url` is present whenever the account owns a workers.dev
    // subdomain, so it is only a live URL when the subdomain is enabled.
    const subdomain = isObject(tf.values.subdomain) ? tf.values.subdomain : undefined;
    const url = subdomain?.enabled === true ? str(subdomain.url) : undefined;
    observed.set(key, {
      ...(id ? { resourceId: id } : {}),
      ...(url ? { liveUrls: [url] } : {}),
    });
  }

  const bindings: InfraBinding[] = [];
  for (const tf of tfResources) {
    let from: string | undefined;
    if (tf.type === 'cloudflare_workers_script') {
      const name = str(tf.values.script_name);
      from = name ? workerKeys.get(name) : undefined;
    } else if (tf.type === 'cloudflare_worker_version') {
      const workerId = str(tf.values.worker_id);
      from = workerId ? workerKeys.get(workerId) : undefined;
    }
    if (!from || !Array.isArray(tf.values.bindings)) continue;
    tf.values.bindings.forEach((entry, i) => {
      if (!isObject(entry)) return;
      const family = BINDING_TYPES[str(entry.type) ?? ''];
      const binding = str(entry.name);
      if (!family || !binding) return;
      const ref = family.refFields.map((field) => str(entry[field])).find(Boolean);
      if (!ref) return;
      // Resolve through a declared resource when there is one, so a D1 binding
      // by id lands on the database's name-based key. Otherwise key by the ref.
      const to =
        lookup.get(`${family.resourceType}\u0000${ref}`) ??
        infraResourceKey(PROVIDER, family.resourceType, ref);
      bindings.push({ from: from!, to, binding, source: source(`${tf.address}.bindings[${i}]`) });
    });
  }

  return { manifest: { resources, bindings }, applied, observed };
}

/**
 * Read the declared resources out of `terraform show -json` output — applied
 * state or a saved plan. Unknown resource types are ignored.
 */
export function extractTerraformManifest(
  showJson: unknown,
  options: ExtractTerraformOptions,
): InfraManifest {
  return extract(showJson, options).manifest;
}

/**
 * Turn applied state into deployment observations.
 *
 * State is a record of the last apply, not a live check: a resource deleted
 * out of band still appears. The observation says so through its `source`
 * (`terraform-state`), and `observedAt` should be when the state was read.
 * A plan yields no observations.
 */
export function terraformStateObservations(
  showJson: unknown,
  options: ExtractTerraformOptions & { observedAt: string },
): InfraDeploymentObservation[] {
  const { manifest, applied, observed } = extract(showJson, options);
  if (!applied) return [];
  return manifest.resources.map((resource) => ({
    resourceKey: resource.key,
    status: 'deployed' as const,
    ...observed.get(resource.key),
    observedAt: options.observedAt,
    source: 'terraform-state',
  }));
}
