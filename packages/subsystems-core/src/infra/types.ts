/**
 * Infrastructure-as-code read side — what a config file *declares* and what a
 * live account was *observed* to be running.
 *
 * Two facts, kept apart on purpose:
 *
 *   - **Configured** ({@link InfraManifest}) is a static parse of a file at a
 *     commit. No credentials, always available, verifiable like source.
 *   - **Deployed** ({@link InfraDeploymentObservation}) is an observation of
 *     the live account. It needs credentials, carries a timestamp, and goes
 *     stale. `./observe` produces them from a credential its caller supplies;
 *     any other tooling only has to produce this shape.
 *
 * Everything in this folder is browser-safe: extractors take text or parsed
 * JSON, never a path, and the checks reach the network only through `fetch`.
 */

/** The tool whose file declared a resource. */
export type InfraTool = 'wrangler' | 'terraform';

/** Where a declaration lives — the infra analogue of `file` + `symbol`. */
export interface InfraResourceSource {
  tool: InfraTool;
  /** Repo-root-relative path of the file the caller parsed. */
  file: string;
  /**
   * Location inside that file. A JSON pointer for wrangler
   * (`/r2_buckets/0`), a resource address for terraform
   * (`cloudflare_r2_bucket.blobs`).
   */
  pointer: string;
}

/** One declared piece of infrastructure. */
export interface InfraResource {
  /**
   * Stable identity, `<provider>:<resourceType>:<identifier>` — e.g.
   * `cloudflare:worker:topic-share`. Chosen so the same resource declared by
   * two tools yields the same key; observations join on it.
   */
  key: string;
  /** Hosting provider, lowercase: `cloudflare`. */
  provider: string;
  /** Provider-neutral-ish type: `worker`, `r2_bucket`, `d1_database`, `kv_namespace`, `queue`. */
  resourceType: string;
  /** The provider's own name or id for the resource. */
  name: string;
  /** What to show a reader. Falls back to the binding name when the provider name is an opaque id. */
  label: string;
  source: InfraResourceSource;
  /** Small declared facts worth showing (`crons`, `assets`, `id`). Never secrets or env values. */
  attributes?: Record<string, string>;
}

/** A declared access path from one resource to another — a Worker's binding. */
export interface InfraBinding {
  /** Key of the resource that holds the binding (the Worker). */
  from: string;
  /** Key of the resource it reaches. May name a resource no parsed file declares. */
  to: string;
  /** The name code uses, e.g. `TOPIC_BLOBS` for `env.TOPIC_BLOBS`. */
  binding: string;
  source: InfraResourceSource;
}

/** Everything one or more config files declare. */
export interface InfraManifest {
  resources: InfraResource[];
  bindings: InfraBinding[];
}

/**
 * Whether a resource was found live.
 *
 * `unknown` means the check could not be made (no permission, network
 * failure). It is deliberately not `not-found`: a failed check must never read
 * as "not deployed".
 */
export type InfraDeploymentStatus = 'deployed' | 'not-found' | 'unknown';

/**
 * One observation of one resource in a live account.
 *
 * Produced by credentialed tooling outside this package. Carries no
 * credential, token, or environment value.
 */
export interface InfraDeploymentObservation {
  /** Joins to {@link InfraResource.key}. */
  resourceKey: string;
  status: InfraDeploymentStatus;
  /** Provider id, e.g. a D1 database id. */
  resourceId?: string;
  /** Where the running thing answers — workers.dev, routes, custom domains. */
  liveUrls?: string[];
  /** The provider dashboard page for this resource. */
  consoleUrl?: string;
  /** Deployed version or deployment id, when the provider exposes one. */
  version?: string;
  /** When that version went live (ISO). */
  deployedAt?: string;
  /** When we looked (ISO). Required so a view can show staleness. */
  observedAt: string;
  /** Who said so: `cloudflare-api`, `terraform-state`, `authored`. */
  source: string;
}

/** Build a resource key. Exported so observers produce the same string. */
export function infraResourceKey(
  provider: string,
  resourceType: string,
  identifier: string,
): string {
  return `${provider}:${resourceType}:${identifier}`;
}

/**
 * Merge manifests from several files. The first declaration of a key wins, so
 * pass the more authoritative file first; bindings are de-duplicated on
 * `from` + `to` + `binding`.
 */
export function mergeInfraManifests(
  manifests: readonly InfraManifest[],
): InfraManifest {
  const resources = new Map<string, InfraResource>();
  const bindings = new Map<string, InfraBinding>();
  for (const manifest of manifests) {
    for (const resource of manifest.resources) {
      if (!resources.has(resource.key)) resources.set(resource.key, resource);
    }
    for (const binding of manifest.bindings) {
      const id = `${binding.from}\u0000${binding.to}\u0000${binding.binding}`;
      if (!bindings.has(id)) bindings.set(id, binding);
    }
  }
  return { resources: [...resources.values()], bindings: [...bindings.values()] };
}
