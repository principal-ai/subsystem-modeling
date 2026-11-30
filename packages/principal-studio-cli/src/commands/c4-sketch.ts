/**
 * C4 sketch command — share an authored C4 sketch through the topic-share
 * service.
 *
 * Sketches are authored in Principal Studio and stored one file per sketch at
 * `~/.principal/c4-sketches/<id>.json`. The CLI reads that file directly, so
 * Studio does not need to be running.
 */

import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { addShareCommands } from './share-commands.js';

const SKETCH_ID = /^c4s-[a-z0-9]+-[a-z0-9]+$/;

function sketchesDir(): string {
  return (
    process.env.PRINCIPAL_C4_SKETCHES_HOME?.trim() ||
    join(homedir(), '.principal', 'c4-sketches')
  );
}

/** Read a stored sketch by id; null when the id is malformed or the file is missing or unreadable. */
export async function loadLocalSketch(
  id: string,
  dir: string = sketchesDir(),
): Promise<Record<string, unknown> | null> {
  if (!SKETCH_ID.test(id)) return null;
  try {
    const parsed: unknown = JSON.parse(await readFile(join(dir, `${id}.json`), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function createC4SketchCommand(): Command {
  const command = new Command('c4-sketch').description(
    'Share C4 sketches as links, or read sketches shared with your GitHub organizations',
  );
  addShareCommands(command, {
    kind: 'sketch',
    noun: 'C4 sketch',
    idHint: 'c4s-…',
    loadLocal: (id) => loadLocalSketch(id),
  });
  return command;
}
