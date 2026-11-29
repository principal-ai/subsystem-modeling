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
  loadTopicShareConfig,
  shareTopic,
  topicShareComingSoon,
  unshareTopic,
  type TopicShareResult,
} from '../lib/topic-share.js';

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
      process.stderr.write(`Shared topic ${id}. ${expiryNote(result.expiresAt)}\n`);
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
      process.stderr.write(`No topic ${id} was found.\n`);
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

async function shareTopicCommand(input: string): Promise<void> {
  const id = parseTopicId(input);
  if (!id) {
    process.stderr.write('Invalid topic id\n');
    process.exit(2);
  }
  const config = await loadTopicShareConfig();
  const store = new TopicStore();
  reportShareResult(id, await shareTopic(id, { config, getTopic: (topicId) => store.getTopic(topicId) }));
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
    .action(async (input: string) => {
      await shareTopicCommand(input);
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
