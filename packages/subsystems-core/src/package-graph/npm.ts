/**
 * `package.json` files → {@link PackageGraphModel}.
 *
 * Every manifest handed in becomes a package. Every name those manifests
 * depend on that no manifest declares becomes an external package, known only
 * by name unless the caller says more about it.
 *
 * The caller reads the files: this takes their text. It also never looks an
 * external up — its version and repo come from `externals`, which a host fills
 * from wherever it can reach (an installed `node_modules`, a registry) or not
 * at all.
 */

import { npmRangeAccepts } from './semver';
import type {
  PackageDependencyKind,
  PackageGraphDependency,
  PackageGraphPackage,
  PackageGraphScan,
  PackageGraphSkippedManifest,
} from './types';

export interface NpmManifestInput {
  /** Repo-relative path of the file: `packages/core/package.json`. */
  path: string;
  /** The file's text. */
  text: string;
}

/** What a host knows about a package no manifest declared. */
export interface NpmExternalInfo {
  /** A version found installed. For display; never used to judge drift. */
  version?: string;
  /** `pkg:github/owner/name`. */
  repository?: string;
  logo?: string;
}

export interface PackageGraphFromNpmOptions {
  title?: string;
  /**
   * Purl of the repo the manifests came from (`pkg:github/owner/name`). Used
   * for a local package whose manifest names no repository of its own.
   */
  repository?: string;
  /** Leave third-party packages out entirely. @default false */
  internalOnly?: boolean;
  /** Version and repo for external packages, by package name. */
  externals?: Readonly<Record<string, NpmExternalInfo>>;
  /**
   * Whether a declared range accepts a version. `undefined` means "cannot
   * tell" and is never reported as drift. Defaults to {@link npmRangeAccepts};
   * pass a full semver implementation to be exact about prereleases.
   */
  accepts?: (range: string, version: string) => boolean | undefined;
}

type Json = Record<string, unknown>;

const FIELDS: ReadonlyArray<[field: string, kind: PackageDependencyKind]> = [
  ['dependencies', 'production'],
  ['peerDependencies', 'peer'],
  ['optionalDependencies', 'optional'],
  ['devDependencies', 'development'],
];

