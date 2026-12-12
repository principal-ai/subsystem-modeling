/**
 * What an external component's resource anchor resolves to, for display.
 *
 * An external may name the concrete thing it is at a provider
 * (`declaration.resource`, e.g. `github:app:acme-review-bot`). Core holds what
 * is known about that kind of thing; this joins the two so a node, a card or a
 * panel can say "GitHub App" and offer a page to open.
 *
 * No React and no DOM: the graph layout sizes nodes from this.
 */

import { resourceDescriptor } from '@principal-ai/subsystems-core';
import type {
  ResourceDescriptor,
  ResourceLink,
  SubsystemExternalResource,
} from '@principal-ai/subsystems-core';

export interface ExternalResourceView {
  resource: SubsystemExternalResource;
  /** Absent when we hold nothing about this kind of resource. */
  descriptor?: ResourceDescriptor;
  /** Pages for the resource, most useful first. Empty without a descriptor. */
  links: ResourceLink[];
}

/**
 * The resource an external component names, or `undefined` for any other
 * component. Tolerates a half-formed anchor — a record can arrive from a hand
 * edit — by treating it as absent.
 */
export function externalResourceView(component: {
  construct?: string;
  declaration?: unknown;
}): ExternalResourceView | undefined {
  if (component.construct !== 'external') return undefined;
  const declaration = component.declaration as
    | { kind?: unknown; resource?: Partial<SubsystemExternalResource> }
    | undefined;
  const resource = declaration?.kind === 'external' ? declaration.resource : undefined;
  if (
    !resource ||
    typeof resource.resourceKey !== 'string' ||
    typeof resource.provider !== 'string' ||
    typeof resource.resourceType !== 'string' ||
    typeof resource.name !== 'string' ||
    !resource.name
  ) {
    return undefined;
  }
  const descriptor = resourceDescriptor(resource.provider, resource.resourceType);
  return {
    resource: resource as SubsystemExternalResource,
    ...(descriptor ? { descriptor } : {}),
    links: descriptor?.links(resource.name) ?? [],
  };
}
