/**
 * What we know about a kind of resource, keyed `<provider>:<resourceType>`.
 *
 * A resource key (`github:app:acme-review-bot`) says *which* thing; the
 * descriptor says what that kind of thing is called, where its pages live, and
 * which of its settings are worth comparing between a declaration and a live
 * observation. One entry here is what makes a kind of resource "native": a
 * view can name it and link to it instead of drawing an anonymous external.
 *
 * Pure data and string building — no network, no credentials. Browser-safe.
 */

/** A page a reader can open for one resource. */
export interface ResourceLink {
  label: string;
  url: string;
}

/**
 * One setting of a resource that can be declared and observed, so the two can
 * be compared line by line. `list` is an unordered set of strings
 * (permissions, events); `text` is a single value (a webhook URL).
 */
export interface ResourceFactSpec {
  key: string;
  label: string;
  kind: 'list' | 'text';
}

export interface ResourceDescriptor {
  /** Lowercase provider id: `github`. */
  provider: string;
  /** Provider-scoped type: `app`. */
  resourceType: string;
  /** The provider as a reader writes it: `GitHub`. */
  providerName: string;
  /** What one of these is called: `GitHub App`. */
  noun: string;
  /**
   * Settings an observer may report for this kind. Empty until an observer
   * exists — a fact nothing can observe is not worth declaring.
   */
  facts: readonly ResourceFactSpec[];
  /**
   * Pages for the resource with this name, most useful first. Only pages whose
   * address follows from the name alone; the first is what "open" means.
   */
  links: (name: string) => ResourceLink[];
}

export const RESOURCE_DESCRIPTORS: Readonly<Record<string, ResourceDescriptor>> = {
  'github:app': {
    provider: 'github',
    resourceType: 'app',
    providerName: 'GitHub',
    noun: 'GitHub App',
    facts: [],
    // The settings page needs the owning account, which the slug does not
    // carry; the public page is the one address the slug alone determines.
    links: (name) => [
      { label: 'Public page', url: `https://github.com/apps/${encodeURIComponent(name)}` },
    ],
  },
};

/** The descriptor for a kind of resource, or `undefined` when we hold none. */
export function resourceDescriptor(
  provider: string,
  resourceType: string,
): ResourceDescriptor | undefined {
  const key = `${provider}:${resourceType}`;
  return Object.prototype.hasOwnProperty.call(RESOURCE_DESCRIPTORS, key)
    ? RESOURCE_DESCRIPTORS[key]
    : undefined;
}

/** Pages for one resource; empty when its kind has no descriptor. */
export function resourceLinks(resource: {
  provider: string;
  resourceType: string;
  name: string;
}): ResourceLink[] {
  return resourceDescriptor(resource.provider, resource.resourceType)?.links(resource.name) ?? [];
}

export interface ParsedResourceKey {
  provider: string;
  resourceType: string;
  /** Everything after the second colon — may itself contain colons. */
  identifier: string;
}

/**
 * Split `<provider>:<resourceType>:<identifier>`. Returns `undefined` when any
 * part is missing, so a caller never builds links from half a key.
 */
export function parseResourceKey(key: string): ParsedResourceKey | undefined {
  const first = key.indexOf(':');
  const second = first < 0 ? -1 : key.indexOf(':', first + 1);
  if (first <= 0 || second <= first + 1 || second === key.length - 1) return undefined;
  return {
    provider: key.slice(0, first),
    resourceType: key.slice(first + 1, second),
    identifier: key.slice(second + 1),
  };
}