/** Specs that point at a place, not a version range. Never judged for drift. */
const LOCATION_SPEC = /^(file:|link:|portal:|git\+|git:|github:|https?:|[\w.-]+\/[\w.-]+(#.*)?$)/;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** The purl for an npm package name. Matches `codebase-composition`'s `derivePurl`. */
export function npmPackagePurl(name: string): string {
  return `pkg:npm/${name}`;
}

/**
 * A manifest's `repository` as a GitHub purl, or `undefined` when it names
 * another host or nothing. Accepts the string and `{ url }` forms, the
 * `github:owner/name` and bare `owner/name` shorthands, and git/https URLs.
 */
export function githubPurlFromRepository(repository: unknown): string | undefined {
  const raw = isObject(repository) ? str(repository.url) : str(repository);
  if (!raw) return undefined;
  const url = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/.exec(raw);
  if (url) return `pkg:github/${url[1]}/${url[2]}`;
  // `gitlab:a/b` and full URLs to other hosts carry a `:` and fall through.
  const shorthand = /^(?:github:)?([\w-][\w.-]*)\/([\w.-]+?)(?:\.git)?(?:#.*)?$/.exec(raw);
  return shorthand ? `pkg:github/${shorthand[1]}/${shorthand[2]}` : undefined;
}

/**
 * What one installed manifest says about its own package — the row a host
 * reading `node_modules/<name>/package.json` puts in `externals`.
 */
export function npmExternalInfo(manifestText: string): NpmExternalInfo | undefined {
  let json: unknown;
  try {
    json = JSON.parse(manifestText);
  } catch {
    return undefined;
  }
  if (!isObject(json)) return undefined;
  const version = str(json.version);
  const repository = githubPurlFromRepository(json.repository);
  return { ...(version ? { version } : {}), ...(repository ? { repository } : {}) };
}

function manifestDir(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '');
  const slash = normalized.lastIndexOf('/');
  return slash <= 0 ? '.' : normalized.slice(0, slash);
}

/** `npm:real-name@^1.0.0` → the package actually installed and its range. */
function resolveAlias(name: string, spec: string): { name: string; range: string } {
  if (!spec.startsWith('npm:')) return { name, range: spec };
  const rest = spec.slice(4);
  const at = rest.lastIndexOf('@');
  if (at <= 0) return { name: rest, range: '*' };
  return { name: rest.slice(0, at), range: rest.slice(at + 1) };
}

/**
 * Build the graph from a repo's `package.json` files.
 *
 * A manifest that does not parse, or has no `name`, is skipped and reported; so
 * is a second manifest claiming a name already taken (test fixtures often do).
 * Order of `manifests` decides which one wins, so pass the real packages first.
 */
export function packageGraphFromNpmManifests(
  manifests: readonly NpmManifestInput[],
  options: PackageGraphFromNpmOptions = {},
): PackageGraphScan {
  const accepts = options.accepts ?? npmRangeAccepts;
  const skipped: PackageGraphSkippedManifest[] = [];
  const local = new Map<string, { pkg: PackageGraphPackage; json: Json }>();

  for (const manifest of manifests) {
    let json: unknown;
    try {
      json = JSON.parse(manifest.text);
    } catch {
      skipped.push({ path: manifest.path, reason: 'not valid JSON' });
      continue;
    }
    if (!isObject(json)) {
      skipped.push({ path: manifest.path, reason: 'not a JSON object' });
      continue;
    }
    const name = str(json.name);
    if (!name) {
      skipped.push({ path: manifest.path, reason: 'has no name' });
      continue;
    }
    const taken = local.get(name);
    if (taken) {
      skipped.push({
        path: manifest.path,
        reason: `name ${name} is already declared by ${taken.pkg.path}/package.json`,
      });
      continue;
    }
    const version = str(json.version);
    const description = str(json.description);
    const repository = githubPurlFromRepository(json.repository) ?? options.repository;
    local.set(name, {
      json,
      pkg: {
        id: npmPackagePurl(name),
        name,
        ...(version ? { version } : {}),
        ecosystem: 'npm',
        path: manifestDir(manifest.path),
        ...(json.workspaces !== undefined ? { root: true } : {}),
        ...(json.private === true ? { private: true } : {}),
        ...(description ? { description } : {}),
        ...(repository ? { repository } : {}),
      },
    });
  }

  const external = new Map<string, PackageGraphPackage>();
  const dependencies: PackageGraphDependency[] = [];

  for (const { pkg, json } of local.values()) {
    for (const [field, kind] of FIELDS) {
      const declared = json[field];
      if (!isObject(declared)) continue;
      for (const [declaredName, declaredSpec] of Object.entries(declared)) {
        const spec = str(declaredSpec);
        if (!spec) continue;
        const { name, range } = resolveAlias(declaredName, spec);
        if (name === pkg.name) continue;

        const sibling = local.get(name)?.pkg;
        if (!sibling && options.internalOnly) continue;
        let target = sibling ?? external.get(name);
        if (!target) {
          const info = options.externals?.[name];
          target = {
            id: npmPackagePurl(name),
            name,
            ecosystem: 'npm',
            external: true,
            ...(info?.version ? { version: info.version } : {}),
            ...(info?.repository ? { repository: info.repository } : {}),
            ...(info?.logo ? { logo: info.logo } : {}),
          };
          external.set(name, target);
        }

        // Drift is a claim about two manifests in hand: this range against the
        // sibling's version on disk. An external is not judged — one repo can
        // install several versions of it, so the single version a host
        // reported says nothing about what this dependent resolves to.
        // `workspace:` resolves to whatever is on disk, and a location spec is
        // not a range at all, so neither can drift.
        const judged =
          sibling?.version && !range.startsWith('workspace:') && !LOCATION_SPEC.test(range)
            ? accepts(range, sibling.version)
            : undefined;
        dependencies.push({
          from: pkg.id,
          to: target.id,
          kind,
          range: spec,
          ...(judged === false ? { drift: true } : {}),
        });
      }
    }
  }

  const byName = (a: PackageGraphPackage, b: PackageGraphPackage) => a.name.localeCompare(b.name);
  return {
    model: {
      ...(options.title ? { title: options.title } : {}),
      packages: [
        ...[...local.values()].map((entry) => entry.pkg),
        ...[...external.values()].sort(byName),
      ],
      dependencies,
    },
    skipped,
  };
}
