/**
 * Share a local topic as a browser link through the topic-share service.
 *
 * Publishing is tied to a GitHub account: the CLI sends the GitHub token found
 * on this computer and the service asks GitHub who it belongs to. During
 * private testing only listed accounts and organizations may publish, so
 * "no GitHub login here" and "not on the list yet" are normal outcomes, not
 * errors to stack-trace.
 */

import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toSharedTopic } from '@principal-ai/subsystems-core';
import type { DraftTopic, SharedTopic } from '@principal-ai/subsystems-core';

export const DEFAULT_TOPIC_SHARE_URL = 'https://topic-share.dev-feed.workers.dev';
export const TOPIC_SHARE_CONFIG_PATH = join(homedir(), '.principal', 'topic-share.json');

const REQUEST_TIMEOUT_MS = 30_000;

export interface TopicShareConfig {
  url: string;
  /** GitHub token to publish as; null when this computer has no GitHub login. */
  githubToken: string | null;
}

/** The token `gh` is logged in with, or null when `gh` is missing or logged out. */
export function githubTokenFromGh(): string | null {
  const result = spawnSync('gh', ['auth', 'token'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const token = result.status === 0 ? result.stdout?.trim() : '';
  return token || null;
}

/**
 * Resolve the service URL and the GitHub token to publish as.
 *
 * URL: `TOPIC_SHARE_URL`, then `~/.principal/topic-share.json` (`{ "url" }`),
 * then the default. Token: `GH_TOKEN`, `GITHUB_TOKEN`, then `gh auth token`.
 */
export async function loadTopicShareConfig(
  env: Record<string, string | undefined> = process.env,
  configPath: string = TOPIC_SHARE_CONFIG_PATH,
  ghToken: () => string | null = githubTokenFromGh,
): Promise<TopicShareConfig> {
  let file: { url?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(configPath, 'utf8'));
    if (parsed && typeof parsed === 'object') file = parsed as typeof file;
  } catch {
    // No config file is the common case: the default URL applies.
  }
  const pick = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;
  const url = pick(env.TOPIC_SHARE_URL) ?? pick(file.url) ?? DEFAULT_TOPIC_SHARE_URL;
  return {
    url: url.replace(/\/+$/, ''),
    githubToken: pick(env.GH_TOKEN) ?? pick(env.GITHUB_TOKEN) ?? ghToken(),
  };
}

export type TopicShareResult =
  | { status: 'shared'; url: string; expiresAt: string | null; revision: string; org: string | null }
  | { status: 'listed'; orgs: string[]; topics: SharedTopicListing[] }
  | { status: 'fetched'; topic: SharedTopic; org: string | null; publishedBy: string | null; expiresAt: string | null }
  | {
      status: 'fetched-document';
      document: Record<string, unknown>;
      org: string | null;
      publishedBy: string | null;
      expiresAt: string | null;
    }
  | { status: 'unshared' }
  /** No GitHub token on this computer. */
  | { status: 'no-github-login' }
  /** A real GitHub account that is not on the publisher list yet. */
  | { status: 'not-allowed'; login: string | null }
  | { status: 'not-found' }
  | { status: 'rejected'; httpStatus: number; message: string }
  | { status: 'unreachable'; message: string };

/** One private topic shared with an organization the caller belongs to. */
export interface SharedTopicListing {
  id: string;
  title: string;
  org: string;
  publishedBy: string | null;
  updatedAt: string;
  expiresAt: string | null;
}

export interface TopicShareDeps {
  config: TopicShareConfig;
  getTopic: (id: string) => Promise<DraftTopic | null>;
  fetch?: typeof fetch;
}

async function send(
  deps: Pick<TopicShareDeps, 'config' | 'fetch'>,
  method: 'GET' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<{ status: number; data: Record<string, unknown> } | { error: string }> {
  const doFetch = deps.fetch ?? fetch;
  if (!isSafeForToken(deps.config.url)) {
    return { error: `refusing to send a GitHub token to ${deps.config.url}: the address must be HTTPS` };
  }
  try {
    const res = await doFetch(`${deps.config.url}${path}`, {
      method,
      headers: {
        ...(deps.config.githubToken ? { authorization: `Bearer ${deps.config.githubToken}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      // Non-JSON error page; the status code still tells the story.
    }
    return { status: res.status, data };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** A GitHub token only travels over HTTPS, or to a Worker running on this computer. */
function isSafeForToken(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' || (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1'));
  } catch {
    return false;
  }
}

function rejected(status: number, data: Record<string, unknown>): TopicShareResult {
  if (status === 403 && data.notAllowed === true) {
    return { status: 'not-allowed', login: typeof data.login === 'string' ? data.login : null };
  }
  const message = typeof data.error === 'string' ? data.error : `The service answered ${status}.`;
  return { status: 'rejected', httpStatus: status, message };
}

const topicPath = (id: string) => `/api/topics/${encodeURIComponent(id)}`;

export interface ShareOptions {
  /**
   * Who may read it: an organization name makes it private to that org's
   * members, `null` makes it public, and leaving it out keeps the current
   * setting (public for a topic shared for the first time).
   */
  org?: string | null;
}

/** Upload the topic `id` and return its link. Nothing leaves the machine without a GitHub token. */
export async function shareTopic(id: string, deps: TopicShareDeps, options: ShareOptions = {}): Promise<TopicShareResult> {
  if (!deps.config.githubToken) return { status: 'no-github-login' };
  const local = await deps.getTopic(id);
  if (!local) return { status: 'not-found' };

  const { topic, uploads } = toSharedTopic(local);
  const res = await send(deps, 'PUT', topicPath(id), {
    topic,
    uploads,
    ...(options.org === undefined ? {} : { org: options.org }),
  });
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status !== 200 && res.status !== 201) return rejected(res.status, res.data);

  const { url, revision, expiresAt, org } = res.data;
  if (typeof url !== 'string' || typeof revision !== 'string') {
    return { status: 'rejected', httpStatus: res.status, message: 'The service sent an unexpected answer.' };
  }
  return {
    status: 'shared',
    url,
    revision,
    expiresAt: typeof expiresAt === 'string' ? expiresAt : null,
    org: typeof org === 'string' ? org : null,
  };
}

/** Remove a shared topic's link. The local topic is untouched. */
export async function unshareTopic(id: string, deps: Omit<TopicShareDeps, 'getTopic'>): Promise<TopicShareResult> {
  if (!deps.config.githubToken) return { status: 'no-github-login' };
  const res = await send(deps, 'DELETE', topicPath(id));
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status === 404) return { status: 'not-found' };
  if (res.status !== 200) return rejected(res.status, res.data);
  return { status: 'unshared' };
}

/** List the private topics shared with the caller's organizations, or with one of them. */
export async function listSharedTopics(
  deps: Omit<TopicShareDeps, 'getTopic'>,
  org?: string,
): Promise<TopicShareResult> {
  if (!deps.config.githubToken) return { status: 'no-github-login' };
  const res = await send(deps, 'GET', org ? `/api/topics?org=${encodeURIComponent(org)}` : '/api/topics');
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status !== 200 || !Array.isArray(res.data.topics)) return rejected(res.status, res.data);
  return {
    status: 'listed',
    orgs: Array.isArray(res.data.orgs) ? (res.data.orgs as string[]) : [],
    topics: res.data.topics as SharedTopicListing[],
  };
}

/**
 * Read one shared topic. Public topics need no login; a topic private to an
 * organization needs a member's GitHub token, and answers `not-found` otherwise.
 */
export async function fetchSharedTopic(id: string, deps: Omit<TopicShareDeps, 'getTopic'>): Promise<TopicShareResult> {
  const res = await send(deps, 'GET', topicPath(id));
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status === 404) return { status: 'not-found' };
  const topic = res.data.topic as SharedTopic | undefined;
  if (res.status !== 200 || !topic || typeof topic.title !== 'string') return rejected(res.status, res.data);
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    status: 'fetched',
    topic,
    org: text(res.data.org),
    publishedBy: text(res.data.publishedBy),
    expiresAt: text(res.data.expiresAt),
  };
}

// ---------------------------------------------------------------------------
// Subsystem models and C4 sketches: one JSON document each, same rules.
// ---------------------------------------------------------------------------

export type SharedDocumentKind = 'model' | 'sketch';

const DOCUMENT_SEGMENT: Record<SharedDocumentKind, string> = {
  model: 'models',
  sketch: 'sketches',
};

/** Fields of a stored subsystem model that are portable; host bindings stay on this machine. */
const MODEL_PORTABLE_FIELDS = ['$schema', 'title', 'description', 'notes', 'components', 'trails'] as const;

/** Keep only the portable fields of a stored subsystem model. */
export function toPortableModel(stored: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of MODEL_PORTABLE_FIELDS) {
    if (stored[field] !== undefined) out[field] = stored[field];
  }
  return out;
}

type DocumentDeps = Omit<TopicShareDeps, 'getTopic'>;
const documentPath = (kind: SharedDocumentKind, id: string) =>
  `/api/${DOCUMENT_SEGMENT[kind]}/${encodeURIComponent(id)}`;

/** Upload a model or sketch and return its link. `document` is null when it was not found locally. */
export async function shareDocument(
  kind: SharedDocumentKind,
  id: string,
  document: Record<string, unknown> | null,
  deps: DocumentDeps,
  options: ShareOptions = {},
): Promise<TopicShareResult> {
  if (!deps.config.githubToken) return { status: 'no-github-login' };
  if (!document) return { status: 'not-found' };
  const res = await send(deps, 'PUT', documentPath(kind, id), {
    [kind]: document,
    ...(options.org === undefined ? {} : { org: options.org }),
  });
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status !== 200 && res.status !== 201) return rejected(res.status, res.data);
  const { url, revision, expiresAt, org } = res.data;
  if (typeof url !== 'string' || typeof revision !== 'string') {
    return { status: 'rejected', httpStatus: res.status, message: 'The service sent an unexpected answer.' };
  }
  return {
    status: 'shared',
    url,
    revision,
    expiresAt: typeof expiresAt === 'string' ? expiresAt : null,
    org: typeof org === 'string' ? org : null,
  };
}

export async function unshareDocument(
  kind: SharedDocumentKind,
  id: string,
  deps: DocumentDeps,
): Promise<TopicShareResult> {
  if (!deps.config.githubToken) return { status: 'no-github-login' };
  const res = await send(deps, 'DELETE', documentPath(kind, id));
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status === 404) return { status: 'not-found' };
  if (res.status !== 200) return rejected(res.status, res.data);
  return { status: 'unshared' };
}

/** List the private models or sketches shared with the caller's organizations. */
export async function listSharedDocuments(
  kind: SharedDocumentKind,
  deps: DocumentDeps,
  org?: string,
): Promise<TopicShareResult> {
  if (!deps.config.githubToken) return { status: 'no-github-login' };
  const segment = DOCUMENT_SEGMENT[kind];
  const res = await send(deps, 'GET', org ? `/api/${segment}?org=${encodeURIComponent(org)}` : `/api/${segment}`);
  if ('error' in res) return { status: 'unreachable', message: res.error };
  const items = res.data[segment];
  if (res.status !== 200 || !Array.isArray(items)) return rejected(res.status, res.data);
  return {
    status: 'listed',
    orgs: Array.isArray(res.data.orgs) ? (res.data.orgs as string[]) : [],
    topics: items as SharedTopicListing[],
  };
}

/** Read one shared model or sketch. Private ones need a member's GitHub token. */
export async function fetchSharedDocument(
  kind: SharedDocumentKind,
  id: string,
  deps: DocumentDeps,
): Promise<TopicShareResult> {
  const res = await send(deps, 'GET', documentPath(kind, id));
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status === 404) return { status: 'not-found' };
  const document = res.data[kind];
  if (res.status !== 200 || !document || typeof document !== 'object') return rejected(res.status, res.data);
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    status: 'fetched-document',
    document: document as Record<string, unknown>,
    org: text(res.data.org),
    publishedBy: text(res.data.publishedBy),
    expiresAt: text(res.data.expiresAt),
  };
}

/** What to tell someone whose computer has no GitHub login. */
export const TOPIC_SHARE_NEEDS_GITHUB =
  'Sharing needs a GitHub login on this computer.\n' +
  'Run `gh auth login` (or set GH_TOKEN) and try again. Nothing was uploaded.';

/** What to tell someone whose GitHub account is not on the publisher list yet. */
export function topicShareComingSoon(login: string | null): string {
  const who = login ? `@${login} is` : 'your GitHub account is';
  return (
    'Sharing is coming soon.\n' +
    `It is in private testing, and ${who} not on the list yet. Nothing was uploaded.\n` +
    'Public shared links still open for anyone: when someone sends you one, you can read it in a browser.'
  );
}

// ---------------------------------------------------------------------------
// A topic's references: share the models and sketches it points at with it.
// ---------------------------------------------------------------------------

export interface TopicReferenceOutcome {
  kind: SharedDocumentKind;
  id: string;
  /**
   * `shared`: published for the first time, with the topic's visibility.
   * `renewed`: was already shared; republished with its own visibility kept.
   * `already-shared`: readable on the service but not republished (no local copy, or someone else owns it).
   * `missing`: no local copy and not readable on the service; the topic shows it as unavailable.
   * `failed`: the service refused or could not be reached.
   */
  outcome: 'shared' | 'renewed' | 'already-shared' | 'missing' | 'failed';
  /** Organization it is private to after this run, or null when public. Unset for `missing` and `failed`. */
  org?: string | null;
  message?: string;
}

export interface TopicReferenceDeps extends DocumentDeps {
  /** Load a local model or sketch, already reduced to portable fields; null when unknown. */
  loadLocal: (kind: SharedDocumentKind, id: string) => Promise<Record<string, unknown> | null>;
}

/** The models and sketches a topic references, in order, each once. Related topics are never shared along. */
export function topicDocumentReferences(topic: DraftTopic): Array<{ kind: SharedDocumentKind; id: string }> {
  const refs: Array<{ kind: SharedDocumentKind; id: string }> = [];
  const seen = new Set<string>();
  const add = (kind: SharedDocumentKind, id: string) => {
    if (!id || seen.has(`${kind}:${id}`)) return;
    seen.add(`${kind}:${id}`);
    refs.push({ kind, id });
  };
  for (const ref of topic.subsystemModels ?? []) add('model', ref.modelId);
  for (const ref of topic.references ?? []) if (ref.kind === 'c4-sketch') add('sketch', ref.sketchId);
  return refs;
}

/**
 * Share the models and sketches `topic` references so its readers can open
 * them. A reference shared for the first time gets the topic's visibility
 * (`topicOrg`: an organization, or null for public). One that is already
 * shared is renewed and keeps its own visibility, so sharing a topic never
 * makes an existing private share public or an existing public link private.
 */
export async function shareTopicReferences(
  topic: DraftTopic,
  topicOrg: string | null,
  deps: TopicReferenceDeps,
): Promise<TopicReferenceOutcome[]> {
  const outcomes: TopicReferenceOutcome[] = [];
  for (const { kind, id } of topicDocumentReferences(topic)) {
    const existing = await fetchSharedDocument(kind, id, deps);
    const current = existing.status === 'fetched-document' ? { org: existing.org } : null;
    const document = await deps.loadLocal(kind, id);
    if (!document) {
      outcomes.push(current ? { kind, id, outcome: 'already-shared', org: current.org } : { kind, id, outcome: 'missing' });
      continue;
    }
    const result = await shareDocument(kind, id, document, deps, current ? {} : { org: topicOrg });
    if (result.status === 'shared') {
      outcomes.push({ kind, id, outcome: current ? 'renewed' : 'shared', org: result.org });
    } else if (current && result.status === 'rejected' && result.httpStatus === 403) {
      // Someone else shared this id; their copy stays as it is.
      outcomes.push({ kind, id, outcome: 'already-shared', org: current.org });
    } else {
      const message =
        result.status === 'rejected' || result.status === 'unreachable' ? result.message : result.status;
      outcomes.push({ kind, id, outcome: 'failed', message });
    }
  }
  return outcomes;
}
