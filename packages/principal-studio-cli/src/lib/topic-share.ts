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
import type { DraftTopic } from '@principal-ai/subsystems-core';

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
  | { status: 'shared'; url: string; expiresAt: string | null; revision: string }
  | { status: 'unshared' }
  /** No GitHub token on this computer. */
  | { status: 'no-github-login' }
  /** A real GitHub account that is not on the publisher list yet. */
  | { status: 'not-allowed'; login: string | null }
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
  if (!isSafeForToken(deps.config.url)) {
    return { error: `refusing to send a GitHub token to ${deps.config.url}: the address must be HTTPS` };
  }
  try {
    const res = await doFetch(`${deps.config.url}/api/topics/${encodeURIComponent(id)}`, {
      method,
      headers: {
        authorization: `Bearer ${deps.config.githubToken}`,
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

/** Upload the topic `id` and return its link. Nothing leaves the machine without a GitHub token. */
export async function shareTopic(id: string, deps: TopicShareDeps): Promise<TopicShareResult> {
  if (!deps.config.githubToken) return { status: 'no-github-login' };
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
  if (!deps.config.githubToken) return { status: 'no-github-login' };
  const res = await send({ ...deps, getTopic: async () => null }, 'DELETE', id);
  if ('error' in res) return { status: 'unreachable', message: res.error };
  if (res.status === 404) return { status: 'not-found' };
  if (res.status !== 200) return rejected(res.status, res.data);
  return { status: 'unshared' };
}

/** What to tell someone whose computer has no GitHub login. */
export const TOPIC_SHARE_NEEDS_GITHUB =
  'Sharing a topic needs a GitHub login on this computer.\n' +
  'Run `gh auth login` (or set GH_TOKEN) and try again. Nothing was uploaded.';

/** What to tell someone whose GitHub account is not on the publisher list yet. */
export function topicShareComingSoon(login: string | null): string {
  const who = login ? `@${login} is` : 'your GitHub account is';
  return (
    'Topic sharing is coming soon.\n' +
    `It is in private testing, and ${who} not on the list yet. Nothing was uploaded.\n` +
    'Shared links still open for anyone: when someone sends you one, you can read the topic in a browser.'
  );
}
