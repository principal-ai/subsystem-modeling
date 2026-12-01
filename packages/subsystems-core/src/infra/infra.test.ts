import { describe, expect, test } from 'bun:test';
import {
  extractTerraformManifest,
  extractWranglerManifest,
  infraToC4,
  mergeInfraManifests,
  parseJsonc,
  terraformStateObservations,
} from './index';

// The two real configs this was built against, verbatim.
const DEV_FEED = `{
  "name": "dev-feed",
  "main": "src/worker/index.ts",
  "compatibility_date": "2025-11-01",
  "vars": { "ALLOWED_ORGS": "pingdotgg,anomalyco,earendil-works" },
  "ratelimits": [
    { "name": "API_LIMITER", "namespace_id": "1001", "simple": { "limit": 120, "period": 60 } }
  ],
  "assets": { "not_found_handling": "single-page-application" },
  "kv_namespaces": [{ "binding": "CACHE", "id": "347138f6fdef49d585fc898d6d9cf65d" }]
}`;

const TOPIC_SHARE = `{
  "name": "topic-share",
  "main": "src/worker/index.ts",
  "compatibility_date": "2025-11-01",
  // Days a shared topic lives after its last publish.
  "vars": { "TTL_DAYS": "7", "MAX_PUBLISHES_PER_DAY": "200" },
  "ratelimits": [
    { "name": "API_LIMITER", "namespace_id": "1002", "simple": { "limit": 120, "period": 60 } }
  ],
  "assets": { "not_found_handling": "single-page-application", "binding": "ASSETS" },
  "r2_buckets": [{ "binding": "TOPIC_BLOBS", "bucket_name": "topic-share" }],
  // Replace database_id with the id from \`wrangler d1 create topic-share\` before the first deploy.
  "d1_databases": [
    {
      "binding": "SHARE_INDEX",
      "database_name": "topic-share",
      "database_id": "62f4ec1e-1371-468d-9d13-eef5015c44ea",
      "migrations_dir": "migrations"
    }
  ],
  // Daily sweep of expired topics.
  "triggers": { "crons": ["17 4 * * *"] }
}`;

describe('parseJsonc', () => {
  test('drops comments and trailing commas but not string contents', () => {
    const parsed = parseJsonc(`{
      // line
      "url": "https://example.com/a,]//b", /* block */
      "list": [1, 2,],
    }`);
    expect(parsed).toEqual({ url: 'https://example.com/a,]//b', list: [1, 2] });
  });

  test('throws on malformed input', () => {
    expect(() => parseJsonc('{ "a": ')).toThrow(SyntaxError);
  });
});

