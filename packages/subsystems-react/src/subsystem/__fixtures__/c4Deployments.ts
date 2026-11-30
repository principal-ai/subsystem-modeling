/**
 * Storybook fixture: two Workers and their stores, shaped the way
 * `infraToC4` (subsystems-core) projects a pair of wrangler configs — each
 * container carries its configured `deployment` anchor.
 *
 * The observations are invented: they stand in for what credentialed tooling
 * would report, and cover every state a badge can be in.
 */

import type { C4DeploymentObservation } from '../c4';
import type { C4Sketch } from '../c4Sketch';

const wrangler = (pointer: string) => ({ tool: 'wrangler', file: 'wrangler.jsonc', pointer });

export const DEPLOYMENT_SKETCH: C4Sketch = {
  id: 'c4s-deployments',
  title: 'dev-feed and topic-share on Cloudflare',
  repoKeys: ['pkg:github/acme/dev-feed', 'pkg:github/acme/topic-share'],
  author: 'storybook',
  description:
    'Containers proposed from two wrangler configs. Each carries the resource it was declared as; the badge shows whether it was observed live.',
  createdAt: '2026-11-29T00:00:00.000Z',
  updatedAt: '2026-11-29T00:00:00.000Z',
  model: {
    view: 'container',
    system: { id: 'system:feeds', label: 'Feeds' },
    nodes: [
      {
        kind: 'container',
        id: 'container:dev-feed',
        label: 'dev-feed',
        containerKind: 'application',
        technology: 'Cloudflare Worker',
        state: 'proposed',
        description: 'Merged-PR activity feed: API plus the single-page app it serves.',
        deployment: {
          resourceKey: 'cloudflare:worker:dev-feed',
          provider: 'cloudflare',
          resourceType: 'worker',
          name: 'dev-feed',
          source: wrangler(''),
        },
      },
      {
        kind: 'container',
        id: 'container:cache-kv',
        label: 'CACHE',
        containerKind: 'data-store',
        technology: 'Cloudflare KV',
        state: 'proposed',
        description: 'Cached feed responses.',
        deployment: {
          resourceKey: 'cloudflare:kv_namespace:0000000000000000',
          provider: 'cloudflare',
          resourceType: 'kv_namespace',
          name: '0000000000000000',
          source: wrangler('/kv_namespaces/0'),
        },
      },
      {
        kind: 'container',
        id: 'container:topic-share',
        label: 'topic-share',
        containerKind: 'application',
        technology: 'Cloudflare Worker',
        state: 'proposed',
        description: 'Publishes shared topics and sweeps expired ones daily.',
        deployment: {
          resourceKey: 'cloudflare:worker:topic-share',
          provider: 'cloudflare',
          resourceType: 'worker',
          name: 'topic-share',
          source: wrangler(''),
        },
      },
      {
        kind: 'container',
        id: 'container:topic-share-r2',
        label: 'topic-share',
        containerKind: 'data-store',
        technology: 'Cloudflare R2',
        state: 'proposed',
        description: 'Topic blobs.',
        deployment: {
          resourceKey: 'cloudflare:r2_bucket:topic-share',
          provider: 'cloudflare',
          resourceType: 'r2_bucket',
          name: 'topic-share',
          source: wrangler('/r2_buckets/0'),
        },
      },
      {
        kind: 'container',
        id: 'container:topic-share-d1',
        label: 'topic-share',
        containerKind: 'data-store',
        technology: 'Cloudflare D1',
        state: 'proposed',
        description: 'Index of shared topics and their expiry.',
        deployment: {
          resourceKey: 'cloudflare:d1_database:topic-share',
          provider: 'cloudflare',
          resourceType: 'd1_database',
          name: 'topic-share',
          source: wrangler('/d1_databases/0'),
        },
      },
      {
        kind: 'container',
        id: 'container:legacy-api',
        label: 'legacy-api',
        containerKind: 'application',
        technology: 'Node',
        state: 'proposed',
        description: 'Hosted somewhere we hold no mark for.',
        deployment: {
          resourceKey: 'fly:app:legacy-api',
          provider: 'fly',
          resourceType: 'app',
          name: 'legacy-api',
        },
      },
    ],
    edges: [
      {
        id: 'edge:dev-feed->cache',
        source: 'container:dev-feed',
        target: 'container:cache-kv',
        label: 'env.CACHE',
        draft: true,
        mechanisms: [],
        count: 0,
      },
      {
        id: 'edge:topic-share->r2',
        source: 'container:topic-share',
        target: 'container:topic-share-r2',
        label: 'env.TOPIC_BLOBS',
        draft: true,
        mechanisms: [],
        count: 0,
      },
      {
        id: 'edge:topic-share->d1',
        source: 'container:topic-share',
        target: 'container:topic-share-d1',
        label: 'env.SHARE_INDEX',
        draft: true,
        mechanisms: [],
        count: 0,
      },
    ],
  },
};

const OBSERVED_AT = '2026-11-29T09:00:00.000Z';

/**
 * dev-feed and its cache are live; topic-share is declared but was never
 * checked; its bucket was looked for and is missing; its database could not be
 * checked.
 */
export const DEPLOYMENT_OBSERVATIONS: ReadonlyMap<string, C4DeploymentObservation> = new Map(
  (
    [
      {
        resourceKey: 'cloudflare:worker:dev-feed',
        status: 'deployed',
        liveUrls: ['https://dev-feed.example.workers.dev'],
        consoleUrl: 'https://dash.example.com/workers/dev-feed',
        observedAt: OBSERVED_AT,
        source: 'cloudflare-api',
      },
      {
        resourceKey: 'cloudflare:kv_namespace:0000000000000000',
        status: 'deployed',
        consoleUrl: 'https://dash.example.com/kv/0000000000000000',
        observedAt: OBSERVED_AT,
        source: 'cloudflare-api',
      },
      {
        resourceKey: 'cloudflare:r2_bucket:topic-share',
        status: 'not-found',
        consoleUrl: 'https://dash.example.com/r2',
        observedAt: OBSERVED_AT,
        source: 'cloudflare-api',
      },
      {
        resourceKey: 'cloudflare:d1_database:topic-share',
        status: 'unknown',
        observedAt: OBSERVED_AT,
        source: 'cloudflare-api',
      },
    ] satisfies C4DeploymentObservation[]
  ).map((observation) => [observation.resourceKey, observation]),
);
