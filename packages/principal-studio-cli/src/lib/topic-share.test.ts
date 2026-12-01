import { describe, expect, test } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DraftTopic } from '@principal-ai/subsystems-core';
import {
  DEFAULT_TOPIC_SHARE_URL,
  fetchSharedDocument,
  fetchSharedTopic,
  listSharedDocuments,
  listSharedTopics,
  loadTopicShareConfig,
  shareDocument,
  shareTopic,
  shareTopicReferences,
  toPortableModel,
  topicDocumentReferences,
  unshareDocument,
  unshareTopic,
  type TopicShareConfig,
} from './topic-share';

const topic: DraftTopic = {
  id: 'topic-1-abc',
  title: 'Sharing',
  description: '![shot](asset://hash-a)',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-02T00:00:00.000Z',
  assets: [{ id: 'hash-a', mime: 'image/png', data: 'AAAA' }],
  subsystemModels: [{ modelId: 'sg-local' }],
  references: [{ kind: 'topic', topicId: 'topic-2' }],
};
const config: TopicShareConfig = { url: 'https://share.example', githubToken: 'k' };
const getTopic = async (id: string) => (id === topic.id ? topic : null);

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { impl, calls };
}

describe('loadTopicShareConfig', () => {
  const noGh = () => null;

  test('has no token and the default URL on a computer without a GitHub login', async () => {
    const cfg = await loadTopicShareConfig({}, join(tmpdir(), 'does-not-exist.json'), noGh);
    expect(cfg).toEqual({ url: DEFAULT_TOPIC_SHARE_URL, githubToken: null });
  });

  test('prefers GH_TOKEN, then GITHUB_TOKEN, then gh', async () => {
    const missing = join(tmpdir(), 'does-not-exist.json');
    const gh = () => 'from-gh';
    expect((await loadTopicShareConfig({ GH_TOKEN: 'a', GITHUB_TOKEN: 'b' }, missing, gh)).githubToken).toBe('a');
    expect((await loadTopicShareConfig({ GITHUB_TOKEN: 'b' }, missing, gh)).githubToken).toBe('b');
    expect((await loadTopicShareConfig({}, missing, gh)).githubToken).toBe('from-gh');
  });

  test('reads the URL from the config file and lets the environment override it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'topic-share-'));
    const path = join(dir, 'topic-share.json');
    await writeFile(path, JSON.stringify({ url: 'https://file.example/' }));
    expect((await loadTopicShareConfig({}, path, noGh)).url).toBe('https://file.example');
    expect((await loadTopicShareConfig({ TOPIC_SHARE_URL: 'https://env.example' }, path, noGh)).url).toBe('https://env.example');
  });

  test('ignores a malformed config file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'topic-share-'));
    const path = join(dir, 'topic-share.json');
    await writeFile(path, 'not json');
    expect((await loadTopicShareConfig({}, path, noGh)).url).toBe(DEFAULT_TOPIC_SHARE_URL);
  });
});

