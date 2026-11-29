import { describe, expect, test } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DraftTopic } from '@principal-ai/subsystems-core';
import {
  DEFAULT_TOPIC_SHARE_URL,
  loadTopicShareConfig,
  shareTopic,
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
const config: TopicShareConfig = { url: 'https://share.example', apiKey: 'k' };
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
  test('has no key and the default URL on an unconfigured machine', async () => {
    const cfg = await loadTopicShareConfig({}, join(tmpdir(), 'does-not-exist.json'));
    expect(cfg).toEqual({ url: DEFAULT_TOPIC_SHARE_URL, apiKey: null });
  });

  test('reads the config file and lets the environment override it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'topic-share-'));
    const path = join(dir, 'topic-share.json');
    await writeFile(path, JSON.stringify({ url: 'https://file.example/', apiKey: 'file-key' }));
    expect(await loadTopicShareConfig({}, path)).toEqual({ url: 'https://file.example', apiKey: 'file-key' });
    expect(await loadTopicShareConfig({ TOPIC_SHARE_API_KEY: 'env-key', TOPIC_SHARE_URL: 'https://env.example' }, path)).toEqual({
      url: 'https://env.example',
      apiKey: 'env-key',
    });
  });

  test('ignores a malformed config file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'topic-share-'));
    const path = join(dir, 'topic-share.json');
    await writeFile(path, 'not json');
    expect((await loadTopicShareConfig({}, path)).apiKey).toBeNull();
  });
});

describe('shareTopic', () => {
  test('uploads nothing without a key', async () => {
    const { impl, calls } = fakeFetch(201, {});
    const result = await shareTopic(topic.id, { config: { ...config, apiKey: null }, getTopic, fetch: impl });
    expect(result).toEqual({ status: 'not-configured' });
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
    });
    expect(calls[0]!.url).toBe('https://share.example/api/topics/topic-1-abc');
    expect(calls[0]!.init.method).toBe('PUT');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer k');
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.topic).not.toHaveProperty('subsystemModels');
    expect(body.topic).not.toHaveProperty('references');
    expect(body.topic.assets).toEqual([{ id: 'hash-a', mime: 'image/png' }]);
    expect(body.uploads).toEqual([{ id: 'hash-a', mime: 'image/png', data: 'AAAA' }]);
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
