/**
 * Share a local topic as a browser link through the topic-share service.
 *
 * Publishing needs an API key. During private testing that key exists only on
 * machines it was handed to, so the unconfigured case is a normal outcome
 * (`not-configured`), not an error to stack-trace.
 */

import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toSharedTopic } from '@principal-ai/subsystems-core';
import type { DraftTopic } from '@principal-ai/subsystems-core';

export const DEFAULT_TOPIC_SHARE_URL = 'https://topic-share.dev-feed.workers.dev';
export const TOPIC_SHARE_CONFIG_PATH = join(homedir(), '.principal', 'topic-share.json');

const REQUEST_TIMEOUT_MS = 30_000;

export interface TopicShareConfig {
  url: string;
  /** null when this machine has no key. */
  apiKey: string | null;
}

/**
 * Resolve the service URL and API key: environment first
 * (`TOPIC_SHARE_URL`, `TOPIC_SHARE_API_KEY`), then `~/.principal/topic-share.json`
 * (`{ "url"?, "apiKey"? }`), then the default URL and no key.
 */
export async function loadTopicShareConfig(
  env: Record<string, string | undefined> = process.env,
  configPath: string = TOPIC_SHARE_CONFIG_PATH,
): Promise<TopicShareConfig> {
  let file: { url?: unknown; apiKey?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(configPath, 'utf8'));
    if (parsed && typeof parsed === 'object') file = parsed as typeof file;
  } catch {
    // Missing or unreadable config is the common case on a machine without a key.
  }
  const pick = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;
  const url = pick(env.TOPIC_SHARE_URL) ?? pick(file.url) ?? DEFAULT_TOPIC_SHARE_URL;
  return {
    url: url.replace(/\/+$/, ''),
    apiKey: pick(env.TOPIC_SHARE_API_KEY) ?? pick(file.apiKey),
  };
}

export type TopicShareResult =
  | { status: 'shared'; url: string; expiresAt: string | null; revision: string }
  | { status: 'unshared' }
  | { status: 'not-configured' }
  | { status: 'not-found' }
  | { status: 'rejected'; httpStatus: number; message: string }
  | { status: 'unreachable'; message: string };

export interface TopicShareDeps {
  config: TopicShareConfig;
  getTopic: (id: string) => Promise<DraftTopic | null>;
  fetch?: typeof fetch;
}

async function send(
  deps: TopicShareDeps,
  method: 'PUT' | 'DELETE',
  id: string,
  body?: unknown,
): Promise<{ status: number; data: Record<string, unknown> } | { error: string }> {
  const doFetch = deps.fetch ?? fetch;
  try {
    const res = await doFetch(`${deps.config.url}/api/topics/${encodeURIComponent(id)}`, {
      method,
      headers: {
        authorization: `Bearer ${deps.config.apiKey}`,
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

function rejected(status: number, data: Record<string, unknown>): TopicShareResult {
  const message = typeof data.error === 'string' ? data.error : `The service answered ${status}.`;
  return { status: 'rejected', httpStatus: status, message };
}

/** Upload the topic `id` and return its link. Nothing leaves the machine without a key. */
export async function shareTopic(id: string, deps: TopicShareDeps): Promise<TopicShareResult> {
  if (!deps.config.apiKey) return { status: 'not-configured' };
  const local = await deps.getTopic(id);
  if (!local) return { status: 'not-found' };

  const { topic, uploads } = toSharedTopic(local);
  const res = await send(deps, 'PUT', id, { topic, uploads });
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status !== 200 && res.status !== 201) return rejected(res.status, res.data);

  const { url, revision, expiresAt } = res.data;
  if (typeof url !== 'string' || typeof revision !== 'string') {
    return { status: 'rejected', httpStatus: res.status, message: 'The service sent an unexpected answer.' };
  }
  return { status: 'shared', url, revision, expiresAt: typeof expiresAt === 'string' ? expiresAt : null };
}

/** Remove a shared topic's link. The local topic is untouched. */
export async function unshareTopic(id: string, deps: Omit<TopicShareDeps, 'getTopic'>): Promise<TopicShareResult> {
  if (!deps.config.apiKey) return { status: 'not-configured' };
  const res = await send({ ...deps, getTopic: async () => null }, 'DELETE', id);
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status === 404) return { status: 'not-found' };
  if (res.status !== 200) return rejected(res.status, res.data);
  return { status: 'unshared' };
}

/** What to tell someone whose machine has no key. */
export const TOPIC_SHARE_COMING_SOON =
  'Topic sharing is coming soon.\n' +
  'It is in private testing: publishing needs an API key, and none is set on this computer ' +
  '(TOPIC_SHARE_API_KEY or ~/.principal/topic-share.json). Nothing was uploaded.\n' +
  'Shared links still open for anyone: send someone the link and they can read the topic in a browser.';
