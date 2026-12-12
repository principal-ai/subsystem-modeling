/**
 * Package dependency graph — what a repo's manifests declare about each other.
 *
 * A static parse of files at a commit, like the infra read side next door: no
 * credentials, nothing authored, verifiable like source. Everything in this
 * folder is browser-safe — builders take manifest text, never a path, so the
 * host that has access to the repo does the reading and hands the text over.
 *
 * The viewer package draws this and depends on this one, so the shapes here are
 * structural: they are assignable to the viewer's `PackageGraphModel` without
 * either package importing the other (the same arrangement as `infra/c4.ts`).
 */

/** Which manifest field declared the dependency. */
export type PackageDependencyKind = 'production' | 'development' | 'peer' | 'optional';

export interface PackageGraphPackage {
  /** Stable identity, a purl: `pkg:npm/@scope/name`. */
  id: string;
  /** The name the manifest gives it. */
  name: string;
  /** Version in the manifest on disk. Absent for an external nobody resolved. */
  version?: string;
  /** `npm`, `cargo`, `pypi`, … */
  ecosystem?: string;
  /** Repo-relative directory holding the manifest; `.` for the root. */
  path?: string;
  /** The workspace root manifest. */
  root?: boolean;
  /** Not published. */
  private?: boolean;
  /** Declared by no manifest that was read — a third-party or sibling-repo package. */
  external?: boolean;
  description?: string;
  /** The source repo as a purl: `pkg:github/owner/name`. */
  repository?: string;
  /** An image to draw instead of the repo owner's avatar. */
  logo?: string;
}

export interface PackageGraphDependency {
  /** The dependent's package id. */
  from: string;
  /** The depended-on package id. */
  to: string;
  kind: PackageDependencyKind;
  /** Declared range, verbatim. */
  range?: string;
  /**
   * True when the declared range does not accept the version in the target's
   * own manifest. Only ever set between two packages that were both read;
   * never set when the answer is unknown — an unreadable range is not drift.
   */
  drift?: boolean;
}

export interface PackageGraphModel {
  title?: string;
  packages: PackageGraphPackage[];
  dependencies: PackageGraphDependency[];
}

/** A manifest that was handed in and not used, with the reason. */
export interface PackageGraphSkippedManifest {
  path: string;
  reason: string;
}

export interface PackageGraphScan {
  model: PackageGraphModel;
  skipped: PackageGraphSkippedManifest[];
}
