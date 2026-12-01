/**
 * Topic command — open a topic in the running desktop app, or share one as a
 * browser link.
 *
 * Topics are created and browsed from the desktop app (backed by the local
 * Principal MCP bridge). `open` routes an id to that running app; `share` and
 * `unshare` read the local topic store directly and talk to the topic-share
 * service.
 */

import { Command } from 'commander';
import { TopicStore } from '@principal-ai/subsystems-core/node';
import { handoffTopicToBridge } from '../lib/bridge-ipc.js';
import {
  TOPIC_SHARE_NEEDS_GITHUB,
  fetchSharedTopic,
  listSharedTopics,
  loadTopicShareConfig,
  shareTopic,
  shareTopicReferences,
  toPortableModel,
  topicDocumentReferences,
  topicShareComingSoon,
  unshareTopic,
  type TopicReferenceOutcome,
  type TopicShareResult,
} from '../lib/topic-share.js';
import { getSubsystemModel } from '../lib/subsystem-model-store.js';
import { loadLocalSketch } from './c4-sketch.js';

/** Extract a topic id from a bare id or a `…/topic/<id>` URL. */
function parseTopicId(input: string): string {
  const trimmed = input.trim();
  try {
    const url = new URL(trimmed);
    const match = url.pathname.match(/\/topic\/([^/]+)\/?$/);
    if (match && match[1]) return match[1];
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length) return segments[segments.length - 1]!;
  } catch {
    // not a URL — fall through and treat input as a bare id
  }
  return trimmed;
}

async function openTopic(input: string): Promise<void> {
  const id = parseTopicId(input);
  if (!id) {
    process.stderr.write('Invalid topic id\n');
    process.exit(2);
  }

  if (await handoffTopicToBridge(id)) {
    process.stderr.write(`Topic opened in running desktop app: ${id}\n`);
    process.exit(0);
  }

  process.stderr.write(
    `Could not open topic ${id}: no running desktop app is serving it. ` +
      `Start the Principal desktop app and retry.\n`,
  );
  process.exit(1);
}

function expiryNote(expiresAt: string | null): string {
  if (!expiresAt) return 'It is kept indefinitely.';
  const days = Math.max(1, Math.round((Date.parse(expiresAt) - Date.now()) / 86_400_000));
  return `It expires in ${days} day${days === 1 ? '' : 's'}; share the topic again to renew it.`;
}

/** Print the outcome and exit. Only a successful share writes to stdout (the link). */
function reportShareResult(id: string, result: TopicShareResult): never {
  switch (result.status) {
    case 'shared':
      process.stdout.write(`${result.url}\n`);
      process.stderr.write(
        `Shared topic ${id}. ${expiryNote(result.expiresAt)}\n` +
          (result.org
            ? `It is private to members of ${result.org}: they can read it with \`topic shared ${id}\`. The link does not open in a browser.\n`
            : 'Anyone with the link can read it.\n'),
      );
      process.exit(0);
    case 'fetched': {
      const { topic } = result;
      const by = result.publishedBy ? ` by @${result.publishedBy}` : '';
      const where = result.org ? `private to ${result.org}` : 'public';
      process.stderr.write(`Shared${by}, ${where}. ${expiryNote(result.expiresAt)}\n`);
      process.stdout.write(`# ${topic.title}\n\n${topic.description ?? ''}\n`);
      process.exit(0);
    }
    case 'fetched-document':
      // Models and sketches only; never produced by topic calls.
      process.exit(1);
    case 'listed':
      if (result.topics.length === 0) {
        process.stderr.write(
          result.orgs.length
            ? `No topics are shared with ${result.orgs.join(', ')} right now.\n`
            : 'No organizations were found for your GitHub login, so there is nothing shared to list.\n',
        );
      }
      for (const topic of result.topics) {
        const by = topic.publishedBy ? `@${topic.publishedBy}` : 'unknown';
        process.stdout.write(`${topic.id}\t${topic.org}\t${by}\t${topic.title}\n`);
      }
      process.exit(0);
    case 'unshared':
      process.stderr.write(`Removed the shared link for topic ${id}. The local topic is unchanged.\n`);
      process.exit(0);
    case 'no-github-login':
      process.stderr.write(`${TOPIC_SHARE_NEEDS_GITHUB}\n`);
      process.exit(1);
    case 'not-allowed':
      process.stderr.write(`${topicShareComingSoon(result.login)}\n`);
      process.exit(1);
    case 'not-found':
      process.stderr.write(
        `No topic ${id} was found. If it was shared privately, it may have expired or belong to an organization your GitHub login is not in.\n`,
      );
      process.exit(1);
    case 'rejected':
      process.stderr.write(
`Could not complete the request: ${result.message}\n`,
      );
      process.exit(1);
    case 'unreachable':
      process.stderr.write(`Could not reach the topic-share service: ${result.message}\n`);
      process.exit(1);
  }
}

const REFERENCE_NOUN = { model: 'Model', sketch: 'Sketch' } as const;

