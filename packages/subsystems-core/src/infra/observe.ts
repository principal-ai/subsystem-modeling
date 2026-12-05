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
 * Cloudflare (Workers, R2, D1, KV, Queues and Containers) and Neon (projects
 * and their databases). A resource type with no lookup is reported as skipped
 * rather than guessed at.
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
 * Run one provider's lookups over the keys that are its own. Keys for other
 * providers are ignored; a type with no lookup is skipped, with the reason.
 */
async function runChecks<C>(
  provider: string,
  source: string,
  resourceKeys: readonly string[],
  checks: Record<string, (identifier: string, ctx: C) => Promise<Seen>>,
  ctx: C,
  now: () => Date,
): Promise<InfraObserveResult> {
  const skipped: InfraObserveResult['skipped'] = [];
  const targets: Array<{ key: string; resourceType: string; identifier: string }> = [];
  for (const key of new Set(resourceKeys)) {
    const parsed = parseKey(key);
    if (!parsed || parsed.provider !== provider) continue;
    if (Object.prototype.hasOwnProperty.call(checks, parsed.resourceType)) targets.push({ key, ...parsed });
    else skipped.push({ resourceKey: key, reason: `${parsed.resourceType} is not checked yet` });
  }

  const observedAt = now().toISOString();
  const observations: InfraDeploymentObservation[] = [];
  const failures = new Set<string>();
  for (const { key, resourceType, identifier } of targets) {
    let seen: Seen;
    try {
      seen = await checks[resourceType]!(identifier, ctx);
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

  return runChecks('cloudflare', 'cloudflare-api', resourceKeys, CHECKS, ctx, now);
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

// ── Neon ─────────────────────────────────────────────────────────────────────

const NEON_API = 'https://console.neon.tech/api/v2';
const NEON_ORG_ID_SHAPE = /^[a-z0-9-]{1,60}$/;
/** How many projects are opened to look for a database known only by name. */
const NEON_PROJECTS_SEARCHED = 20;

/** A credential for Neon: an API key, and the organization it is used in. */
export interface NeonAccess {
  /** A personal, organization or project-scoped API key; sent as a Bearer token. */
  token: string;
  /** Needed with a personal key whose owner belongs to an organization. */
  orgId?: string;
}

type NeonResult<T> =
  | { ok: true; result: T }
  | { ok: false; status: number; message: string };

/** One read against the Neon API. Failures come back as values. */
async function neonGet<T>(path: string, token: string, doFetch: typeof fetch): Promise<NeonResult<T>> {
  let response: Response;
  try {
    response = await doFetch(`${NEON_API}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: 0, message: 'could not reach the Neon API' };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, status: response.status, message: `Neon answered ${response.status}` };
  }
  if (response.ok) return { ok: true, result: body as T };
  return {
    ok: false,
    status: response.status,
    message:
      isRecord(body) && typeof body['message'] === 'string' && body['message']
        ? body['message']
        : `Neon answered ${response.status}`,
  };
}

export type NeonAccountResult =
  | { ok: true; orgId?: string; account?: string }
  | {
      ok: false;
      error: string;
      /** Set when the key's owner is in several organizations and one must be chosen. */
      accounts?: Array<{ id: string; name: string }>;
    };

/**
 * Prove a Neon API key can do the job — list projects — and work out which
 * organization it is used in. A personal key whose owner belongs to
 * organizations has to name one; an organization or project key carries its
 * own.
 */
export async function resolveNeonAccount(
  input: { token: string; orgId?: string },
  deps: InfraObserveDeps = {},
): Promise<NeonAccountResult> {
  const doFetch = deps.fetch ?? fetch;
  const { token } = input;
  let orgId = input.orgId?.trim() ?? '';
  if (orgId && !NEON_ORG_ID_SHAPE.test(orgId)) {
    return { ok: false, error: 'That does not look like a Neon organization id.' };
  }

  const probe = (org: string) =>
    neonGet<unknown>(`/projects?limit=1${org ? `&org_id=${encodeURIComponent(org)}` : ''}`, token, doFetch);
  let probed = await probe(orgId);
  if (!probed.ok && !orgId && probed.status === 400 && /org_id/i.test(probed.message)) {
    const listed = await neonGet<{ organizations?: Array<{ id?: string; name?: string }> }>(
      '/users/me/organizations',
      token,
      doFetch,
    );
    const organizations = (listed.ok && Array.isArray(listed.result?.organizations)
      ? listed.result.organizations
      : []
    )
      .filter((o): o is { id: string; name?: string } => typeof o?.id === 'string')
      .map((o) => ({ id: o.id, name: o.name ?? o.id }));
    if (organizations.length > 1) {
      return {
        ok: false,
        error: 'This key can see several organizations. Choose one.',
        accounts: organizations,
      };
    }
    if (organizations.length === 0) {
      return {
        ok: false,
        error: 'This key needs an organization. Enter its organization id as the account id.',
      };
    }
    orgId = organizations[0]!.id;
    probed = await probe(orgId);
    if (probed.ok) return { ok: true, orgId, account: organizations[0]!.name };
  }
  if (!probed.ok) {
    return {
      ok: false,
      error:
        probed.status === 0
          ? probed.message
          : probed.status === 401 || probed.status === 403
            ? `Neon rejected the key: ${probed.message}`
            : `The key cannot list projects: ${probed.message}`,
    };
  }

  // Who it is, best effort: an organization's name, or the key owner's.
  let account: string | undefined;
  if (orgId) {
    const org = await neonGet<{ name?: string }>(`/organizations/${encodeURIComponent(orgId)}`, token, doFetch);
    if (org.ok && typeof org.result?.name === 'string') account = org.result.name;
  } else {
    const me = await neonGet<{ name?: string; last_name?: string; login?: string }>('/users/me', token, doFetch);
    if (me.ok) {
      const full = [me.result?.name, me.result?.last_name].filter((part) => typeof part === 'string' && part).join(' ');
      account = full || (typeof me.result?.login === 'string' ? me.result.login : undefined);
    }
  }
  return { ok: true, ...(orgId ? { orgId } : {}), ...(account ? { account } : {}) };
}

interface NeonProject {
  id: string;
  name?: string;
}

interface NeonContext {
  get: <T>(path: string) => Promise<NeonResult<T>>;
  /** `&org_id=…`, or nothing. */
  org: string;
}

const neonConsole = (projectId: string) =>
  `https://console.neon.tech/app/projects/${encodeURIComponent(projectId)}`;

/** Projects whose name or id is exactly `wanted`. The search itself is partial. */
async function neonProjectsNamed(wanted: string, ctx: NeonContext): Promise<NeonResult<NeonProject[]>> {
  const listed = await ctx.get<{ projects?: NeonProject[] }>(
    `/projects?limit=100&search=${encodeURIComponent(wanted)}${ctx.org}`,
  );
  if (!listed.ok) return listed;
  if (!Array.isArray(listed.result?.projects)) {
    return { ok: false, status: 200, message: 'unexpected answer for projects' };
  }
  return {
    ok: true,
    result: listed.result.projects.filter(
      (p) => typeof p?.id === 'string' && (p.id === wanted || p.name === wanted),
    ),
  };
}

/** Whether the project's default branch holds a database of that name. */
async function neonHasDatabase(
  projectId: string,
  database: string,
  ctx: NeonContext,
): Promise<{ found: boolean } | { reason: string }> {
  const project = encodeURIComponent(projectId);
  const branches = await ctx.get<{
    branches?: Array<{ id?: string; default?: boolean; primary?: boolean }>;
  }>(`/projects/${project}/branches`);
  if (!branches.ok) return { reason: branches.message };
  const list = Array.isArray(branches.result?.branches) ? branches.result.branches : [];
  const branch = list.find((b) => b?.default === true) ?? list.find((b) => b?.primary === true);
  if (typeof branch?.id !== 'string') return { reason: 'no default branch found' };
  const databases = await ctx.get<{ databases?: Array<{ name?: string }> }>(
    `/projects/${project}/branches/${encodeURIComponent(branch.id)}/databases`,
  );
  if (!databases.ok) return { reason: databases.message };
  if (!Array.isArray(databases.result?.databases)) return { reason: 'unexpected answer for databases' };
  return { found: databases.result.databases.some((d) => d?.name === database) };
}

/**
 * Neon lookups. A key names a project by its name or id; a database is named
 * either as `project/database`, or by one name alone, which is taken as the
 * project's name first (people call the whole project "the database") and
 * then as a database inside whichever project holds it. Every call is a read.
 */
const NEON_CHECKS: Record<string, (identifier: string, ctx: NeonContext) => Promise<Seen>> = {
  project: async (wanted, ctx) => {
    const found = await neonProjectsNamed(wanted, ctx);
    if (!found.ok) return { state: 'unknown', reason: found.message };
    const project = found.result[0];
    if (!project) return { state: 'not-found' };
    return { state: 'deployed', resourceId: project.id, consoleUrl: neonConsole(project.id) };
  },

  database: async (wanted, ctx) => {
    const slash = wanted.indexOf('/');
    const projectName = slash > 0 ? wanted.slice(0, slash) : wanted;
    const databaseName = slash > 0 ? wanted.slice(slash + 1) : '';

    const named = await neonProjectsNamed(projectName, ctx);
    if (!named.ok) return { state: 'unknown', reason: named.message };
    const project = named.result[0];
    if (databaseName) {
      if (!project) return { state: 'not-found' };
      const held = await neonHasDatabase(project.id, databaseName, ctx);
      if ('reason' in held) return { state: 'unknown', reason: held.reason };
      return held.found
        ? { state: 'deployed', resourceId: `${project.id}/${databaseName}`, consoleUrl: neonConsole(project.id) }
        : { state: 'not-found' };
    }
    if (project) {
      return { state: 'deployed', resourceId: project.id, consoleUrl: neonConsole(project.id) };
    }

    // No project of that name: look for a database of that name instead.
    const all = await ctx.get<{ projects?: NeonProject[] }>(
      `/projects?limit=${NEON_PROJECTS_SEARCHED + 1}${ctx.org}`,
    );
    if (!all.ok) return { state: 'unknown', reason: all.message };
    const projects = (Array.isArray(all.result?.projects) ? all.result.projects : []).filter(
      (p) => typeof p?.id === 'string',
    );
    let unread: string | undefined;
    for (const candidate of projects.slice(0, NEON_PROJECTS_SEARCHED)) {
      const held = await neonHasDatabase(candidate.id, wanted, ctx);
      if ('reason' in held) {
        unread ??= held.reason;
        continue;
      }
      if (held.found) {
        return {
          state: 'deployed',
          resourceId: `${candidate.id}/${wanted}`,
          consoleUrl: neonConsole(candidate.id),
        };
      }
    }
    // "Not there" is only said when everywhere it could be was read.
    if (unread) return { state: 'unknown', reason: unread };
    if (projects.length > NEON_PROJECTS_SEARCHED) {
      return {
        state: 'unknown',
        reason: `no project is named ${wanted}, and there are too many to search; name it as project/database`,
      };
    }
    return { state: 'not-found' };
  },
};

/** Neon resource types a check can look at. */
export const NEON_OBSERVED_TYPES: readonly string[] = Object.keys(NEON_CHECKS);

/**
 * Look at the named Neon resources and say what was seen, with the same three
 * outcomes as {@link observeCloudflare}. Keys for other providers are ignored.
 */
export async function observeNeon(
  resourceKeys: readonly string[],
  access: NeonAccess,
  deps: InfraObserveDeps = {},
): Promise<InfraObserveResult> {
  const doFetch = deps.fetch ?? fetch;
  const ctx: NeonContext = {
    get: (path) => neonGet(path, access.token, doFetch),
    org: access.orgId ? `&org_id=${encodeURIComponent(access.orgId)}` : '',
  };
  return runChecks('neon', 'neon-api', resourceKeys, NEON_CHECKS, ctx, deps.now ?? (() => new Date()));
}
