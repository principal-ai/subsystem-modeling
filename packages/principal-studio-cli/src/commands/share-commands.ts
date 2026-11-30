/**
 * `share` / `shared` / `unshare` subcommands for one-document artifacts
 * (subsystem models, C4 sketches), backed by the topic-share service.
 *
 * Same rules as `topic share`: publishing needs a listed GitHub login, links
 * expire a week after the last share, and `--org` makes one readable only by
 * that GitHub organization's members.
 */

import type { Command } from 'commander';
import {
  TOPIC_SHARE_NEEDS_GITHUB,
  fetchSharedDocument,
  listSharedDocuments,
  loadTopicShareConfig,
  shareDocument,
  topicShareComingSoon,
  unshareDocument,
  type SharedDocumentKind,
  type TopicShareResult,
} from '../lib/topic-share.js';

export interface ShareCommandSpec {
  kind: SharedDocumentKind;
  /** How to name it in messages, e.g. "subsystem model". */
  noun: string;
  /** Example id for help text, e.g. "sg-…". */
  idHint: string;
  /** Load the local document to upload, already reduced to portable fields; null if unknown. */
  loadLocal: (id: string) => Promise<Record<string, unknown> | null>;
}

function expiryNote(expiresAt: string | null, noun: string): string {
  if (!expiresAt) return 'It is kept indefinitely.';
  const days = Math.max(1, Math.round((Date.parse(expiresAt) - Date.now()) / 86_400_000));
  return `It expires in ${days} day${days === 1 ? '' : 's'}; share the ${noun} again to renew it.`;
}

function report(spec: ShareCommandSpec, id: string, result: TopicShareResult): never {
  const { noun } = spec;
  switch (result.status) {
    case 'shared':
      process.stdout.write(`${result.url}\n`);
      process.stderr.write(
        `Shared ${noun} ${id}. ${expiryNote(result.expiresAt, noun)}\n` +
          (result.org
            ? `It is private to members of ${result.org}: they can open it in the Principal app or print it with \`shared ${id}\`. The link does not open in a browser.\n`
            : 'Anyone with the link can read it.\n'),
      );
      process.exit(0);
    case 'unshared':
      process.stderr.write(`Removed the shared link for ${noun} ${id}. The local ${noun} is unchanged.\n`);
      process.exit(0);
    case 'fetched-document':
      process.stderr.write(
        `Shared${result.publishedBy ? ` by @${result.publishedBy}` : ''}, ${
          result.org ? `private to ${result.org}` : 'public'
        }. ${expiryNote(result.expiresAt, noun)}\n`,
      );
      process.stdout.write(`${JSON.stringify(result.document, null, 2)}\n`);
      process.exit(0);
    case 'listed':
      if (result.topics.length === 0) {
        process.stderr.write(
          result.orgs.length
            ? `No ${noun}s are shared with ${result.orgs.join(', ')} right now.\n`
            : 'No organizations were found for your GitHub login, so there is nothing shared to list.\n',
        );
      }
      for (const item of result.topics) {
        const by = item.publishedBy ? `@${item.publishedBy}` : 'unknown';
        process.stdout.write(`${item.id}\t${item.org}\t${by}\t${item.title}\n`);
      }
      process.exit(0);
    case 'no-github-login':
      process.stderr.write(`${TOPIC_SHARE_NEEDS_GITHUB}\n`);
      process.exit(1);
    case 'not-allowed':
      process.stderr.write(`${topicShareComingSoon(result.login)}\n`);
      process.exit(1);
    case 'not-found':
      process.stderr.write(
        `No ${noun} ${id} was found. If it was shared privately, it may have expired or belong to an organization your GitHub login is not in.\n`,
      );
      process.exit(1);
    case 'rejected':
      process.stderr.write(`Could not complete the request: ${result.message}\n`);
      process.exit(1);
    case 'unreachable':
      process.stderr.write(`Could not reach the sharing service: ${result.message}\n`);
      process.exit(1);
    case 'fetched':
      // Topics only; never produced by document calls.
      process.exit(1);
  }
}

/** Add `share`, `shared` and `unshare` to a command group. */
export function addShareCommands(command: Command, spec: ShareCommandSpec): void {
  const { kind, noun, idHint } = spec;

  command
    .command('share')
    .description(`Share a local ${noun} as a link that expires after a week (private testing: needs a listed GitHub login)`)
    .argument('<id>', `${noun} id (${idHint})`)
    .option('--org <org>', 'Make it private to active members of this GitHub organization')
    .option('--public', `Make a ${noun} that was private to an organization public again`)
    .action(async (id: string, options: { org?: string; public?: boolean }) => {
      if (options.org && options.public) {
        process.stderr.write('Use either --org or --public, not both.\n');
        process.exit(2);
      }
      const config = await loadTopicShareConfig();
      // Without a GitHub login nothing is read or sent.
      const local = config.githubToken ? await spec.loadLocal(id.trim()) : null;
      const org = options.public ? null : options.org;
      report(spec, id, await shareDocument(kind, id.trim(), local, { config }, { org }));
    });

  command
    .command('shared')
    .description(`List the private ${noun}s shared with your GitHub organizations (id, org, sharer, title), or print one as JSON`)
    .argument('[id]', `Shared ${noun} to print; omit to list`)
    .option('--org <org>', 'When listing, only this organization')
    .action(async (id: string | undefined, options: { org?: string }) => {
      const config = await loadTopicShareConfig();
      if (id) report(spec, id, await fetchSharedDocument(kind, id.trim(), { config }));
      report(spec, '', await listSharedDocuments(kind, { config }, options.org));
    });

  command
    .command('unshare')
    .description(`Remove a shared ${noun} link; the local ${noun} is unchanged`)
    .argument('<id>', `${noun} id (${idHint})`)
    .action(async (id: string) => {
      report(spec, id, await unshareDocument(kind, id.trim(), { config: await loadTopicShareConfig() }));
    });
}
