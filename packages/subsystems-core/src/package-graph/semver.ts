/**
 * Does an npm range accept a version? A small reader for the ranges manifests
 * actually contain — enough to tell drift, not a full semver implementation.
 *
 * Three answers on purpose. `undefined` means the range is not something this
 * can judge (a git URL, a tag like `latest`, a `file:` path) and the caller must
 * not treat it as a mismatch. A host with a real semver library can pass its
 * own check to the builder instead.
 *
 * Simplification: a prerelease version is compared by precedence only. npm's
 * extra rule (a prerelease matches only a comparator on the same
 * major.minor.patch that itself has a prerelease) is not applied.
 */

interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PARTIAL = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseVersion(text: string): Version | undefined {
  const m = VERSION.exec(text.trim());
  if (!m) return undefined;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
  };
}

function comparePrerelease(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1; // a release outranks its prereleases
  if (b.length === 0) return -1;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1;
    } else if (xn !== yn) {
      return xn ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

function compare(a: Version, b: Version): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return comparePrerelease(a.prerelease, b.prerelease);
}

/** A half-open interval: `min <= v < max`, either side optional. */
interface Bound {
  min?: Version;
  minExclusive?: boolean;
  max?: Version;
  maxInclusive?: boolean;
}

interface Partial {
  major?: number;
  minor?: number;
  patch?: number;
  prerelease: string[];
}

function parsePartial(text: string): Partial | undefined {
  const m = PARTIAL.exec(text);
  if (!m) return undefined;
  const num = (part: string | undefined) =>
    part === undefined || /^[xX*]$/.test(part) ? undefined : Number(part);
  const major = num(m[1]);
  const minor = major === undefined ? undefined : num(m[2]);
  const patch = minor === undefined ? undefined : num(m[3]);
  return { major, minor, patch, prerelease: m[4] ? m[4].split('.') : [] };
}

const v = (major: number, minor: number, patch: number, prerelease: string[] = []): Version => ({
  major,
  minor,
  patch,
  prerelease,
});

/** `1.2` → [1.2.0, 1.3.0); `1` → [1.0.0, 2.0.0); `*` → everything. */
function partialBound(p: Partial): Bound {
  if (p.major === undefined) return {};
  if (p.minor === undefined) return { min: v(p.major, 0, 0), max: v(p.major + 1, 0, 0) };
  if (p.patch === undefined) return { min: v(p.major, p.minor, 0), max: v(p.major, p.minor + 1, 0) };
  const exact = v(p.major, p.minor, p.patch, p.prerelease);
  return { min: exact, max: exact, maxInclusive: true };
}

function caretBound(p: Partial): Bound {
  if (p.major === undefined) return {};
  const min = v(p.major, p.minor ?? 0, p.patch ?? 0, p.prerelease);
  if (p.major > 0 || p.minor === undefined) return { min, max: v(p.major + 1, 0, 0) };
  if (p.minor > 0 || p.patch === undefined) return { min, max: v(0, p.minor + 1, 0) };
  return { min, max: v(0, 0, p.patch + 1) };
}

function tildeBound(p: Partial): Bound {
  if (p.major === undefined) return {};
  const min = v(p.major, p.minor ?? 0, p.patch ?? 0, p.prerelease);
  if (p.minor === undefined) return { min, max: v(p.major + 1, 0, 0) };
  return { min, max: v(p.major, p.minor + 1, 0) };
}

function comparatorBound(token: string): Bound | undefined {
  const m = /^(\^|~>?|>=|<=|>|<|=)?(.*)$/.exec(token);
  if (!m) return undefined;
  const op = m[1] ?? '';
  const partial = parsePartial(m[2]!.trim());
  if (!partial) return undefined;
  if (op === '^') return caretBound(partial);
  if (op.startsWith('~')) return tildeBound(partial);
  const span = partialBound(partial);
  switch (op) {
    case '':
    case '=':
      return span;
    case '>=':
      return span.min ? { min: span.min } : {};
    case '>':
      // `>1.2` means past the whole 1.2 line; `>1.2.3` means past that version.
      if (!span.max) return undefined;
      return span.maxInclusive ? { min: span.max, minExclusive: true } : { min: span.max };
    case '<':
      return span.min ? { max: span.min } : undefined;
    case '<=':
      if (!span.max) return {};
      return span.maxInclusive ? { max: span.max, maxInclusive: true } : { max: span.max };
    default:
      return undefined;
  }
}

function within(version: Version, bound: Bound): boolean {
  if (bound.min) {
    const c = compare(version, bound.min);
    if (c < 0 || (c === 0 && bound.minExclusive)) return false;
  }
  if (bound.max) {
    const c = compare(version, bound.max);
    if (c > 0 || (c === 0 && !bound.maxInclusive)) return false;
  }
  return true;
}

/** One `||` alternative: space-separated comparators, or `a - b`. */
function alternativeBounds(text: string): Bound[] | undefined {
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(text);
  if (hyphen) {
    const low = parsePartial(hyphen[1]!);
    const high = parsePartial(hyphen[2]!);
    if (!low || !high) return undefined;
    const lower = partialBound(low);
    const upper = partialBound(high);
    return [
      lower.min ? { min: lower.min } : {},
      upper.max ? (upper.maxInclusive ? { max: upper.max, maxInclusive: true } : { max: upper.max }) : {},
    ];
  }
  // `>= 1.2.3` is written with a space often enough to be worth accepting.
  const tokens = text.replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [{}];
  const bounds: Bound[] = [];
  for (const token of tokens) {
    const bound = comparatorBound(token);
    if (!bound) return undefined;
    bounds.push(bound);
  }
  return bounds;
}

/**
 * Whether `range` accepts `version`: `true`, `false`, or `undefined` when either
 * side is not something this reader understands.
 */
export function npmRangeAccepts(range: string, version: string): boolean | undefined {
  const parsed = parseVersion(version);
  if (!parsed) return undefined;
  const text = range.trim();
  if (text === '' || text === '*') return true;
  let accepted = false;
  for (const alternative of text.split('||')) {
    const bounds = alternativeBounds(alternative.trim());
    if (!bounds) return undefined;
    if (bounds.every((bound) => within(parsed, bound))) accepted = true;
  }
  return accepted;
}