/** One line per referenced model or sketch, saying whether the topic's readers can open it. */
function describeReference(ref: TopicReferenceOutcome, topicOrg: string | null): string {
  const label = `${REFERENCE_NOUN[ref.kind]} ${ref.id}`;
  const visibility = ref.org ? `private to ${ref.org}` : 'public';
  // A public topic whose reference is private (or private to another org) leaves some readers without it.
  const narrower = ref.org && ref.org !== topicOrg ? '; not every reader of this topic can open it' : '';
  switch (ref.outcome) {
    case 'shared':
      return `  ${label}: shared, ${visibility}.`;
    case 'renewed':
      return `  ${label}: was already shared, renewed and kept ${visibility}${narrower}.`;
    case 'already-shared':
      return `  ${label}: already shared (${visibility}), left as it is${narrower}.`;
    case 'missing':
      return `  ${label}: not found on this computer, so it was not shared. Readers will see it as unavailable.`;
    case 'failed':
      return `  ${label}: could not be shared: ${ref.message ?? 'unknown error'}`;
  }
}

async function loadLocalReference(kind: 'model' | 'sketch', id: string): Promise<Record<string, unknown> | null> {
  if (kind === 'sketch') return loadLocalSketch(id);
  const stored = await getSubsystemModel(id);
  return stored ? toPortableModel(stored as unknown as Record<string, unknown>) : null;
}

async function shareTopicCommand(
  input: string,
  options: { org?: string; public?: boolean; references?: boolean },
): Promise<void> {
  if (options.org && options.public) {
    process.stderr.write('Use either --org or --public, not both.\n');
    process.exit(2);
  }
  const id = parseTopicId(input);
  if (!id) {
    process.stderr.write('Invalid topic id\n');
    process.exit(2);
  }
  const config = await loadTopicShareConfig();
  const store = new TopicStore();
  const org = options.public ? null : options.org;
  const result = await shareTopic(id, { config, getTopic: (topicId) => store.getTopic(topicId) }, { org });

  // The topic is shared first so its references can follow the visibility it ended up with.
  const local = result.status === 'shared' ? await store.getTopic(id) : null;
  if (result.status === 'shared' && local) {
    const count = topicDocumentReferences(local).length;
    if (count && options.references === false) {
      process.stderr.write(
        `Skipped ${count} referenced model${count === 1 ? '' : 's'} or sketch${count === 1 ? '' : 'es'} (--no-references). Readers can open only those already shared.\n`,
      );
    } else if (count) {
      const outcomes = await shareTopicReferences(local, result.org, { config, loadLocal: loadLocalReference });
      process.stderr.write(`Referenced models and sketches:\n${outcomes.map((ref) => describeReference(ref, result.org)).join('\n')}\n`);
    }
    if ((local.references ?? []).some((ref) => ref.kind === 'topic')) {
      process.stderr.write('Related topics are not shared along; share each one separately.\n');
    }
  }
  reportShareResult(id, result);
}

async function unshareTopicCommand(input: string): Promise<void> {
  const id = parseTopicId(input);
  if (!id) {
    process.stderr.write('Invalid topic id\n');
    process.exit(2);
  }
  reportShareResult(id, await unshareTopic(id, { config: await loadTopicShareConfig() }));
}

export function createTopicCommand(): Command {
  const command = new Command('topic');

  command.description('Open a topic in the desktop app, or share one as a browser link');

  command
    .command('open')
    .description('Open a topic in the running desktop app')
    .argument('<id-or-url>', 'Topic id or URL')
    .action(async (input: string) => {
      await openTopic(input);
    });

  command
    .command('share')
    .description('Share a local topic as a browser link that expires after a week (private testing: needs a listed GitHub login)')
    .argument('<id-or-url>', 'Topic id or URL')
    .option('--org <org>', 'Make it private to active members of this GitHub organization')
    .option('--public', 'Make a topic that was private to an organization public again')
    .option('--no-references', 'Do not also share the subsystem models and C4 sketches the topic references')
    .action(async (input: string, options: { org?: string; public?: boolean; references?: boolean }) => {
      await shareTopicCommand(input, options);
    });

  command
    .command('shared')
    .description(
      'List the private topics shared with your GitHub organizations (id, org, sharer, title), or print one shared topic as Markdown',
    )
    .argument('[id-or-url]', 'Shared topic to print; omit to list')
    .option('--org <org>', 'When listing, only this organization')
    .action(async (input: string | undefined, options: { org?: string }) => {
      const config = await loadTopicShareConfig();
      if (input) {
        const id = parseTopicId(input);
        reportShareResult(id, await fetchSharedTopic(id, { config }));
      }
      reportShareResult('', await listSharedTopics({ config }, options.org));
    });

  command
    .command('unshare')
    .description('Remove a shared topic link; the local topic is unchanged')
    .argument('<id-or-url>', 'Topic id or URL')
    .action(async (input: string) => {
      await unshareTopicCommand(input);
    });

  return command;
}