describe('shareTopic', () => {
  test('uploads nothing without a GitHub login', async () => {
    const { impl, calls } = fakeFetch(201, {});
    const result = await shareTopic(topic.id, { config: { ...config, githubToken: null }, getTopic, fetch: impl });
    expect(result).toEqual({ status: 'no-github-login' });
    expect(calls).toHaveLength(0);
  });

  test('reports an account that is not on the publisher list', async () => {
    const { impl } = fakeFetch(403, { ok: false, error: 'private testing', notAllowed: true, login: 'octocat' });
    expect(await shareTopic(topic.id, { config, getTopic, fetch: impl })).toEqual({ status: 'not-allowed', login: 'octocat' });
  });

  test('never sends the token over plain HTTP to another host', async () => {
    const { impl, calls } = fakeFetch(201, {});
    const result = await shareTopic(topic.id, { config: { ...config, url: 'http://share.example' }, getTopic, fetch: impl });
    expect(result.status).toBe('unreachable');
    expect(calls).toHaveLength(0);
  });

  test('reports a topic that is not in the local store', async () => {
    const { impl, calls } = fakeFetch(201, {});
    expect(await shareTopic('topic-missing', { config, getTopic, fetch: impl })).toEqual({ status: 'not-found' });
    expect(calls).toHaveLength(0);
  });

  test('sends the portable topic with the key and returns the link', async () => {
    const { impl, calls } = fakeFetch(201, {
      ok: true,
      url: 'https://share.example/t/topic-1-abc',
      revision: 'r1',
      expiresAt: '2026-12-06T00:00:00.000Z',
    });
    const result = await shareTopic(topic.id, { config, getTopic, fetch: impl });
    expect(result).toEqual({
      status: 'shared',
      url: 'https://share.example/t/topic-1-abc',
      revision: 'r1',
      expiresAt: '2026-12-06T00:00:00.000Z',
      org: null,
    });
    expect(calls[0]!.url).toBe('https://share.example/api/topics/topic-1-abc');
    expect(calls[0]!.init.method).toBe('PUT');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer k');
    const body = JSON.parse(calls[0]!.init.body as string);
    // References travel as ids; the reader looks them up on the service.
    expect(body.topic.subsystemModels).toEqual([{ modelId: 'sg-local' }]);
    expect(body.topic.references).toEqual([{ kind: 'topic', topicId: 'topic-2' }]);
    expect(body.topic.assets).toEqual([{ id: 'hash-a', mime: 'image/png' }]);
    expect(body.uploads).toEqual([{ id: 'hash-a', mime: 'image/png', data: 'AAAA' }]);
    expect(body).not.toHaveProperty('org');
  });

  test('sends the org only when asked, and null to make a topic public', async () => {
    const answer = { ok: true, url: 'https://share.example/t/topic-1-abc', revision: 'r1', expiresAt: null, org: 'acme' };
    const priv = fakeFetch(200, answer);
    const result = await shareTopic(topic.id, { config, getTopic, fetch: priv.impl }, { org: 'acme' });
    expect(JSON.parse(priv.calls[0]!.init.body as string).org).toBe('acme');
    expect(result).toMatchObject({ status: 'shared', org: 'acme' });

    const pub = fakeFetch(200, { ...answer, org: null });
    await shareTopic(topic.id, { config, getTopic, fetch: pub.impl }, { org: null });
    expect(JSON.parse(pub.calls[0]!.init.body as string).org).toBeNull();
  });

  test('passes on the service’s reason when it refuses', async () => {
    const { impl } = fakeFetch(402, { ok: false, error: 'Daily publish limit reached (200). Try again tomorrow.' });
    expect(await shareTopic(topic.id, { config, getTopic, fetch: impl })).toEqual({
      status: 'rejected',
      httpStatus: 402,
      message: 'Daily publish limit reached (200). Try again tomorrow.',
    });
  });

  test('reports an unreachable service', async () => {
    const impl = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as unknown as typeof fetch;
    expect(await shareTopic(topic.id, { config, getTopic, fetch: impl })).toEqual({
      status: 'unreachable',
      message: 'connect ECONNREFUSED',
    });
  });
});

describe('unshareTopic', () => {
  test('deletes the link', async () => {
    const { impl, calls } = fakeFetch(200, { ok: true });
    expect(await unshareTopic(topic.id, { config, fetch: impl })).toEqual({ status: 'unshared' });
    expect(calls[0]!.init.method).toBe('DELETE');
  });

  test('reports a topic that was never shared', async () => {
    const { impl } = fakeFetch(404, { ok: false, error: 'No shared topic here.' });
    expect(await unshareTopic(topic.id, { config, fetch: impl })).toEqual({ status: 'not-found' });
  });
});

describe('listSharedTopics', () => {
  const listing = { id: 't1', title: 'One', org: 'acme', publishedBy: 'octocat', updatedAt: 'u', expiresAt: null };

  test('lists nothing without a GitHub login', async () => {
    const { impl, calls } = fakeFetch(200, {});
    expect(await listSharedTopics({ config: { ...config, githubToken: null }, fetch: impl })).toEqual({ status: 'no-github-login' });
    expect(calls).toHaveLength(0);
  });

  test('returns the topics shared with the caller\u2019s organizations', async () => {
    const { impl, calls } = fakeFetch(200, { ok: true, orgs: ['acme'], topics: [listing] });
    expect(await listSharedTopics({ config, fetch: impl })).toEqual({ status: 'listed', orgs: ['acme'], topics: [listing] });
    expect(calls[0]!.url).toBe('https://share.example/api/topics');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer k');
  });

  test('narrows to one organization', async () => {
    const { impl, calls } = fakeFetch(200, { ok: true, orgs: ['acme'], topics: [] });
    await listSharedTopics({ config, fetch: impl }, 'acme');
    expect(calls[0]!.url).toBe('https://share.example/api/topics?org=acme');
  });
});

