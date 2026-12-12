/**
 * Composing a synthetic model from trails of several source models. Pure.
 *
 * Every component alias and trail id is namespaced `modelId::name`, so two models
 * that both have a `ui` or a `store` cannot collide. A step may name a component in
 * another model as `modelId::alias`; a bare alias means the model that owns the
 * trail. A bare alias that does not resolve there falls back to the only model that
 * has it, and is reported as unresolved otherwise.
 *
 * This is the half shared by a proposal's view (`projectProposal`: composed trails
 * plus the proposal's change) and a walkthrough over several models
 * (`composeWalkthrough`: composed trails and nothing else).
 */

import type {
	SubsystemComponent,
	SubsystemTrail,
	SubsystemTrailStep,
} from "@principal-ai/subsystems-react";
import type { GuideScope } from "../../shared/agentWalkthroughEvents";

export type ContextSourceModel = {
	id: string;
	title: string;
	components: SubsystemComponent[];
	trails: SubsystemTrail[];
};

const SEP = "::";
export const qualify = (modelId: string, name: string): string => `${modelId}${SEP}${name}`;

/** The model a projected trail belongs to (its id is `modelId::trailId`). */
export function modelOfTrail(projectedTrailId: string): string {
	const i = projectedTrailId.indexOf(SEP);
	return i < 0 ? projectedTrailId : projectedTrailId.slice(0, i);
}

function splitRef(ref: string): { modelId: string; alias: string } | null {
	const i = ref.indexOf(SEP);
	return i < 0 ? null : { modelId: ref.slice(0, i), alias: ref.slice(i + SEP.length) };
}

export type Composer = {
	components: Map<string, SubsystemComponent>;
	trails: Map<string, SubsystemTrail>;
	/** References that did not resolve, for the view to flag. */
	unresolved: Set<string>;
	/** Components a proposal itself introduces, by namespaced alias. */
	introduced: Map<string, SubsystemComponent>;
	/** Namespaced alias for a reference written in a trail owned by `owner`, or null. */
	resolve: (ref: string, owner: string) => string | null;
	ensureComponent: (ns: string) => void;
	/**
	 * Rewrite a trail into the namespace. Steps whose endpoints do not resolve are dropped
	 * and reported. `indexMap[i]` is the new index of original step `i`, or -1 when dropped.
	 */
	namespaceTrail: (
		trail: SubsystemTrail,
		owner: string,
		title?: string,
	) => { trail: SubsystemTrail; indexMap: number[] };
	/** Add one source trail whole. Null (and reported) when the model or trail is unknown. */
	addSourceTrail: (
		modelId: string,
		trailId: string,
	) => { trail: SubsystemTrail; indexMap: number[]; original: SubsystemTrail } | null;
};

export function createComposer(sources: ReadonlyMap<string, ContextSourceModel>): Composer {
	const components = new Map<string, SubsystemComponent>();
	const trails = new Map<string, SubsystemTrail>();
	const unresolved = new Set<string>();
	const introduced = new Map<string, SubsystemComponent>();

	const hasComponent = (modelId: string, alias: string) =>
		introduced.has(qualify(modelId, alias)) ||
		(sources.get(modelId)?.components.some((c) => c.alias === alias) ?? false);

	const resolve = (ref: string, owner: string): string | null => {
		const qualified = splitRef(ref);
		if (qualified) {
			return hasComponent(qualified.modelId, qualified.alias)
				? qualify(qualified.modelId, qualified.alias)
				: null;
		}
		if (hasComponent(owner, ref)) return qualify(owner, ref);
		const hits = [...sources.values()].filter((s) => hasComponent(s.id, ref));
		return hits.length === 1 ? qualify(hits[0]!.id, ref) : null;
	};

	const ensureComponent = (ns: string) => {
		if (components.has(ns)) return;
		const fromProposal = introduced.get(ns);
		if (fromProposal) {
			components.set(ns, fromProposal);
			return;
		}
		const ref = splitRef(ns);
		const found = ref && sources.get(ref.modelId)?.components.find((c) => c.alias === ref.alias);
		if (found) components.set(ns, { ...found, alias: ns });
	};

	const namespaceTrail: Composer["namespaceTrail"] = (trail, owner, title = trail.title) => {
		const steps: SubsystemTrailStep[] = [];
		const indexMap: number[] = [];
		for (const step of trail.steps) {
			const from = resolve(step.from, owner);
			const to = resolve(step.to, owner);
			if (!from || !to) {
				if (!from) unresolved.add(`${owner}/${trail.id}: ${step.from}`);
				if (!to) unresolved.add(`${owner}/${trail.id}: ${step.to}`);
				indexMap.push(-1);
				continue;
			}
			ensureComponent(from);
			ensureComponent(to);
			indexMap.push(steps.length);
			steps.push({ ...step, from, to });
		}
		return { trail: { ...trail, id: qualify(owner, trail.id), title, steps }, indexMap };
	};

	const addSourceTrail: Composer["addSourceTrail"] = (modelId, trailId) => {
		const original = sources.get(modelId)?.trails.find((t) => t.id === trailId);
		if (!original) {
			unresolved.add(`${modelId}/${trailId}`);
			return null;
		}
		const projected = namespaceTrail(original, modelId);
		trails.set(projected.trail.id, projected.trail);
		return { ...projected, original };
	};

	return { components, trails, unresolved, introduced, resolve, ensureComponent, namespaceTrail, addSourceTrail };
}

export type ComposedWalkthrough = {
	components: SubsystemComponent[];
	trails: SubsystemTrail[];
	unresolved: string[];
	/** The composed id of a trail a guide step names; `modelId` defaults to the open model. */
	trailId: (modelId: string | undefined, trailId: string) => string;
	/** A step's index in its composed trail, or null when it was dropped. */
	stepIndex: (modelId: string | undefined, trailId: string, originalIndex: number) => number | null;
};

/**
 * The model a walkthrough over several models shows: exactly the trails the guide
 * declared up front, whole, and the components they run through. Nothing else — it is
 * deliberately light, like a proposal's view.
 */
export function composeWalkthrough(
	scope: GuideScope,
	sources: ReadonlyMap<string, ContextSourceModel>,
	openModelId: string,
): ComposedWalkthrough {
	const composer = createComposer(sources);
	const indexMaps = new Map<string, number[]>();
	for (const ref of scope.trails) {
		const added = composer.addSourceTrail(ref.modelId, ref.trailId);
		if (added) indexMaps.set(added.trail.id, added.indexMap);
	}
	const trailId = (modelId: string | undefined, id: string) => qualify(modelId ?? openModelId, id);
	return {
		components: [...composer.components.values()],
		trails: [...composer.trails.values()],
		unresolved: [...composer.unresolved],
		trailId,
		stepIndex: (modelId, id, originalIndex) => {
			const mapped = indexMaps.get(trailId(modelId, id))?.[originalIndex];
			return mapped === undefined || mapped < 0 ? null : mapped;
		},
	};
}
