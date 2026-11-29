/**
 * Portable projection of a topic for sharing outside the machine that authored
 * it. Browser-safe (no `node:*`).
 *
 * A {@link DraftTopic} carries fields that only mean something locally: store
 * ids of subsystem models, references to sketches/drawings/topics on disk, and
 * inline image bytes. {@link toSharedTopic} drops the local-only fields and
 * splits image bytes out so a host can upload each one separately.
 */

import type { DraftTopic, TopicAsset, TopicCreator } from './topic-types';

/** An image a shared topic refers to. Bytes travel separately, keyed by `id`. */
export interface SharedTopicAsset {
  /** Content hash; the `asset://<id>` target in the description. */
  id: string;
  /** MIME type, e.g. "image/png". */
  mime: string;
  /** Resolvable URL, when the bytes already live somewhere public. */
  url?: string;
  /** Markdown alt text. */
  alt?: string;
}

/**
 * A topic as it leaves the authoring machine. No local store ids and no inline
 * bytes; `description` is unchanged, so `asset://<id>` links still resolve
 * against `assets`.
 */
export interface SharedTopic {
  id: string;
  title: string;
  description?: string;
  /** Repositories as PURL strings. */
  repos?: string[];
  /** ISO 8601. */
  createdAt: string;
  /** ISO 8601. */
  updatedAt: string;
  createdBy?: TopicCreator;
  assets?: SharedTopicAsset[];
}

export interface SharedTopicProjection {
  topic: SharedTopic;
  /** Assets whose bytes must be uploaded alongside the topic (those with `data`). */
  uploads: Array<{ id: string; mime: string; data: string }>;
}

/**
 * Project a local topic into its shared form.
 *
 * Dropped: `subsystemModels` and `references` (local store ids), each asset's
 * `source` (local Storybook origin) and inline `data`. Assets with neither
 * `data` nor `url` cannot be resolved by a reader and are omitted.
 */
export function toSharedTopic(topic: DraftTopic): SharedTopicProjection {
  const assets: SharedTopicAsset[] = [];
  const uploads: SharedTopicProjection['uploads'] = [];
  const seen = new Set<string>();

  for (const asset of topic.assets ?? []) {
    if (seen.has(asset.id) || !isResolvable(asset)) continue;
    seen.add(asset.id);
    assets.push({
      id: asset.id,
      mime: asset.mime,
      ...(asset.url ? { url: asset.url } : {}),
      ...(asset.alt ? { alt: asset.alt } : {}),
    });
    if (asset.data) uploads.push({ id: asset.id, mime: asset.mime, data: asset.data });
  }

  return {
    topic: {
      id: topic.id,
      title: topic.title,
      ...(topic.description !== undefined ? { description: topic.description } : {}),
      ...(topic.repos?.length ? { repos: [...topic.repos] } : {}),
      createdAt: topic.createdAt,
      updatedAt: topic.updatedAt,
      ...(topic.createdBy ? { createdBy: { ...topic.createdBy } } : {}),
      ...(assets.length ? { assets } : {}),
    },
    uploads,
  };
}

function isResolvable(asset: TopicAsset): boolean {
  return Boolean(asset.data || asset.url);
}