describe('fetchSharedTopic', () => {
  const shared = { id: 't1', title: 'One', description: 'Body', createdAt: 'c', updatedAt: 'u' };

  test('reads a public topic without a GitHub login', async () => {
    const { impl, calls } = fakeFetch(200, { ok: true, topic: shared, org: null, publishedBy: 'octocat', expiresAt: null });
    const result = await fetchSharedTopic('t1', { config: { ...config, githubToken: null }, fetch: impl });
    expect(result).toEqual({ status: 'fetched', topic: shared, org: null, publishedBy: 'octocat', expiresAt: null });
    expect(calls[0]!.init.headers).not.toHaveProperty('authorization');
  });

  test('a private topic the caller cannot read looks missing', async () => {
    const { impl } = fakeFetch(404, { ok: false, error: 'No shared topic here.' });
    expect(await fetchSharedTopic('t1', { config, fetch: impl })).toEqual({ status: 'not-found' });
  });
});

describe('shared models and sketches', () => {
  const stored = {
    id: 'sg-1-abc',
    title: 'Model',
    components: [{ alias: 'a' }],
    trails: [],
    lastOpenedAt: 'x',
    gist: { id: 'g' },
    verification: {},
    createdAtCommits: {},
  };

  test('toPortableModel keeps only portable fields', () => {
    expect(toPortableModel(stored)).toEqual({ title: 'Model', components: [{ alias: 'a' }], trails: [] });
  });

  test('uploads a model under its own route and key', async () => {
    const { impl, calls } = fakeFetch(201, { ok: true, url: 'https://share.example/m/sg-1-abc', revision: 'r', expiresAt: null, org: 'acme' });
    const result = await shareDocument('model', 'sg-1-abc', toPortableModel(stored), { config, fetch: impl }, { org: 'acme' });
    expect(result).toMatchObject({ status: 'shared', url: 'https://share.example/m/sg-1-abc', org: 'acme' });
    expect(calls[0]!.url).toBe('https://share.example/api/models/sg-1-abc');
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.model.title).toBe('Model');
    expect(body.org).toBe('acme');
  });

  test('uploads nothing without a login or without a local document', async () => {
    const { impl, calls } = fakeFetch(201, {});
    expect(await shareDocument('sketch', 'c4s-1-a', {}, { config: { ...config, githubToken: null }, fetch: impl })).toEqual({ status: 'no-github-login' });
    expect(await shareDocument('sketch', 'c4s-1-a', null, { config, fetch: impl })).toEqual({ status: 'not-found' });
    expect(calls).toHaveLength(0);
  });

  test('lists sketches from the sketches route', async () => {
    const item = { id: 'c4s-1-a', title: 'S', org: 'acme', publishedBy: null, updatedAt: 'u', expiresAt: null };
    const { impl, calls } = fakeFetch(200, { ok: true, orgs: ['acme'], sketches: [item] });
    expect(await listSharedDocuments('sketch', { config, fetch: impl })).toEqual({ status: 'listed', orgs: ['acme'], topics: [item] });
    expect(calls[0]!.url).toBe('https://share.example/api/sketches');
  });

  test('reads and unshares a model', async () => {
    const read = fakeFetch(200, { ok: true, model: { title: 'Model' }, org: null, publishedBy: 'octocat', expiresAt: null });
    expect(await fetchSharedDocument('model', 'sg-1-abc', { config, fetch: read.impl })).toEqual({
      status: 'fetched-document',
      document: { title: 'Model' },
      org: null,
      publishedBy: 'octocat',
      expiresAt: null,
    });
    const gone = fakeFetch(200, { ok: true });
    expect(await unshareDocument('model', 'sg-1-abc', { config, fetch: gone.impl })).toEqual({ status: 'unshared' });
    expect(gone.calls[0]!.init.method).toBe('DELETE');
  });
});

