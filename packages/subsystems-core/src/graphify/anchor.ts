/**
 * The shape of a component's anchor: how its claimed symbol resolved, and to
 * what. The audit fills this from a parse of the claimed file. The names date
 * from when a Graphify graph supplied the nodes.
 */

import type { GraphifyNode } from './types';
import type { GraphifyAnchorResolution } from './consolidated';

export interface ComponentAnchorInput {
	file?: string;
	symbol?: string;
	kind?: string;
	purl?: string;
}

export interface ComponentAnchorResult {
	resolution: GraphifyAnchorResolution;
	node: GraphifyNode | null;
	candidates: GraphifyNode[];
	/** make_id strings attempted on the fast path. */
	triedIds: string[];
}
