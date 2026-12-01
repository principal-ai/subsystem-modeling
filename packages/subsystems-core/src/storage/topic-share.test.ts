import { describe, expect, test } from 'bun:test';
import { toSharedTopic } from './topic-share';
import type { DraftTopic } from './topic-types';

const base: DraftTopic = {
  id: 'topic-1-abc',
  title: 'Sharing',
  description: 'Brief with ![shot](asset://hash-a)',
  repos: ['pkg:github/principal-ai/subsystem-modeling'],
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-02T00:00:00.000Z',
  createdBy: { githubId: 1, githubLogin: 'octocat' },
};

describe('toSharedTopic', () => {
  test('keeps the portable fields unchanged', () => {
    const { topic, uploads } = toSharedTopic(base);
    expect(topic).toEqual(base);
    expect(uploads).toEqual([]);
  });

  test('keeps model, sketch and topic references by id and drops drawings', () => {
    const { topic } = toSharedTopic({
      ...base,
      subsystemModels: [{ modelId: 'sg-1', trailIds: ['wt-a'] }, { modelId: 'sg-2', trailIds: [] }],
      references: [
        { kind: 'c4-sketch', sketchId: 'c4s-1' },
        { kind: 'drawing', drawingId: 'd-1' },
        { kind: 'topic', topicId: 'topic-2' },
      ],
    });
    expect(topic.subsystemModels).toEqual([
      { modelId: 'sg-1', trailIds: ['wt-a'] },
      { modelId: 'sg-2' },
    ]);
    expect(topic.references).toEqual([
      { kind: 'c4-sketch', sketchId: 'c4s-1' },
      { kind: 'topic', topicId: 'topic-2' },
    ]);
  });

  test('omits empty reference lists', () => {
    const { topic } = toSharedTopic({
      ...base,
      subsystemModels: [],
      references: [{ kind: 'drawing', drawingId: 'd-1' }],
    });
    expect(topic).not.toHaveProperty('subsystemModels');
    expect(topic).not.toHaveProperty('references');
  });

  test('splits inline bytes into uploads and strips local asset origin', () => {
    const { topic, uploads } = toSharedTopic({
      ...base,
      assets: [
        {
          id: 'hash-a',
          mime: 'image/png',
          data: 'AAAA',
          alt: 'shot',
          source: { storyId: 's', storybookUrl: 'http://localhost:6006' },
        },
        { id: 'hash-b', mime: 'image/jpeg', url: 'https://example.com/b.jpg' },
      ],
    });
    expect(topic.assets).toEqual([
      { id: 'hash-a', mime: 'image/png', alt: 'shot' },
      { id: 'hash-b', mime: 'image/jpeg', url: 'https://example.com/b.jpg' },
    ]);
    expect(uploads).toEqual([{ id: 'hash-a', mime: 'image/png', data: 'AAAA' }]);
  });

  test('omits unresolvable and duplicate assets', () => {
    const { topic, uploads } = toSharedTopic({
      ...base,
      assets: [
        { id: 'hash-a', mime: 'image/png', data: 'AAAA' },
        { id: 'hash-a', mime: 'image/png', data: 'AAAA' },
        { id: 'hash-c', mime: 'image/png' },
      ],
    });
    expect(topic.assets).toEqual([{ id: 'hash-a', mime: 'image/png' }]);
    expect(uploads).toHaveLength(1);
  });

  test('does not alias the source arrays', () => {
    const { topic } = toSharedTopic(base);
    expect(topic.repos).not.toBe(base.repos);
    expect(topic.createdBy).not.toBe(base.createdBy);
  });
});
