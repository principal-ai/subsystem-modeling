/**
 * Package dependency graph — the build-time picture a C4 diagram cannot hold.
 *
 * A C4 line is a runtime interaction with a protocol. A dependency line is a
 * manifest declaring a version range on another package. They are different
 * facts, so this is its own model rather than a fifth C4 element kind.
 *
 * Nothing here is authored: every package and every line is read from a
 * manifest (`package.json`, `Cargo.toml`, …) by the caller. This file holds the
 * shape and the pure derivations the view needs; it touches neither React nor
 * the DOM.
 */

/** Which manifest field declared the dependency. */
export type PackageDependencyKind = 'production' | 'development' | 'peer' | 'optional';

/** Strongest first: when two fields name the same package, this one draws. */
export const PACKAGE_DEPENDENCY_KINDS: readonly PackageDependencyKind[] = [
  'production',
  'peer',
  'optional',
  'development',
];

export interface PackageGraphPackage {
  /** Stable identity. A purl where one exists: `pkg:npm/%40scope/name`. */
  id: string;
  /** The name the manifest gives it: `@scope/name`. */
  name: string;
  /** Version in the manifest on disk. Absent for an external nobody resolved. */
  version?: string;
  /** `npm`, `cargo`, `pypi`, `go`, … */
  ecosystem?: string;
  /** Repo-relative directory holding the manifest. */
  path?: string;
  /** The workspace root manifest. */
  root?: boolean;
  /** Not published (`"private": true`). */
  private?: boolean;
  /** Lives outside the repos being drawn — a third-party or sibling-repo package. */
  external?: boolean;
  description?: string;
  /**
   * The source repo as a purl: `pkg:github/facebook/react`. The card draws the
   * repo owner's avatar from it. Filled in by whoever builds the model — from
   * the enclosing repo for a local package, from the installed manifest's
   * `repository` for an external one. The view never looks it up.
   */
  repository?: string;
  /** An image to draw instead of the owner avatar (any image URL or data URI). */
  logo?: string;
}

export interface PackageGraphDependency {
  /** The dependent's package id. */
  from: string;
  /** The depended-on package id. */
  to: string;
  kind: PackageDependencyKind;
  /** Declared range, verbatim: `^0.54.0`. */
  range?: string;
  /**
   * True when the declared range does not accept the target's version on disk.
   * Decided by the caller, which owns the ecosystem's version rules.
   */
  drift?: boolean;
}

export interface PackageGraphModel {
  title?: string;
  packages: PackageGraphPackage[];
  dependencies: PackageGraphDependency[];
}

export interface PackageGraphFilter {
  kinds: ReadonlySet<PackageDependencyKind>;
  showExternal: boolean;
}

/** One drawn line: every declaration between the same two packages, folded. */
export interface PackageGraphEdge {
  id: string;
  from: string;
  to: string;
  /** The strongest kind among the folded declarations; decides the stroke. */
  kind: PackageDependencyKind;
  /** Every kind that declared it, strongest first. */
  kinds: PackageDependencyKind[];
  /** Range of the strongest declaration. */
  range?: string;
  /** Any folded declaration drifted. */
  drift: boolean;
}

export interface VisiblePackageGraph {
  packages: PackageGraphPackage[];
  edges: PackageGraphEdge[];
}

const kindRank = (kind: PackageDependencyKind) => PACKAGE_DEPENDENCY_KINDS.indexOf(kind);

/**
 * The packages and lines to draw under a filter.
 *
 * Drops self-references and lines whose endpoint is not in the model, hides
 * external packages unless asked for, and folds several declarations between
 * one pair (a peer dependency that is also a dev dependency) into one line.
 */
export function visiblePackageGraph(
  model: PackageGraphModel,
  filter: PackageGraphFilter,
): VisiblePackageGraph {
  const packages = model.packages.filter((p) => filter.showExternal || !p.external);
  const known = new Set(packages.map((p) => p.id));
  const byPair = new Map<string, PackageGraphEdge>();
  for (const dep of model.dependencies) {
    if (dep.from === dep.to) continue;
    if (!filter.kinds.has(dep.kind)) continue;
    if (!known.has(dep.from) || !known.has(dep.to)) continue;
    const id = `${dep.from}→${dep.to}`;
    const existing = byPair.get(id);
    if (!existing) {
      byPair.set(id, {
        id,
        from: dep.from,
        to: dep.to,
        kind: dep.kind,
        kinds: [dep.kind],
        ...(dep.range !== undefined ? { range: dep.range } : {}),
        drift: dep.drift === true,
      });
      continue;
    }
    if (!existing.kinds.includes(dep.kind)) existing.kinds.push(dep.kind);
    existing.kinds.sort((a, b) => kindRank(a) - kindRank(b));
    if (kindRank(dep.kind) < kindRank(existing.kind)) {
      existing.kind = dep.kind;
      if (dep.range !== undefined) existing.range = dep.range;
      else delete existing.range;
    }
    if (dep.drift) existing.drift = true;
  }
  return { packages, edges: [...byPair.values()] };
}

export interface PackageReach {
  /** Everything the package depends on, directly or through another package. */
  dependencies: Set<string>;
  /** Everything that depends on it — what a change to it can break. */
  dependents: Set<string>;
}

/** Transitive reach of one package in both directions. Cycle-safe. */
export function packageReach(edges: readonly PackageGraphEdge[], id: string): PackageReach {
  const out = new Map<string, string[]>();
  const into = new Map<string, string[]>();
  for (const e of edges) {
    (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e.to);
    (into.get(e.to) ?? into.set(e.to, []).get(e.to)!).push(e.from);
  }
  const walk = (adjacency: Map<string, string[]>) => {
    const seen = new Set<string>();
    const queue = [...(adjacency.get(id) ?? [])];
    while (queue.length > 0) {
      const next = queue.pop()!;
      if (next === id || seen.has(next)) continue;
      seen.add(next);
      queue.push(...(adjacency.get(next) ?? []));
    }
    return seen;
  };
  return { dependencies: walk(out), dependents: walk(into) };
}

/** Direct in/out line counts per package id. */
export function packageDegrees(
  edges: readonly PackageGraphEdge[],
): Map<string, { dependencies: number; dependents: number }> {
  const degrees = new Map<string, { dependencies: number; dependents: number }>();
  const at = (id: string) =>
    degrees.get(id) ?? degrees.set(id, { dependencies: 0, dependents: 0 }).get(id)!;
  for (const e of edges) {
    at(e.from).dependencies += 1;
    at(e.to).dependents += 1;
  }
  return degrees;
}

/** `@scope/name` → its two halves, so a card can mute the scope. */
export function splitPackageName(name: string): { scope?: string; name: string } {
  if (name.startsWith('@')) {
    const slash = name.indexOf('/');
    if (slash > 1 && slash < name.length - 1) {
      return { scope: name.slice(0, slash), name: name.slice(slash + 1) };
    }
  }
  return { name };
}