describe('shareTopicReferences', () => {
  const withRefs: DraftTopic = {
    ...topic,
    subsystemModels: [{ modelId: 'sg-new' }, { modelId: 'sg-old' }, { modelId: 'sg-new' }],
    references: [
      { kind: 'c4-sketch', sketchId: 'c4s-gone' },
      { kind: 'drawing', drawingId: 'd1' },
      { kind: 'topic', topicId: 'topic-2' },
      { kind: 'c4-sketch', sketchId: 'c4s-theirs' },
    ],
  };

  /** A service holding `shared` (path -> org); PUT answers with the org it ends up with. */
  function service(shared: Record<string, string | null>, forbidden: string[] = []) {
    const puts: Array<{ path: string; body: Record<string, unknown> }> = [];
    const impl = (async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).replace('https://share.example', '');
      if (init?.method === 'GET') {
        return path in shared
          ? new Response(JSON.stringify({ ok: true, model: {}, sketch: {}, org: shared[path] }), { status: 200 })
          : new Response('{}', { status: 404 });
      }
      if (forbidden.includes(path)) {
        return new Response(JSON.stringify({ ok: false, error: 'This id was shared by someone else.' }), { status: 403 });
      }
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      puts.push({ path, body });
      const org = 'org' in body ? (body.org as string | null) : (shared[path] ?? null);
      return new Response(JSON.stringify({ ok: true, url: `u${path}`, revision: 'r', expiresAt: null, org }), { status: 200 });
    }) as typeof fetch;
    return { impl, puts };
  }

  const loadLocal = async (_kind: string, id: string) =>
    id === 'c4s-gone' ? null : { title: id, components: [] };

  test('lists each referenced model and sketch once, and no drawings or topics', () => {
    expect(topicDocumentReferences(withRefs)).toEqual([
      { kind: 'model', id: 'sg-new' },
      { kind: 'model', id: 'sg-old' },
      { kind: 'sketch', id: 'c4s-gone' },
      { kind: 'sketch', id: 'c4s-theirs' },
    ]);
  });

  test('new references take the topic visibility; existing ones keep their own', async () => {
    const { impl, puts } = service(
      { '/api/models/sg-old': null, '/api/sketches/c4s-theirs': 'acme' },
      ['/api/sketches/c4s-theirs'],
    );
    const outcomes = await shareTopicReferences(withRefs, 'acme', { config, fetch: impl, loadLocal });
    expect(outcomes).toEqual([
      { kind: 'model', id: 'sg-new', outcome: 'shared', org: 'acme' },
      { kind: 'model', id: 'sg-old', outcome: 'renewed', org: null },
      { kind: 'sketch', id: 'c4s-gone', outcome: 'missing' },
      { kind: 'sketch', id: 'c4s-theirs', outcome: 'already-shared', org: 'acme' },
    ]);
    // The new one is published private; the existing public one is republished without touching visibility.
    expect(puts.map((p) => [p.path, 'org' in p.body ? p.body.org : 'kept'])).toEqual([
      ['/api/models/sg-new', 'acme'],
      ['/api/models/sg-old', 'kept'],
    ]);
  });

  test('a public topic publishes new references as public', async () => {
    const { impl, puts } = service({});
    const outcomes = await shareTopicReferences(
      { ...topic, subsystemModels: [{ modelId: 'sg-new' }], references: [] },
      null,
      { config, fetch: impl, loadLocal },
    );
    expect(outcomes).toEqual([{ kind: 'model', id: 'sg-new', outcome: 'shared', org: null }]);
    expect(puts[0]?.body.org).toBeNull();
  });

  test('reports a refusal without stopping the rest', async () => {
    const { impl } = service({}, ['/api/models/sg-new']);
    const outcomes = await shareTopicReferences(
      { ...topic, subsystemModels: [{ modelId: 'sg-new' }, { modelId: 'sg-two' }], references: [] },
      null,
      { config, fetch: impl, loadLocal },
    );
    expect(outcomes.map((o) => o.outcome)).toEqual(['failed', 'shared']);
    expect(outcomes[0]?.message).toContain('someone else');
  });
});
