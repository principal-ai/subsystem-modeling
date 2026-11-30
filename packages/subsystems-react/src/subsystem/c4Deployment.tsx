/**
 * Deployment state for C4 cards — the join between a container's configured
 * anchor and what the host observed live, and the context that carries the
 * observations to the cards.
 *
 * A context rather than node data: observations arrive and refresh on their
 * own clock, and threading them through the graph's node build would re-run
 * layout every time one changed. The card box does not depend on them.
 */

import { createContext, useContext } from 'react';
import type { C4Deployment, C4DeploymentObservation, C4Element } from './c4';

/** What a reader can be sent to. */
export type C4DeploymentLinkKind = 'live' | 'console';

/**
 * How a container's deployment reads on its card.
 *
 *   - `deployed`   — observed live.
 *   - `not-found`  — declared, looked for, and absent.
 *   - `configured` — declared, and either never checked or the check could not
 *     be made. Deliberately one state: both mean "we cannot say it is running".
 */
export type C4DeploymentPhase = 'deployed' | 'not-found' | 'configured';

export interface C4DeploymentView {
  deployment: C4Deployment;
  phase: C4DeploymentPhase;
  observation?: C4DeploymentObservation;
  /** The running thing, when it has a usable URL. Only ever set when deployed. */
  liveUrl?: string;
  /** The provider's page for the resource, when it has a usable URL. */
  consoleUrl?: string;
}

/** Only http(s) is ever handed to the host to open — an observation is data, not trusted markup. */
export function safeExternalUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

/** The deployment anchor an element carries, if it is a container with one. */
export function elementDeployment(element: C4Element): C4Deployment | undefined {
  return element.kind === 'container' ? element.deployment : undefined;
}

/**
 * Resolve what a card should show for a deployment anchor.
 *
 * A live URL is offered only when the resource was observed deployed: a URL
 * for something we could not find is a link to nowhere. The console link
 * survives `not-found` and `unknown`, since the dashboard is where a reader
 * goes to find out why.
 */
export function resolveDeploymentView(
  deployment: C4Deployment,
  observation: C4DeploymentObservation | undefined,
): C4DeploymentView {
  const phase: C4DeploymentPhase =
    observation?.status === 'deployed'
      ? 'deployed'
      : observation?.status === 'not-found'
        ? 'not-found'
        : 'configured';
  const liveUrl =
    phase === 'deployed'
      ? observation?.liveUrls?.map(safeExternalUrl).find((url): url is string => !!url)
      : undefined;
  const consoleUrl = safeExternalUrl(observation?.consoleUrl);
  return {
    deployment,
    phase,
    ...(observation ? { observation } : {}),
    ...(liveUrl ? { liveUrl } : {}),
    ...(consoleUrl ? { consoleUrl } : {}),
  };
}

/**
 * Where an element stands, for display: its review state, lifted by evidence.
 *
 * `proposed` means "a hypothesis nobody has confirmed". An observation that the
 * thing is running confirms it exists, so a proposed element observed deployed
 * reads as `deployed` instead — it is no longer theoretical. The stored review
 * state is not changed: this is derived on every render, so it falls back to
 * `proposed` by itself when the observation goes away or stops saying
 * `deployed`. A human decision is never overridden — `accepted` and `rejected`
 * stand as they are.
 */
export type C4Standing = 'accepted' | 'proposed' | 'rejected' | 'deployed';

export function elementStanding(
  element: C4Element,
  observation: C4DeploymentObservation | undefined,
): C4Standing {
  if (element.state !== 'proposed') return element.state;
  const deployment = elementDeployment(element);
  return deployment &&
    observation?.resourceKey === deployment.resourceKey &&
    observation.status === 'deployed'
    ? 'deployed'
    : 'proposed';
}

/** What the host is told when a reader follows a deployment link. */
export interface C4OpenExternalRequest {
  url: string;
  kind: C4DeploymentLinkKind;
  /** The element the link was on. */
  elementId: string;
  resourceKey: string;
}

export interface C4DeploymentContextValue {
  /** Observations keyed by `resourceKey`. */
  observations?: ReadonlyMap<string, C4DeploymentObservation>;
  /**
   * Open a URL outside the app. The views never navigate themselves — a
   * desktop host opens the system browser, a web host a new tab. Without it
   * the links are not drawn.
   */
  onOpenExternal?: (request: C4OpenExternalRequest) => void;
}

const EMPTY: C4DeploymentContextValue = {};

export const C4DeploymentContext = createContext<C4DeploymentContextValue>(EMPTY);

export function useC4Deployments(): C4DeploymentContextValue {
  return useContext(C4DeploymentContext);
}
