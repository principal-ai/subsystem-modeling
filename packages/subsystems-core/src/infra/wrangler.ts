/**
 * Wrangler config → {@link InfraManifest}.
 *
 * A `wrangler.jsonc` declares one Worker and the resources it binds. That maps
 * cleanly: the Worker is a resource, each bound store is a resource, and each
 * binding is the access path between them — named exactly as code names it
 * (`env.TOPIC_BLOBS`), which is what makes the binding a join to trail steps.
 *
 * A `containers` entry is a second deployable unit: a Cloudflare Container the
 * Worker starts and routes to through a Durable Object. The access path is the
 * Durable Object binding of the same class, so that is the edge.
 *
 * Secrets are not in a wrangler config, so anything reached through one (an
 * external Postgres behind `DATABASE_URL`, say) is not declared here and cannot
 * be read from it.
 *
 * Top-level config only. Named environments (`env.staging`) are not read yet.
 */

import { parseJsonc } from './jsonc';
import {
  infraResourceKey,
  type InfraBinding,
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

/**
 * One row per binding family. `identifier` is what the resource key is built
 * from, so it must be the field another tool would also know the resource by.
 */
interface BindingFamily {
  /** Path to the array in the config, e.g. `['queues', 'producers']`. */
  path: readonly string[];
  resourceType: string;
  /** Field holding the code-side binding name. */
  bindingField: string;
  /** Field holding the provider name/id the key is built from. */
  identifierField: string;
  /** Extra identifier worth keeping as an attribute (e.g. the D1 id). */
  idField?: string;
}

const BINDING_FAMILIES: readonly BindingFamily[] = [
  { path: ['kv_namespaces'], resourceType: 'kv_namespace', bindingField: 'binding', identifierField: 'id' },
  { path: ['r2_buckets'], resourceType: 'r2_bucket', bindingField: 'binding', identifierField: 'bucket_name' },
  {
    path: ['d1_databases'],
    resourceType: 'd1_database',
    bindingField: 'binding',
    identifierField: 'database_name',
    idField: 'database_id',
  },
  { path: ['queues', 'producers'], resourceType: 'queue', bindingField: 'binding', identifierField: 'queue' },
  { path: ['services'], resourceType: 'worker', bindingField: 'binding', identifierField: 'service' },
];

/** A KV namespace is declared by opaque id only, so the binding names it. */
const OPAQUE_IDENTIFIER = new Set(['kv_namespace']);

export interface ExtractWranglerOptions {
  /** Repo-root-relative path of the config, recorded on every source. */
  file: string;
}

/**
 * Read a wrangler config. Accepts JSONC text or an already-parsed object, so a
 * caller holding a `wrangler.toml` can parse it and pass the result.
 *
 * Returns an empty manifest when the config names no Worker. Malformed JSONC
 * text throws `SyntaxError`.
 */
export function extractWranglerManifest(
  config: string | unknown,
  options: ExtractWranglerOptions,
): InfraManifest {
  const root = typeof config === 'string' ? parseJsonc(config) : config;
  if (!isObject(root)) return { resources: [], bindings: [] };
  const workerName = str(root.name);
  if (!workerName) return { resources: [], bindings: [] };

  const source = (pointer: string): InfraResourceSource => ({
    tool: 'wrangler',
    file: options.file,
    pointer,
  });

  const workerKey = infraResourceKey(PROVIDER, 'worker', workerName);
  const workerAttributes: Record<string, string> = {};
  const main = str(root.main);
  if (main) workerAttributes.main = main;
  if (isObject(root.assets)) workerAttributes.assets = 'true';
  const crons = isObject(root.triggers) ? root.triggers.crons : undefined;
  if (Array.isArray(crons) && crons.length > 0) {
    workerAttributes.crons = crons.filter((c) => typeof c === 'string').join(', ');
  }

  const resources: InfraResource[] = [
    {
      key: workerKey,
      provider: PROVIDER,
      resourceType: 'worker',
      name: workerName,
      label: workerName,
      source: source(''),
      ...(Object.keys(workerAttributes).length > 0 ? { attributes: workerAttributes } : {}),
    },
  ];
  const bindings: InfraBinding[] = [];

  for (const family of BINDING_FAMILIES) {
    let entries: unknown = root;
    for (const segment of family.path) {
      entries = isObject(entries) ? entries[segment] : undefined;
    }
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry, index) => {
      if (!isObject(entry)) return;
      const binding = str(entry[family.bindingField]);
      const identifier = str(entry[family.identifierField]);
      if (!binding || !identifier) return;
      const pointer = `/${family.path.join('/')}/${index}`;
      const key = infraResourceKey(PROVIDER, family.resourceType, identifier);
      const id = family.idField ? str(entry[family.idField]) : undefined;
      // A service binding points at another Worker, which its own config
      // declares; emit the access path but not a second declaration of it.
      if (family.resourceType !== 'worker') {
        resources.push({
          key,
          provider: PROVIDER,
          resourceType: family.resourceType,
          name: identifier,
          label: OPAQUE_IDENTIFIER.has(family.resourceType) ? binding : identifier,
          source: source(pointer),
          ...(id ? { attributes: { id } } : {}),
        });
      }
      bindings.push({ from: workerKey, to: key, binding, source: source(pointer) });
    });
  }

  // Containers. Wrangler names the application `<worker>-<class_name>`,
  // lowercased with spaces dashed, unless the entry names it.
  const durableBindings = isObject(root.durable_objects) ? root.durable_objects.bindings : undefined;
  const containers = Array.isArray(root.containers) ? root.containers : [];
  containers.forEach((entry, index) => {
    if (!isObject(entry)) return;
    const className = str(entry.class_name);
    const name =
      str(entry.name) ??
      (className ? `${workerName}-${className}`.toLowerCase().replace(/ /g, '-') : undefined);
    if (!name) return;
    const pointer = `/containers/${index}`;
    const key = infraResourceKey(PROVIDER, 'container', name);
    const attributes: Record<string, string> = {};
    const image = str(entry.image);
    if (image) attributes.image = image;
    const instanceType = str(entry.instance_type);
    if (instanceType) attributes.instanceType = instanceType;
    if (typeof entry.max_instances === 'number') {
      attributes.maxInstances = String(entry.max_instances);
    }
    resources.push({
      key,
      provider: PROVIDER,
      resourceType: 'container',
      name,
      label: className ?? name,
      source: source(pointer),
      ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
    });
    if (!className || !Array.isArray(durableBindings)) return;
    durableBindings.forEach((durable, durableIndex) => {
      if (!isObject(durable) || str(durable.class_name) !== className) return;
      // A binding with `script_name` reaches a class another Worker defines.
      const script = str(durable.script_name);
      if (script && script !== workerName) return;
      const binding = str(durable.name);
      if (!binding) return;
      bindings.push({
        from: workerKey,
        to: key,
        binding,
        source: source(`/durable_objects/bindings/${durableIndex}`),
      });
    });
  });

  return { resources, bindings };
}
