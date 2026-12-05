/**
 * Looking at a live account — the checks that turn declared resource keys into
 * {@link InfraDeploymentObservation}s.
 *
 * This is the one place that knows how to ask a provider whether a declared
 * resource exists. It is given a credential and returns observations; it does
 * not know where the credential came from (a pasted token, a CLI login, a
 * server-held token) and it stores nothing. Hosts own both ends: Studio and
 * the desktop app run it in their main process, a hosted service can run it in
 * a Worker.
 *
 * Fetch-only and browser-safe. The token travels only in the Authorization
 * header of requests to the provider's API, and never appears in a result.
 *
 * Cloudflare only: Workers, R2, D1, KV, Queues and Containers. A resource type
 * with no lookup is reported as skipped rather than guessed at.
 */

import type { InfraDeploymentObservation } from './types';

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const REQUEST_TIMEOUT_MS = 15_000;
const ACCOUNT_ID_SHAPE = /^[a-f0-9]{32}$/;

/** What a check needs to run, besides the credential. */
export interface InfraObserveDeps {
  fetch?: typeof fetch;
  now?: () => Date;
}

/** A credential for one Cloudflare account. */
export interface CloudflareAccess {
  /** An API token or an OAuth access token; sent as a Bearer token. */
  token: string;
  accountId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type CloudflareResult<T> =
  | { ok: true; result: T }
  | { ok: false; status: number; code?: number; message: string };

/**
 * One read against the Cloudflare API. Failures come back as values: the
 * caller decides whether "not there" and "could not ask" mean different
 * things.
 */
async function cloudflareGet<T>(
  path: string,
  token: string,
  doFetch: typeof fetch,
): Promise<CloudflareResult<T>> {
  let response: Response;
  try {
    response = await doFetch(`${CLOUDFLARE_API}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: 0, message: 'could not reach the Cloudflare API' };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, status: response.status, message: `Cloudflare answered ${response.status}` };
  }
  if (response.ok && isRecord(body) && body['success'] === true) {
    return { ok: true, result: body['result'] as T };
  }
  // The containers API answers with the bare value, not the usual envelope.
  if (response.ok && (Array.isArray(body) || (isRecord(body) && !('success' in body)))) {
    return { ok: true, result: body as T };
  }
  const first =
    isRecord(body) && Array.isArray(body['errors']) && isRecord(body['errors'][0])
      ? body['errors'][0]
      : undefined;
  return {
    ok: false,
    status: response.status,
    ...(typeof first?.['code'] === 'number' ? { code: first['code'] } : {}),
    message:
      typeof first?.['message'] === 'string'
        ? first['message']
        : `Cloudflare answered ${response.status}`,
  };
}

export type CloudflareAccountResult =
  | { ok: true; accountId: string; account?: string }
  | {
      ok: false;
      error: string;
      /** Set when the token sees several accounts and one must be chosen. */
      accounts?: Array<{ id: string; name: string }>;
    };

/**
 * Work out which account a Cloudflare token is for, and prove it can do the
 * job: it must resolve to one account and be able to read that account's
 * Workers. A token that cannot is refused with the reason, so a person finds
 * out when connecting rather than from cards that never light up.
 */
export async function resolveCloudflareAccount(
  input: { token: string; accountId?: string },
  deps: InfraObserveDeps = {},
): Promise<CloudflareAccountResult> {
  const doFetch = deps.fetch ?? fetch;
  const { token } = input;
  let accountId = input.accountId?.trim() ?? '';
  if (accountId && !ACCOUNT_ID_SHAPE.test(accountId)) {
    return { ok: false, error: 'The account id should be 32 hexadecimal characters.' };
  }

  let account: string | undefined;
  const listed = await cloudflareGet<Array<{ id?: string; name?: string }>>(
    '/accounts?per_page=50',
    token,
    doFetch,
  );
  if (!listed.ok && (listed.status === 401 || listed.status === 403) && !accountId) {
    return { ok: false, error: `Cloudflare rejected the token: ${listed.message}` };
  }
  if (!listed.ok && listed.status === 0) return { ok: false, error: listed.message };
  const accounts = (listed.ok && Array.isArray(listed.result) ? listed.result : [])
    .filter((a): a is { id: string; name?: string } => typeof a?.id === 'string')
    .map((a) => ({ id: a.id, name: a.name ?? a.id }));
  if (accountId) {
    account = accounts.find((a) => a.id === accountId)?.name;
  } else if (accounts.length === 1) {
    accountId = accounts[0]!.id;
    account = accounts[0]!.name;
  } else if (accounts.length > 1) {
    return { ok: false, error: 'This token can see several accounts. Choose one.', accounts };
  } else {
    return {
      ok: false,
      error: 'This token cannot list its account. Enter the account id as well.',
    };
  }

  // The permission the checks need. Also proves the account id is right.
  const probe = await cloudflareGet<{ subdomain?: string }>(
    `/accounts/${accountId}/workers/subdomain`,
    token,
    doFetch,
  );
  if (!probe.ok) {
    // 10007: no workers.dev subdomain registered — the token still works.
    const usable = probe.status === 404 || probe.code === 10007;
    if (!usable) {
      return {
        ok: false,
        error:
          probe.status === 0
            ? probe.message
            : `The token cannot read Workers on that account: ${probe.message}`,
      };
    }
  }
  return { ok: true, accountId, ...(account ? { account } : {}) };
}

/** `cloudflare:worker:name` → `name`. Names may not contain a colon. */
function parseKey(key: string): { provider: string; resourceType: string; identifier: string } | null {
  const [provider, resourceType, ...rest] = key.split(':');
  const identifier = rest.join(':');
  return provider && resourceType && identifier ? { provider, resourceType, identifier } : null;
}

/** What one lookup learned about one resource. */
type Seen =
  | {
      state: 'deployed';
      resourceId?: string;
      liveUrls?: string[];
      consoleUrl?: string;
      version?: string;
      deployedAt?: string;
    }
  | { state: 'not-found' }
  /** The question could not be asked: auth, network, or an answer we cannot read. */
  | { state: 'unknown'; reason: string };

interface CheckContext {
  accountId: string;
  get: <T>(path: string) => Promise<CloudflareResult<T>>;
  /** The account's workers.dev subdomain, fetched once and only if needed. */
  workersSubdomain: () => Promise<string | undefined>;
}

function missing(result: { status: number; code?: number }): boolean {
  return result.status === 404 || result.code === 10007;
}

function isoOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? new Date(value).toISOString()
    : undefined;
}

const dash = (accountId: string, path: string) => `https://dash.cloudflare.com/${accountId}/${path}`;

/**
 * One lookup per resource type. Each asks for exactly the declared thing — by
 * the same name or id the config uses — and never lists more of the account
 * than it needs to find it. Every call is a read.
 */
const CHECKS: Record<string, (identifier: string, ctx: CheckContext) => Promise<Seen>> = {
  worker: async (name, ctx) => {
    const script = encodeURIComponent(name);
    const base = `/accounts/${ctx.accountId}/workers/scripts/${script}`;
    const state = await ctx.get<{ enabled?: boolean }>(`${base}/subdomain`);
    if (!state.ok) return missing(state) ? { state: 'not-found' } : { state: 'unknown', reason: state.message };

    // Everything below is best effort: the Worker is already known to exist.
    const liveUrls: string[] = [];
    const domains = await ctx.get<Array<{ hostname?: string }>>(
      `/accounts/${ctx.accountId}/workers/domains/records?service=${script}`,
    );
    if (domains.ok && Array.isArray(domains.result)) {
      for (const domain of domains.result) {
        if (typeof domain?.hostname === 'string' && domain.hostname) {
          liveUrls.push(`https://${domain.hostname}`);
        }
      }
    }
    if (state.result?.enabled) {
      const subdomain = await ctx.workersSubdomain();
      if (subdomain) liveUrls.push(`https://${name}.${subdomain}.workers.dev`);
    }
    const deployments = await ctx.get<{
      deployments?: Array<{ created_on?: string; versions?: Array<{ version_id?: string }> }>;
    }>(`${base}/deployments`);
    const latest = deployments.ok ? deployments.result?.deployments?.[0] : undefined;
    const version = latest?.versions?.[0]?.version_id;
    const deployedAt = isoOrUndefined(latest?.created_on);
    return {
      state: 'deployed',
      // A custom domain, when there is one, is the address people use.
      ...(liveUrls.length > 0 ? { liveUrls } : {}),
      consoleUrl: dash(ctx.accountId, `workers/services/view/${script}/production`),
      ...(typeof version === 'string' ? { version } : {}),
      ...(deployedAt ? { deployedAt } : {}),
    };
  },

  r2_bucket: async (name, ctx) => {
    const bucket = encodeURIComponent(name);
    const found = await ctx.get<{ creation_date?: string }>(
      `/accounts/${ctx.accountId}/r2/buckets/${bucket}`,
    );
    if (!found.ok) return missing(found) ? { state: 'not-found' } : { state: 'unknown', reason: found.message };
    return {
      state: 'deployed',
      consoleUrl: dash(ctx.accountId, `r2/default/buckets/${bucket}`),
    };
  },

  d1_database: async (name, ctx) => {
    // The endpoint accepts a database name as well as its id.
    const found = await ctx.get<{ uuid?: string }>(
      `/accounts/${ctx.accountId}/d1/database/${encodeURIComponent(name)}`,
    );
    if (!found.ok) return missing(found) ? { state: 'not-found' } : { state: 'unknown', reason: found.message };
    const uuid = typeof found.result?.uuid === 'string' ? found.result.uuid : undefined;
    return {
      state: 'deployed',
      ...(uuid ? { resourceId: uuid, consoleUrl: dash(ctx.accountId, `workers/d1/databases/${uuid}`) } : {}),
    };
  },

  kv_namespace: async (id, ctx) => {
    const found = await ctx.get<{ id?: string }>(
      `/accounts/${ctx.accountId}/storage/kv/namespaces/${encodeURIComponent(id)}`,
    );
    if (!found.ok) return missing(found) ? { state: 'not-found' } : { state: 'unknown', reason: found.message };
    return {
      state: 'deployed',
      resourceId: id,
      consoleUrl: dash(ctx.accountId, `workers/kv/namespaces/${encodeURIComponent(id)}`),
    };
  },

  queue: async (name, ctx) => {
    const listed = await ctx.get<Array<{ queue_id?: string; queue_name?: string }>>(
      `/accounts/${ctx.accountId}/queues?name=${encodeURIComponent(name)}`,
    );
    if (!listed.ok) return { state: 'unknown', reason: listed.message };
    if (!Array.isArray(listed.result)) return { state: 'unknown', reason: 'unexpected answer for queues' };
    // The filter may be a prefix match; only an exact name counts.
    const queue = listed.result.find((q) => q?.queue_name === name);
    if (!queue) return { state: 'not-found' };
    return {
      state: 'deployed',
      ...(typeof queue.queue_id === 'string' ? { resourceId: queue.queue_id } : {}),
    };
  },

  container: async (name, ctx) => {
    const listed = await ctx.get<Array<{ id?: string; name?: string; created_at?: string }>>(
      `/accounts/${ctx.accountId}/containers/applications?name=${encodeURIComponent(name)}`,
    );
    if (!listed.ok) return { state: 'unknown', reason: listed.message };
    if (!Array.isArray(listed.result)) {
      return { state: 'unknown', reason: 'unexpected answer for container applications' };
    }
    const app = listed.result.find((a) => a?.name === name);
    if (!app) return { state: 'not-found' };
    return {
      state: 'deployed',
      ...(typeof app.id === 'string' ? { resourceId: app.id } : {}),
    };
  },
};

/** Cloudflare resource types a check can look at. */
export const CLOUDFLARE_OBSERVED_TYPES: readonly string[] = Object.keys(CHECKS);

/** What one run of checks learned. Nothing here has been stored. */
export interface InfraObserveResult {
  /**
   * One observation per resource that was looked at, `unknown` ones included.
   * A host that already holds an observation for a key should pass these
   * through {@link withoutUnknownOverwrites} before storing them.
   */
  observations: InfraDeploymentObservation[];
  /** Keys that were not looked at, with the reason. */
  skipped: Array<{ resourceKey: string; reason: string }>;
  /** Why some lookups could not be made, when any could not. */
  failure?: string;
}

/**
 * Look at the named Cloudflare resources and say what was seen.
 *
 * Three outcomes per resource, kept apart on purpose:
 *   - it is there → `deployed`, with whatever address and dashboard page it has;
 *   - Cloudflare says it does not exist → `not-found`;
 *   - the question could not be asked (auth, network) → `unknown`.
 *
 * Failures are per resource: a token that cannot read R2 still gets the
 * Workers checked, and the R2 failure is reported in `failure`. Keys for other
 * providers are ignored.
 */
export async function observeCloudflare(
  resourceKeys: readonly string[],
  access: CloudflareAccess,
  deps: InfraObserveDeps = {},
): Promise<InfraObserveResult> {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());
  const { token, accountId } = access;

  const skipped: InfraObserveResult['skipped'] = [];
  const targets: Array<{ key: string; resourceType: string; identifier: string }> = [];
  for (const key of new Set(resourceKeys)) {
    const parsed = parseKey(key);
    if (!parsed || parsed.provider !== 'cloudflare') continue;
    if (CHECKS[parsed.resourceType]) targets.push({ key, ...parsed });
    else skipped.push({ resourceKey: key, reason: `${parsed.resourceType} is not checked yet` });
  }

  const observedAt = now().toISOString();
  const source = 'cloudflare-api';
  let subdomain: Promise<string | undefined> | undefined;
  const ctx: CheckContext = {
    accountId,
    get: (path) => cloudflareGet(path, token, doFetch),
    workersSubdomain: () => {
      subdomain ??= cloudflareGet<{ subdomain?: string }>(
        `/accounts/${accountId}/workers/subdomain`,
        token,
        doFetch,
      ).then((sub) =>
        sub.ok && typeof sub.result?.subdomain === 'string' ? sub.result.subdomain : undefined,
      );
      return subdomain;
    },
  };

  const observations: InfraDeploymentObservation[] = [];
  const failures = new Set<string>();
  for (const { key, resourceType, identifier } of targets) {
    let seen: Seen;
    try {
      seen = await CHECKS[resourceType]!(identifier, ctx);
    } catch {
      seen = { state: 'unknown', reason: `could not check ${resourceType}` };
    }
    if (seen.state === 'unknown') {
      failures.add(`${resourceType.replace(/_/g, ' ')}: ${seen.reason}`);
      observations.push({ resourceKey: key, status: 'unknown', observedAt, source });
      continue;
    }
    if (seen.state === 'not-found') {
      observations.push({ resourceKey: key, status: 'not-found', observedAt, source });
      continue;
    }
    const { state: _state, ...facts } = seen;
    observations.push({ resourceKey: key, status: 'deployed', ...facts, observedAt, source });
  }
  return {
    observations,
    skipped,
    ...(failures.size > 0 ? { failure: [...failures].join('; ') } : {}),
  };
}

/**
 * Drop `unknown` observations for resources something is already known about.
 * A failed check must not erase what was known: `unknown` is only worth
 * keeping when it is the first thing said about a resource.
 */
export function withoutUnknownOverwrites(
  observations: readonly InfraDeploymentObservation[],
  alreadyKnown: ReadonlySet<string>,
): InfraDeploymentObservation[] {
  return observations.filter(
    (observation) => observation.status !== 'unknown' || !alreadyKnown.has(observation.resourceKey),
  );
}

/**
 * Read the answer of `wrangler auth token --json` — the credential of whoever
 * is logged in to wrangler on this machine, refreshed by wrangler itself.
 *
 * Only a Bearer credential is usable here: an OAuth login or an API token. A
 * global API key (key + email) is not, and reads as null, as does anything
 * that is not wrangler's JSON.
 */
export function parseWranglerAuthToken(
  stdout: string,
): { token: string; type: 'oauth' | 'api_token' } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const { type, token } = parsed;
  if (type !== 'oauth' && type !== 'api_token') return null;
  // A header value: refuse anything that could not have been a token.
  if (typeof token !== 'string' || !/^[\x21-\x7e]{20,4096}$/.test(token)) return null;
  return { token, type };
}