describe('extractWranglerManifest', () => {
  test('dev-feed: a Worker bound to one KV namespace', () => {
    const manifest = extractWranglerManifest(DEV_FEED, { file: 'wrangler.jsonc' });
    expect(manifest.resources.map((r) => r.key)).toEqual([
      'cloudflare:worker:dev-feed',
      'cloudflare:kv_namespace:347138f6fdef49d585fc898d6d9cf65d',
    ]);
    // A KV namespace is declared by opaque id, so the binding labels it.
    expect(manifest.resources[1]).toMatchObject({
      label: 'CACHE',
      source: { tool: 'wrangler', file: 'wrangler.jsonc', pointer: '/kv_namespaces/0' },
    });
    expect(manifest.resources[0]!.attributes).toEqual({
      main: 'src/worker/index.ts',
      assets: 'true',
    });
    expect(manifest.bindings).toHaveLength(1);
    expect(manifest.bindings[0]).toMatchObject({
      from: 'cloudflare:worker:dev-feed',
      to: 'cloudflare:kv_namespace:347138f6fdef49d585fc898d6d9cf65d',
      binding: 'CACHE',
    });
  });

  test('topic-share: R2 and D1 share a name but not a key; crons are kept', () => {
    const manifest = extractWranglerManifest(TOPIC_SHARE, { file: 'wrangler.jsonc' });
    expect(manifest.resources.map((r) => r.key)).toEqual([
      'cloudflare:worker:topic-share',
      'cloudflare:r2_bucket:topic-share',
      'cloudflare:d1_database:topic-share',
    ]);
    expect(manifest.resources[0]!.attributes?.crons).toBe('17 4 * * *');
    expect(manifest.resources[2]!.attributes).toEqual({
      id: '62f4ec1e-1371-468d-9d13-eef5015c44ea',
    });
    expect(manifest.bindings.map((b) => b.binding)).toEqual(['TOPIC_BLOBS', 'SHARE_INDEX']);
  });

  test('never copies vars into the manifest', () => {
    const manifest = extractWranglerManifest(DEV_FEED, { file: 'wrangler.jsonc' });
    expect(JSON.stringify(manifest)).not.toContain('pingdotgg');
  });

  test('a service binding is an access path, not a second Worker declaration', () => {
    const manifest = extractWranglerManifest(
      { name: 'web', services: [{ binding: 'API', service: 'api' }] },
      { file: 'wrangler.jsonc' },
    );
    expect(manifest.resources.map((r) => r.key)).toEqual(['cloudflare:worker:web']);
    expect(manifest.bindings[0]).toMatchObject({ to: 'cloudflare:worker:api', binding: 'API' });
  });

  test('OpenBot: a Worker fronting a Container, reached through its Durable Object', () => {
    const manifest = extractWranglerManifest(
      `{
        "name": "openbot",
        "main": "src/index.ts",
        // Postgres is external (DATABASE_URL, a secret).
        "containers": [
          { "class_name": "OpenBot", "image": "../../Dockerfile", "instance_type": "standard-1", "max_instances": 1 }
        ],
        "durable_objects": { "bindings": [{ "name": "OPENBOT", "class_name": "OpenBot" }] },
        "vars": { "EMBEDDED_POSTGRES": "off" }
      }`,
      { file: 'deploy/cloudflare/wrangler.jsonc' },
    );
    expect(manifest.resources.map((r) => r.key)).toEqual([
      'cloudflare:worker:openbot',
      'cloudflare:container:openbot-openbot',
    ]);
    expect(manifest.resources[1]).toMatchObject({
      label: 'OpenBot',
      attributes: { image: '../../Dockerfile', instanceType: 'standard-1', maxInstances: '1' },
      source: { pointer: '/containers/0' },
    });
    expect(manifest.bindings).toEqual([
      {
        from: 'cloudflare:worker:openbot',
        to: 'cloudflare:container:openbot-openbot',
        binding: 'OPENBOT',
        source: {
          tool: 'wrangler',
          file: 'deploy/cloudflare/wrangler.jsonc',
          pointer: '/durable_objects/bindings/0',
        },
      },
    ]);
    // Same-named Worker and Container stay distinct containers in the sketch.
    const { nodes, edges } = infraToC4(manifest);
    expect(nodes.map((n) => [n.id, n.containerKind, n.technology])).toEqual([
      ['container:openbot', 'application', 'Cloudflare Worker'],
      ['container:openbot-container', 'application', 'Cloudflare Container'],
    ]);
    expect(edges.map((e) => e.label)).toEqual(['env.OPENBOT']);
  });

  test('a named container keeps its name; a Durable Object of another Worker is not its path', () => {
    const manifest = extractWranglerManifest(
      {
        name: 'web',
        containers: [{ name: 'runner', class_name: 'Runner' }],
        durable_objects: { bindings: [{ name: 'RUNNER', class_name: 'Runner', script_name: 'other' }] },
      },
      { file: 'wrangler.jsonc' },
    );
    expect(manifest.resources.map((r) => r.key)).toEqual([
      'cloudflare:worker:web',
      'cloudflare:container:runner',
    ]);
    expect(manifest.bindings).toEqual([]);
  });

  test('a config with no Worker name declares nothing', () => {
    expect(extractWranglerManifest('{}', { file: 'wrangler.jsonc' })).toEqual({
      resources: [],
      bindings: [],
    });
  });
});

// Hand-written to the Cloudflare provider v5 schema; not captured from a real
// `terraform show -json` run.
const TF_STATE = {
  format_version: '1.0',
  values: {
    root_module: {
      resources: [
        {
          address: 'cloudflare_workers_script.topic_share',
          mode: 'managed',
          type: 'cloudflare_workers_script',
          name: 'topic_share',
          values: {
            id: 'topic-share',
            script_name: 'topic-share',
            content: 'SECRET_SOURCE',
            bindings: [
              { type: 'r2_bucket', name: 'TOPIC_BLOBS', bucket_name: 'topic-share' },
              { type: 'd1', name: 'SHARE_INDEX', id: '62f4ec1e-1371-468d-9d13-eef5015c44ea' },
              { type: 'secret_text', name: 'TOKEN', text: 'SECRET_VALUE' },
            ],
          },
        },
        { address: 'data.cloudflare_zone.z', mode: 'data', type: 'cloudflare_zone', values: {} },
      ],
      child_modules: [
        {
          address: 'module.storage',
          resources: [
            {
              address: 'module.storage.cloudflare_r2_bucket.blobs',
              mode: 'managed',
              type: 'cloudflare_r2_bucket',
              values: { id: 'topic-share', name: 'topic-share' },
            },
            {
              address: 'module.storage.cloudflare_d1_database.index',
              mode: 'managed',
              type: 'cloudflare_d1_database',
              values: { id: '62f4ec1e-1371-468d-9d13-eef5015c44ea', name: 'topic-share' },
            },
          ],
        },
      ],
    },
  },
};

