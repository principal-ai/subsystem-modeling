/**
 * Read a working tree's `package.json` files and build its package graph.
 *
 * This is the part of the package graph that needs access to a repo, so it
 * lives here and not in core: core's builder takes manifest text. Everything
 * read is on the local disk — the manifests themselves, and the installed
 * copies under `node_modules` that say which version and repo an external
 * package is. No registry is asked.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  npmExternalInfo,
  packageGraphFromNpmManifests,
  type NpmExternalInfo,
  type NpmManifestInput,
  type PackageGraphScan,
} from '@principal-ai/subsystems-core';
import { gitRemoteUrl, ownerRepoFromGitRemote } from './git-remote.js';

/** Directories never worth descending into when git cannot list the files. */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'release',
  'vendor',
  'storybook-static',
]);

const MAX_WALK_DEPTH = 8;

export interface ScanPackageGraphOptions {
  title?: string;
  /** Leave third-party packages out. */
  internalOnly?: boolean;
}

export interface ScannedPackageGraph extends PackageGraphScan {
  /** Absolute path that was scanned. */
  repoDir: string;
  /** `pkg:github/owner/name` from the git remote, when there is one. */
  repoKey?: string;
  /** How many manifests were read. */
  manifestCount: number;
}

const posix = (path: string) => path.split(sep).join('/');

/**
 * Tracked and untracked-but-not-ignored manifests, from git. `null` when the
 * directory is not a git working tree.
 */
function manifestsFromGit(repoDir: string): string[] | null {
  const result = spawnSync(
    'git',
    ['-C', repoDir, 'ls-files', '-co', '--exclude-standard', '-z', '--', 'package.json', '**/package.json'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) return null;
  return result.stdout.split('\0').filter(Boolean);
}

function manifestsFromWalk(repoDir: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name === 'package.json') {
        found.push(posix(relative(repoDir, join(dir, entry.name))));
      } else if (
        entry.isDirectory() &&
        depth < MAX_WALK_DEPTH &&
        !entry.name.startsWith('.') &&
        !SKIP_DIRS.has(entry.name)
      ) {
        walk(join(dir, entry.name), depth + 1);
      }
    }
  };
  walk(repoDir, 0);
  return found;
}

/**
 * Manifest paths, shallowest first, so a real package claims its name before a
 * test fixture deeper in the tree that reuses it.
 */
export function findManifests(repoDir: string): string[] {
  const paths = manifestsFromGit(repoDir) ?? manifestsFromWalk(repoDir);
  return paths
    .filter((path) => !path.split('/').includes('node_modules') && existsSync(join(repoDir, path)))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
}

/**
 * The installed manifest for `name`, looked for the way Node resolves it: from
 * the dependent's directory upward, stopping at the repo root.
 */
function installedInfo(repoDir: string, fromDir: string, name: string): NpmExternalInfo | undefined {
  let dir = resolve(repoDir, fromDir);
  for (;;) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) {
      try {
        return npmExternalInfo(readFileSync(candidate, 'utf8'));
      } catch {
        return undefined;
      }
    }
    if (dir === repoDir) return undefined;
    const parent = dirname(dir);
    if (parent === dir || !parent.startsWith(repoDir)) return undefined;
    dir = parent;
  }
}

function repoPurl(repoDir: string): string | undefined {
  const remote = gitRemoteUrl(repoDir);
  if (!remote || !/github\.com/.test(remote)) return undefined;
  const parsed = ownerRepoFromGitRemote(remote);
  return parsed ? `pkg:github/${parsed.owner}/${parsed.name}` : undefined;
}

export function scanPackageGraph(
  dir: string,
  options: ScanPackageGraphOptions = {},
): ScannedPackageGraph {
  const repoDir = resolve(dir);
  const manifests: NpmManifestInput[] = [];
  for (const path of findManifests(repoDir)) {
    try {
      manifests.push({ path, text: readFileSync(join(repoDir, path), 'utf8') });
    } catch {
      // Unreadable is the same as absent.
    }
  }

  const repository = repoPurl(repoDir);
  const base = {
    title: options.title ?? repository?.split('/').pop() ?? repoDir.split(sep).pop() ?? 'packages',
    ...(repository ? { repository } : {}),
    ...(options.internalOnly ? { internalOnly: true } : {}),
  };

  const found = { repoDir, ...(repository ? { repoKey: repository } : {}) };

  // First pass names the externals and who depends on them; the second pass
  // carries what their installed copies say.
  const first = packageGraphFromNpmManifests(manifests, base);
  const externalNames = first.model.packages.filter((p) => p.external);
  if (externalNames.length === 0) {
    return { ...first, ...found, manifestCount: manifests.length };
  }

  const pathById = new Map(first.model.packages.map((p) => [p.id, p.path ?? '.']));
  const externals: Record<string, NpmExternalInfo> = {};
  for (const pkg of externalNames) {
    const dependents = first.model.dependencies.filter((d) => d.to === pkg.id);
    for (const dependent of dependents) {
      const info = installedInfo(repoDir, pathById.get(dependent.from) ?? '.', pkg.name);
      if (info) {
        externals[pkg.name] = info;
        break;
      }
    }
  }
  const second = packageGraphFromNpmManifests(manifests, { ...base, externals });
  return { ...second, ...found, manifestCount: manifests.length };
}