describe('extractTerraformManifest', () => {
  test('yields the same keys and bindings as the equivalent wrangler config', () => {
    const tf = extractTerraformManifest(TF_STATE, { file: 'infra' });
    const wrangler = extractWranglerManifest(TOPIC_SHARE, { file: 'wrangler.jsonc' });
    expect(tf.resources.map((r) => r.key).sort()).toEqual(
      wrangler.resources.map((r) => r.key).sort(),
    );
    // The D1 binding names the database by id; it resolves to the name-based key.
    expect(tf.bindings.map((b) => [b.to, b.binding])).toEqual(
      wrangler.bindings.map((b) => [b.to, b.binding]),
    );
    expect(tf.resources.find((r) => r.resourceType === 'r2_bucket')!.source).toEqual({
      tool: 'terraform',
      file: 'infra',
      pointer: 'module.storage.cloudflare_r2_bucket.blobs',
    });
  });

  test('copies no secret-bearing attribute out of state', () => {
    const text = JSON.stringify([
      extractTerraformManifest(TF_STATE, { file: 'infra' }),
      terraformStateObservations(TF_STATE, { file: 'infra', observedAt: '2026-11-29T00:00:00.000Z' }),
    ]);
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('TOKEN');
  });

  test('reads a plan, which declares but observes nothing', () => {
    const plan = { planned_values: TF_STATE.values };
    expect(extractTerraformManifest(plan, { file: 'infra' }).resources).toHaveLength(3);
    expect(
      terraformStateObservations(plan, { file: 'infra', observedAt: '2026-11-29T00:00:00.000Z' }),
    ).toEqual([]);
  });

  test('split worker + version: bindings come from the version, live URL only when enabled', () => {
    const state = (enabled: boolean) => ({
      values: {
        root_module: {
          resources: [
            {
              address: 'cloudflare_worker.api',
              mode: 'managed',
              type: 'cloudflare_worker',
              values: {
                id: 'wid-1',
                name: 'api',
                subdomain: { enabled, url: 'https://api.acme.workers.dev' },
              },
            },
            {
              address: 'cloudflare_worker_version.api',
              mode: 'managed',
              type: 'cloudflare_worker_version',
              values: {
                worker_id: 'wid-1',
                bindings: [{ type: 'kv_namespace', name: 'CACHE', namespace_id: 'ns-1' }],
              },
            },
          ],
        },
      },
    });
    const options = { file: 'infra', observedAt: '2026-11-29T00:00:00.000Z' };
    expect(extractTerraformManifest(state(true), options).bindings[0]).toMatchObject({
      from: 'cloudflare:worker:api',
      to: 'cloudflare:kv_namespace:ns-1',
      binding: 'CACHE',
    });
    expect(terraformStateObservations(state(true), options)).toEqual([
      {
        resourceKey: 'cloudflare:worker:api',
        status: 'deployed',
        resourceId: 'wid-1',
        liveUrls: ['https://api.acme.workers.dev'],
        observedAt: options.observedAt,
        source: 'terraform-state',
      },
    ]);
    expect(terraformStateObservations(state(false), options)[0]!.liveUrls).toBeUndefined();
  });
});

describe('infraToC4', () => {
  test('one proposed container per resource, one draft edge per binding', () => {
    const { nodes, edges } = infraToC4(
      mergeInfraManifests([
        extractWranglerManifest(DEV_FEED, { file: 'wrangler.jsonc' }),
        extractWranglerManifest(TOPIC_SHARE, { file: 'wrangler.jsonc' }),
      ]),
    );
    expect(nodes.map((n) => [n.id, n.containerKind, n.technology])).toEqual([
      ['container:dev-feed', 'application', 'Cloudflare Worker'],
      ['container:cache-kv', 'data-store', 'Cloudflare KV'],
      ['container:topic-share', 'application', 'Cloudflare Worker'],
      ['container:topic-share-r2', 'data-store', 'Cloudflare R2'],
      ['container:topic-share-d1', 'data-store', 'Cloudflare D1'],
    ]);
    expect(nodes.every((n) => n.state === 'proposed')).toBe(true);
    expect(nodes[0]!.deployment).toMatchObject({
      resourceKey: 'cloudflare:worker:dev-feed',
      provider: 'cloudflare',
    });
    expect(edges.map((e) => [e.source, e.target, e.label])).toEqual([
      ['container:dev-feed', 'container:cache-kv', 'env.CACHE'],
      ['container:topic-share', 'container:topic-share-r2', 'env.TOPIC_BLOBS'],
      ['container:topic-share', 'container:topic-share-d1', 'env.SHARE_INDEX'],
    ]);
  });

  test('drops a binding whose target no manifest declares', () => {
    const { edges } = infraToC4(
      extractWranglerManifest(
        { name: 'web', services: [{ binding: 'API', service: 'api' }] },
        { file: 'wrangler.jsonc' },
      ),
    );
    expect(edges).toEqual([]);
  });

  test('merging two tools declaring one resource keeps a single container', () => {
    const merged = mergeInfraManifests([
      extractWranglerManifest(TOPIC_SHARE, { file: 'wrangler.jsonc' }),
      extractTerraformManifest(TF_STATE, { file: 'infra' }),
    ]);
    expect(merged.resources).toHaveLength(3);
    expect(merged.bindings).toHaveLength(2);
    expect(merged.resources.every((r) => r.source.tool === 'wrangler')).toBe(true);
  });
});
